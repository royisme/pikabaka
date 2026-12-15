/**
 * GeminiLiveSTT - streaming speech-to-text through the Gemini Live API (Gemini API key, no Google Cloud project).
 *
 * Same EventEmitter interface as DeepgramStreamingSTT / ElevenLabsStreamingSTT:
 *   Events: 'transcript' ({ text, isFinal, confidence, boundary? }), 'error' (Error)
 *   Methods: start(), stop(), write(chunk), setSampleRate(), setAudioChannelCount(), setModel(), setRecognitionLanguage()
 *
 * The server splits turns itself. `interimInputTranscription` carries the whole turn so far, `inputTranscription`
 * is the final text of the turn. Nothing is sent back to the model: only the transcript is used.
 */

import { EventEmitter } from 'events';
import { EndSensitivity, GoogleGenAI, Modality, type LiveConnectConfig, type LiveServerMessage, type Session } from '@google/genai';
import { RECOGNITION_LANGUAGES } from '../config/languages';

const DEFAULT_MODEL = 'gemini-transcribe-live-1';
const TARGET_RATE = 16000;
const SEND_SAMPLES = 1600; // 100 ms
const MAX_FILL_MS = 1000;
const VAD_SILENCE_MS = 600;
/** Forward stretched silence up to this long after the last speech audio so server VAD finalizes; drop idle silence after. */
const MAX_SILENCE_TAIL_MS = 2000;
const RECONNECT_BASE_DELAY_MS = 1000;
const RECONNECT_MAX_DELAY_MS = 30000;
const MAX_BUFFERED_CHUNKS = 200;
/** A socket that dies before setupComplete leaves the SDK's connect() pending, so setup has its own limit. */
const SETUP_TIMEOUT_MS = 15_000;
/** A session that lived this long was healthy: the next reconnect starts again without a delay. */
const HEALTHY_SESSION_MS = 30_000;
/** Proactively rotate before the ~590s server session limit. */
const SOFT_ROTATE_MS = 495_000;
const HARD_ROTATE_GRACE_MS = 45_000;
const GO_AWAY_MARGIN_MS = 3_000;

function parseDurationMs(value?: string): number | null {
    const match = (value ?? '').trim().match(/^(\d+(?:\.\d+)?)(ms|s)$/);
    if (!match) return null;
    const num = Number(match[1]);
    return match[2] === 'ms' ? Math.round(num) : Math.round(num * 1000);
}

export class GeminiLiveSTT extends EventEmitter {
    private readonly ai: GoogleGenAI;
    private session: Session | null = null;
    private model = DEFAULT_MODEL;
    private languageCodes: string[] = [];

    private inputSampleRate = 16000;
    private isConnecting = false;
    private shouldReconnect = false;
    private reconnectAttempts = 0;
    private reconnectTimer: NodeJS.Timeout | null = null;
    private softRotateTimer: NodeJS.Timeout | null = null;
    private hardRotateTimer: NodeJS.Timeout | null = null;
    private rotateRequested = false;
    private resumptionHandle: string | null = null;
    private resumptionDisabled = false;
    private connectedAt = 0;
    /** Goes up on every connect, drop and stop; a callback or connect that carries an older number is out of date. */
    private generation = 0;
    /** Words heard that the server has not finalized yet. */
    private lastInterim = '';
    /** The session whose last interim was already emitted as final: its late final would repeat those words. */
    private promotedGeneration = -1;
    /** Audio written while the session is not open yet. */
    private pending: Buffer[] = [];

    private acc: Int16Array[] = [];
    private accLen = 0;
    /** When the last audio reached the server; silence chunks are stretched to the time that really passed. */
    private lastSentAt = 0;
    /** Speech was sent since the turn was last closed, and when its last piece was. */
    private speechPending = false;
    private lastSpeechAt = 0;
    /** Numbers for one turn, logged when its final text arrives. */
    private turnStartAt = 0;
    private firstInterimAt = 0;
    private interimBehind: number[] = [];
    private streamEnds = 0;

    constructor(apiKey: string) {
        super();
        this.ai = new GoogleGenAI({ apiKey });
    }

    public setSampleRate(rate: number): void {
        this.inputSampleRate = rate;
        console.log(`[GeminiLive] Input sample rate set to ${rate}Hz`);
    }

    /** The native module sends mono; nothing to do. */
    public setAudioChannelCount(_count: number): void { }

    public setModel(model: string): void {
        const trimmed = model.trim();
        if (trimmed && trimmed !== this.model) {
            this.model = trimmed;
            this.resumptionHandle = null;
            this.resumptionDisabled = false;
        }
    }

    public setRecognitionLanguage(key: string, secondaryKey?: string): void {
        const next: string[] = [];
        if (key !== 'auto') {
            const primary = RECOGNITION_LANGUAGES[key]?.iso639;
            if (primary) {
                next.push(primary);
            } else if (this.languageCodes.length > 0) {
                next.push(this.languageCodes[0]);
            }
            if (secondaryKey && secondaryKey !== 'auto' && secondaryKey !== 'none') {
                const secondary = RECOGNITION_LANGUAGES[secondaryKey]?.iso639;
                if (secondary && !next.includes(secondary)) next.push(secondary);
            }
        }
        if (next.length === this.languageCodes.length && next.every((code, i) => code === this.languageCodes[i])) return;
        this.languageCodes = next;
        if (this.shouldReconnect) {
            const queued = this.pending; // audio heard while connecting goes to the new session
            this.stop();
            this.start();
            this.pending = queued;
        }
    }

    public setCredentials(_path: string): void { }
    public setKeywords(_keywords: string[]): void { }

    public start(): void {
        if (this.shouldReconnect) return;
        this.shouldReconnect = true;
        this.reconnectAttempts = 0;
        void this.connect();
    }

    public stop(): void {
        this.shouldReconnect = false;
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        this.clearRotationTimers();
        this.resumptionHandle = null;
        const session = this.session;
        this.session = null;
        this.generation += 1;
        try { session?.close(); } catch { /* closing a dead session */ }
        this.isConnecting = false;
        this.pending = [];
        this.resetTurnState();
        console.log('[GeminiLive] Stopped');
    }

    private clearTurnTracking(): void {
        this.speechPending = false;
        this.lastSentAt = 0;
        this.lastSpeechAt = 0;
        this.turnStartAt = 0;
        this.firstInterimAt = 0;
        this.interimBehind = [];
        this.streamEnds = 0;
    }

    private resetTurnState(): void {
        this.acc = [];
        this.accLen = 0;
        this.lastInterim = '';
        this.clearTurnTracking();
    }

    private clearRotationTimers(): void {
        if (this.softRotateTimer) {
            clearTimeout(this.softRotateTimer);
            this.softRotateTimer = null;
        }
        if (this.hardRotateTimer) {
            clearTimeout(this.hardRotateTimer);
            this.hardRotateTimer = null;
        }
        this.rotateRequested = false;
    }

    private scheduleRotation(): void {
        this.clearRotationTimers();
        this.softRotateTimer = setTimeout(() => {
            this.softRotateTimer = null;
            this.requestRotation(HARD_ROTATE_GRACE_MS);
        }, SOFT_ROTATE_MS);
    }

    private requestRotation(maxWaitMs: number): void {
        if (!this.shouldReconnect || !this.session) return;
        if (!this.speechPending && !this.lastInterim) {
            this.rotateSession();
            return;
        }
        this.rotateRequested = true;
        if (this.hardRotateTimer) clearTimeout(this.hardRotateTimer);
        this.hardRotateTimer = setTimeout(() => {
            this.hardRotateTimer = null;
            this.rotateSession();
        }, maxWaitMs);
    }

    private rotateSession(): void {
        if (!this.shouldReconnect || !this.session) return;
        const oldSession = this.session;
        this.dropSession();
        try { oldSession.close(); } catch { /* closing rotated session */ }
        console.log('[GeminiLive] Rotating session proactively');
        this.scheduleReconnect();
    }

    /** Lets go of the current session. Words and unsent audio of an unfinished turn are kept. */
    private dropSession(): void {
        this.clearRotationTimers();
        const interim = this.lastInterim;
        const unsent = this.speechPending ? this.acc : [];
        const unsentLen = this.speechPending ? this.accLen : 0;
        if (interim) this.promotedGeneration = this.generation;
        if (Date.now() - this.connectedAt >= HEALTHY_SESSION_MS) this.reconnectAttempts = 0;
        this.session = null;
        this.generation += 1;
        this.resetTurnState();
        this.acc = unsent;
        this.accLen = unsentLen;
        // No boundary: the sentence may go on in the next session.
        if (interim) this.emit('transcript', { text: interim, isFinal: true, confidence: 1.0 });
    }

    /** Int16LE mono at the input rate. */
    public write(chunk: Buffer): void {
        if (!this.shouldReconnect) return;
        if (!this.session) {
            this.pending.push(chunk);
            if (this.pending.length > MAX_BUFFERED_CHUNKS) this.pending.shift();
            if (!this.isConnecting && !this.reconnectTimer) void this.connect();
            return;
        }
        this.send(chunk);
    }

    private send(chunk: Buffer): void {
        const samples = new Int16Array(chunk.buffer, chunk.byteOffset, Math.floor(chunk.byteLength / 2));
        // The native gate replaces a pause with one short silent chunk now and then. The server decides that a turn is
        // over from the length of the silence it hears, so a pause is stretched back to the time that really passed.
        const silent = samples.every(sample => sample === 0);
        const now = Date.now();
        if (silent) {
            if (!this.speechPending) {
                // An interim without its final means the final may still come: the hard timer decides then.
                if (this.rotateRequested && !this.lastInterim) this.rotateSession();
                return;
            }
            if (this.lastSpeechAt && now - this.lastSpeechAt > MAX_SILENCE_TAIL_MS) {
                this.clearTurnTracking();
                this.flush();
                return;
            }
        }
        const out = silent && this.lastSentAt ? this.silenceFor(Math.min(now - this.lastSentAt, MAX_FILL_MS)) : this.toTargetRate(samples);
        this.lastSentAt = now;
        if (!silent) {
            if (!this.speechPending && !this.turnStartAt) this.turnStartAt = now;
            this.speechPending = true;
            this.lastSpeechAt = now;
        }
        this.acc.push(out);
        this.accLen += out.length;
        if (this.accLen >= SEND_SAMPLES) this.flush();
    }

    private flush(): void {
        if (this.accLen === 0) return;
        const all = new Int16Array(this.accLen);
        let offset = 0;
        for (const part of this.acc) { all.set(part, offset); offset += part.length; }
        this.acc = [];
        this.accLen = 0;
        try {
            this.session?.sendRealtimeInput({
                audio: { data: Buffer.from(all.buffer, all.byteOffset, all.byteLength).toString('base64'), mimeType: `audio/pcm;rate=${TARGET_RATE}` },
            });
        } catch (error) {
            console.warn('[GeminiLive] write failed:', (error as Error).message);
        }
    }

    /**
     * The microphone gate heard the speech stop. Flush any partial tail immediately so server-side VAD
     * (configured with a 600 ms silence threshold) sees the pause right away without cutting off the silence
     * tail with audioStreamEnd, which left gemini-transcribe-live-1 stalling without finalizing.
     */
    public notifySpeechEnded(): void {
        if (!this.session || !this.speechPending) return;
        this.flush();
    }

    private median(values: number[]): number {
        if (!values.length) return 0;
        return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
    }

    private silenceFor(ms: number): Int16Array {
        return new Int16Array(Math.round(TARGET_RATE * ms / 1000));
    }

    private toTargetRate(input: Int16Array): Int16Array {
        if (this.inputSampleRate === TARGET_RATE) return input;
        const factor = this.inputSampleRate / TARGET_RATE;
        const length = Math.floor(input.length / factor);
        const out = new Int16Array(length);
        for (let i = 0; i < length; i++) {
            // Average the samples that fall into one output sample: a plain pick would alias.
            const from = Math.floor(i * factor);
            const to = Math.max(from + 1, Math.floor((i + 1) * factor));
            let sum = 0;
            for (let j = from; j < to && j < input.length; j++) sum += input[j];
            out[i] = Math.round(sum / (to - from));
        }
        return out;
    }

    private async connect(): Promise<void> {
        this.isConnecting = true;
        const generation = ++this.generation;
        const languageCodes = [...this.languageCodes];
        const useResumption = !this.resumptionDisabled;
        const handle = useResumption ? this.resumptionHandle : null;
        const config: LiveConnectConfig = {
            responseModalities: [Modality.TEXT],
            inputAudioTranscription: { languageCodes },
            realtimeInputConfig: {
                automaticActivityDetection: {
                    disabled: false,
                    endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
                    silenceDurationMs: VAD_SILENCE_MS,
                },
            },
        };
        if (useResumption) {
            config.sessionResumption = handle ? { handle } : {};
        }
        let session: Session | undefined;
        let refused = false;
        let failSetup: (error: Error) => void = () => {};
        const setupFailed = new Promise<never>((_resolve, reject) => { failSetup = reject; });
        const setupTimer = setTimeout(() => failSetup(new Error('Gemini Live did not answer the session setup')), SETUP_TIMEOUT_MS);
        try {
            const opening = this.ai.live.connect({
                model: this.model,
                config,
                callbacks: {
                    onmessage: (message) => this.handleMessage(message, generation),
                    onerror: (event) => {
                        const error = new Error(event.message || 'Gemini Live error');
                        if (!session) failSetup(error);
                        else if (generation === this.generation) this.emit('error', error);
                    },
                    onclose: (event) => {
                        if (session) {
                            this.handleClose(event.code, generation);
                            return;
                        }
                        refused = event.code === 1007 || event.code === 1008;
                        failSetup(new Error(`Gemini Live closed during setup (code ${event.code}${event.reason ? `: ${event.reason}` : ''})`));
                    },
                },
            });
            // A connect that completes after the timeout or a stop() must not leave its socket open.
            opening.then(late => { if (generation !== this.generation || !this.isConnecting) late.close(); }, () => {});
            session = await Promise.race([opening, setupFailed]);
            if (generation !== this.generation) return;
            this.session = session;
            this.connectedAt = Date.now();
            this.scheduleRotation();
            console.log(`[GeminiLive] Connected (${this.model})`);
            if (this.accLen > 0) this.flush();
            const queued = this.pending;
            this.pending = [];
            for (const chunk of queued) this.send(chunk);
        } catch (error) {
            if (generation !== this.generation) return;
            if (refused) {
                if (handle) this.resumptionHandle = null;
                else this.resumptionDisabled = true;
            }
            this.emit('error', error instanceof Error ? error : new Error(String(error)));
            this.scheduleReconnect();
        } finally {
            clearTimeout(setupTimer);
            if (generation === this.generation) this.isConnecting = false;
        }
    }

    private handleClose(code: number, generation: number): void {
        if (generation !== this.generation) return; // an old session closing after stop() or a rotation
        this.dropSession();
        console.log(`[GeminiLive] Closed: code=${code}`);
        this.scheduleReconnect();
    }

    private scheduleReconnect(): void {
        if (!this.shouldReconnect || this.reconnectTimer) return;
        const delay = this.reconnectAttempts === 0
            ? 0
            : Math.min(RECONNECT_BASE_DELAY_MS * 2 ** (this.reconnectAttempts - 1), RECONNECT_MAX_DELAY_MS);
        this.reconnectAttempts += 1;
        console.log(`[GeminiLive] Reconnecting in ${delay}ms...`);
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (this.shouldReconnect) void this.connect();
        }, delay);
    }

    private handleMessage(message: LiveServerMessage, generation: number): void {
        if (generation !== this.generation) {
            // A session that was replaced can still deliver its last final. Nothing else of it concerns the new one.
            const late = message.serverContent?.inputTranscription?.text;
            if (late?.trim() && generation !== this.promotedGeneration) {
                this.emit('transcript', { text: late, isFinal: true, confidence: 1.0, boundary: true });
            }
            return;
        }
        const update = message.sessionResumptionUpdate;
        if (update?.resumable && update.newHandle) {
            this.resumptionHandle = update.newHandle;
        }
        const content = message.serverContent;
        if (content) {
            const interim = content.interimInputTranscription?.text;
            if (interim?.trim()) {
                const now = Date.now();
                if (this.turnStartAt && !this.firstInterimAt) this.firstInterimAt = now;
                if (this.lastSpeechAt) this.interimBehind.push(now - this.lastSpeechAt);
                this.lastInterim = interim;
                this.emit('transcript', { text: interim, isFinal: false, confidence: 1.0 });
            }
            const final = content.inputTranscription?.text;
            if (final?.trim()) {
                if (this.lastSpeechAt) console.log(`[GeminiLive] final line ${Date.now() - this.lastSpeechAt} ms after the last speech audio (${final.length} chars)`);
                const firstInterimMs = this.turnStartAt && this.firstInterimAt ? this.firstInterimAt - this.turnStartAt : -1;
                console.log(`[GeminiLive] turn: ${firstInterimMs} ms from first speech to first interim, ${this.interimBehind.length} interims, behind the newest audio by median ${this.median(this.interimBehind)} ms and max ${Math.max(0, ...this.interimBehind)} ms, ${this.streamEnds} stream ends sent`);
                // No silence since the last speech audio: the speaker is already in the next turn, which stays pending.
                const nextTurnAt = this.speechPending && this.lastSentAt === this.lastSpeechAt ? this.lastSpeechAt : 0;
                this.clearTurnTracking();
                this.lastInterim = '';
                if (nextTurnAt) {
                    this.speechPending = true;
                    this.turnStartAt = this.lastSpeechAt = this.lastSentAt = nextTurnAt;
                }
                this.emit('transcript', { text: final, isFinal: true, confidence: 1.0, boundary: true });
            } else if (content.turnComplete) {
                console.log(`[GeminiLive] turnComplete without final (interims=${this.interimBehind.length}, streamEnds=${this.streamEnds}, keys=${Object.keys(content).join(',')})`);
            }
        }
        if (message.goAway) {
            const leftMs = parseDurationMs(message.goAway.timeLeft);
            console.log(`[GeminiLive] Server goAway (timeLeft=${message.goAway.timeLeft ?? 'unknown'})`);
            const waitMs = leftMs !== null ? Math.max(0, leftMs - GO_AWAY_MARGIN_MS) : HARD_ROTATE_GRACE_MS;
            if (waitMs === 0) this.rotateSession();
            else this.requestRotation(waitMs);
        }
    }
}
