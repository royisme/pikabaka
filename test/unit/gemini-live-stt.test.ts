import t from 'tap';
import path from 'node:path';
import { mockRequire } from '../../node_modules/@tapjs/mock/dist/esm/mock-require.js';

interface Callbacks {
    onmessage(message: unknown): void;
    onerror?(event: { message?: string }): void;
    onclose(event: { code: number; reason?: string }): void;
}
interface Connection {
    model: string;
    config: {
        inputAudioTranscription: { languageCodes: string[] };
        realtimeInputConfig?: { automaticActivityDetection?: { disabled?: boolean; endOfSpeechSensitivity?: string; silenceDurationMs?: number } };
        sessionResumption?: { handle?: string };
    };
    callbacks: Callbacks;
    closed: boolean;
    /** How many audio pieces this session received. */
    heard: number;
    /** The service answers the setup: like the SDK, the message is delivered first and connect() resolves after it. */
    setup(): void;
}
type Adapter = { notifySpeechEnded(): void; setSampleRate(rate: number): void; setRecognitionLanguage(key: string, secondaryKey?: string): void; start(): void; write(chunk: Buffer): void; stop(): void; on(event: string, fn: (value: never) => void): void };

function load() {
    const connects: Connection[] = [];
    const sent: Array<{ audio: { data: string; mimeType: string } }> = [];
    const { GeminiLiveSTT } = mockRequire(path.resolve('electron/audio/GeminiLiveSTT.ts'), {
        '@google/genai': {
            Modality: { TEXT: 'TEXT' },
            EndSensitivity: { END_SENSITIVITY_HIGH: 'END_SENSITIVITY_HIGH' },
            GoogleGenAI: class {
                live = {
                    // Like the SDK: pending until setupComplete, and pending for good when the socket closes before it.
                    connect: (args: Pick<Connection, 'model' | 'config' | 'callbacks'>) => new Promise(resolve => {
                        const entry: Connection = {
                            ...args,
                            closed: false,
                            heard: 0,
                            setup() {
                                args.callbacks.onmessage({ setupComplete: {} });
                                resolve({
                                    sendRealtimeInput: (input: (typeof sent)[number]) => { entry.heard += 1; sent.push(input); },
                                    close() { entry.closed = true; },
                                });
                            },
                        };
                        connects.push(entry);
                    }),
                };
            },
        },
    }) as { GeminiLiveSTT: new (key: string) => Adapter };
    return { GeminiLiveSTT, stt: new GeminiLiveSTT('invented-key'), connects, sent };
}
import { fetchSttModels } from '../../electron/utils/sttModels';

const ready = () => new Promise<void>(resolve => setImmediate(resolve));
const open = async (connection: Connection) => {
    connection.setup();
    await ready();
};
const TONE = Buffer.alloc(1600 * 2);
for (let i = 0; i < 1600; i++) TONE.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);
const SILENCE = Buffer.alloc(320 * 2);

/** Replaces the timers and Date.now for one test. */
function fakeClock(t: { teardown(fn: () => void): void }) {
    const real = { setTimeout: global.setTimeout, clearTimeout: global.clearTimeout, now: Date.now };
    const timers = new Map<number, { at: number; ms: number; fn: () => void }>();
    let now = 1_000_000;
    let nextId = 1;
    global.setTimeout = ((fn: () => void, ms = 0) => {
        timers.set(nextId, { at: now + ms, ms, fn });
        return nextId++ as unknown as NodeJS.Timeout;
    }) as typeof setTimeout;
    global.clearTimeout = ((id: NodeJS.Timeout) => { timers.delete(id as unknown as number); }) as typeof clearTimeout;
    Date.now = () => now;
    t.teardown(() => {
        global.setTimeout = real.setTimeout;
        global.clearTimeout = real.clearTimeout;
        Date.now = real.now;
    });
    return {
        /** The delays of the timers that are running. */
        waits: () => [...timers.values()].map(timer => timer.ms),
        async advance(ms: number) {
            now += ms;
            const due = [...timers].filter(([, timer]) => timer.at <= now);
            for (const [id, timer] of due) {
                if (timers.delete(id)) timer.fn();
            }
            await ready();
        },
    };
}

/** A started adapter whose first session is open, on a fake clock. */
async function opened(t: { teardown(fn: () => void): void }) {
    const clock = fakeClock(t);
    const { stt, connects } = load();
    const seen: Array<[string, boolean, boolean]> = [];
    const errors: string[] = [];
    stt.on('transcript', (value: never) => {
        const line = value as { text: string; isFinal: boolean; boundary?: boolean };
        seen.push([line.text, line.isFinal, !!line.boundary]);
    });
    stt.on('error', (error: never) => errors.push((error as Error).message));
    stt.start();
    await open(connects[0]);
    return { clock, stt, connects, seen, errors };
}
const interim = (text: string) => ({ serverContent: { interimInputTranscription: { text } } });
const final = (text: string) => ({ serverContent: { inputTranscription: { text } } });
const goAway = (timeLeft: string) => ({ goAway: { timeLeft } });
const handle = (newHandle: string) => ({ sessionResumptionUpdate: { resumable: true, newHandle } });

t.test('interim text is not final, the turn text is final with a boundary', async t => {
    const { stt, connects } = load();
    const seen: Array<{ text: string; isFinal: boolean; boundary?: boolean }> = [];
    stt.on('transcript', (value: never) => seen.push(value));
    stt.start();
    await open(connects.at(-1)!);
    connects[0].callbacks.onmessage({ serverContent: { interimInputTranscription: { text: 'Invented line so' } } });
    connects[0].callbacks.onmessage({ serverContent: { inputTranscription: { text: 'Invented line so far.' } } });
    connects[0].callbacks.onmessage({ serverContent: {} });
    t.same(seen.map(s => [s.text, s.isFinal, !!s.boundary]), [['Invented line so', false, false], ['Invented line so far.', true, true]]);
    stt.stop();
});

t.test('48 kHz audio is sent as 16 kHz in 100 ms pieces with server VAD and bilingual language hints', async t => {
    const { stt, connects, sent } = load();
    stt.setSampleRate(48000);
    stt.setRecognitionLanguage('chinese', 'french');
    stt.start();
    await open(connects.at(-1)!);
    t.equal(connects[0].model, 'gemini-transcribe-live-1');
    t.same(connects[0].config.inputAudioTranscription.languageCodes, ['zh', 'fr']);
    t.same(connects[0].config.realtimeInputConfig?.automaticActivityDetection, {
        disabled: false,
        endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
        silenceDurationMs: 600,
    });
    const tone = Buffer.alloc(4800 * 2);
    for (let i = 0; i < 4800; i++) tone.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);
    stt.write(tone);
    t.equal(sent.length, 1);
    t.equal(sent[0].audio.mimeType, 'audio/pcm;rate=16000');
    t.equal(Buffer.from(sent[0].audio.data, 'base64').length, 1600 * 2, '4800 samples at 48 kHz become 1600 at 16 kHz');
    stt.setRecognitionLanguage('auto', 'french');
    await ready();
    await open(connects[1]);
    t.same(connects[1].config.inputAudioTranscription.languageCodes, [], 'auto clears language hints even if secondary is passed');
    stt.stop();
});

t.test('the Gemini model list is the live transcription models the service lists', async t => {
    const asked: Array<{ url: string; key: string }> = [];
    const { fetchSttModels: fetchFrom } = mockRequire(path.resolve('electron/utils/sttModels.ts'), {
        axios: {
            get: async (url: string, options: { headers: Record<string, string> }) => {
                asked.push({ url, key: options.headers['x-goog-api-key'] });
                return { data: { models: [{ name: 'models/invented-transcribe-live-2' }, { name: 'models/invented-transcribe-2' }, { name: 'models/invented-chat' }] } };
            },
            isAxiosError: () => false,
        },
    }) as { fetchSttModels: typeof fetchSttModels };
    t.same(await fetchFrom('gemini', 'invented-key'), [{ id: 'invented-transcribe-live-2', label: 'invented-transcribe-live-2' }]);
    t.same(asked, [{ url: 'https://generativelanguage.googleapis.com/v1beta/models', key: 'invented-key' }]);
});

t.test('notifySpeechEnded flushes partial tail without cutting off server VAD via audioStreamEnd', async t => {
    const { stt, connects, sent } = load();
    const streamEnds = () => (sent as unknown as Array<{ audioStreamEnd?: boolean }>).filter(input => input.audioStreamEnd).length;
    stt.start();
    await open(connects.at(-1)!);
    stt.notifySpeechEnded();
    t.equal(sent.length, 0, 'nothing was said yet');
    const tone = Buffer.alloc(320 * 2);
    for (let i = 0; i < 320; i++) tone.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);
    stt.write(tone);
    stt.notifySpeechEnded();
    stt.notifySpeechEnded();
    t.equal(streamEnds(), 0, 'relies on server VAD silence threshold rather than audioStreamEnd');
    t.equal(sent.filter(input => (input as { audio?: unknown }).audio).length, 1, 'the unsent audio tail goes out immediately');
    stt.stop();
});

t.test('idle keepalive silence stops after finalization and resumes on next speech', async t => {
    const { stt, connects, sent } = load();
    const audioCount = () => sent.filter(input => Boolean(input.audio)).length;
    const silence = Buffer.alloc(1600 * 2);
    const tone = Buffer.alloc(1600 * 2);
    for (let i = 0; i < 1600; i++) tone.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);

    stt.start();
    await open(connects.at(-1)!);

    stt.write(silence);
    t.equal(sent.length, 0, 'pre-speech keepalive does not open the audio stream');

    stt.write(tone);
    t.equal(audioCount(), 1);
    await new Promise(resolve => setTimeout(resolve, 110));
    stt.write(Buffer.alloc(320 * 2));
    t.equal(audioCount(), 2, 'silence tail during pending turn is forwarded for server VAD');

    connects[0].callbacks.onmessage({ serverContent: { inputTranscription: { text: 'Invented finalized turn.' } } });
    const countAfterFinal = sent.length;
    stt.write(silence);
    stt.write(silence);
    t.equal(sent.length, countAfterFinal, 'idle keepalives after finalization are dropped');

    stt.write(tone);
    t.equal(audioCount(), 3, 'non-silent speech starts the next turn');
    stt.stop();
});

t.test('silent chunks during active speech are still stretched and sent', async t => {
    const { stt, connects, sent } = load();
    const tone = Buffer.alloc(1600 * 2);
    for (let i = 0; i < 1600; i++) tone.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);

    stt.start();
    await open(connects.at(-1)!);

    stt.write(tone);
    t.equal(sent.length, 1);

    await new Promise(resolve => setTimeout(resolve, 120));
    stt.write(Buffer.alloc(320 * 2));
    t.equal(sent.length, 2, 'intra-turn digital silence stretches past 100 ms and flushes');
    const pcm = Buffer.from(sent[1].audio.data, 'base64');
    t.ok(pcm.length >= 1600 * 2, 'stretched silence covers elapsed time');
    t.ok(pcm.every(byte => byte === 0), 'stretched chunk contains silence');
    stt.stop();
});

t.test('stop resets buffered audio, lastSentAt, and turn counters across meetings', async t => {
    const { stt, connects, sent } = load();
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logs.push(args.map(String).join(' '));
    t.teardown(() => { console.log = origLog; });

    const tone = Buffer.alloc(1600 * 2);
    for (let i = 0; i < 1600; i++) tone.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);
    const partialTone = Buffer.alloc(800 * 2);
    for (let i = 0; i < 800; i++) partialTone.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);
    const silence = Buffer.alloc(1600 * 2);

    stt.start();
    await open(connects.at(-1)!);
    stt.write(tone);
    stt.write(partialTone);
    t.equal(sent.length, 1, 'partial tail remains buffered until stop');
    stt.stop();

    await new Promise(resolve => setTimeout(resolve, 50));
    stt.start();
    await open(connects.at(-1)!);

    stt.write(silence);
    t.equal(sent.length, 1, 'initial silent chunk in new meeting is not stretched or sent');

    stt.write(partialTone);
    t.equal(sent.length, 1, 'previous meeting buffer was cleared so 50 ms does not flush');

    stt.notifySpeechEnded();
    t.equal(sent.length, 2, 'notifySpeechEnded flushes the partial tail');
    connects[1].callbacks.onmessage({ serverContent: { turnComplete: true } });
    connects[1].callbacks.onmessage({ serverContent: { inputTranscription: { text: 'Invented second meeting line.' } } });
    const turnCompleteLog = logs.find(line => line.includes('[GeminiLive] turnComplete without final'));
    t.ok(turnCompleteLog, 'turnComplete without final logs non-text metadata');
    const turnLog = logs.find(line => line.includes('[GeminiLive] turn:'));
    t.ok(turnLog, 'turn telemetry logged for second meeting');
    t.ok(turnLog!.includes('-1 ms from first speech to first interim'), 'missing interim logs -1 instead of negative epoch');
    t.ok(turnLog!.includes('0 stream ends sent'), 'streamEnds counter was reset across meetings');
    stt.stop();
});

t.test('MAX_SILENCE_TAIL_MS expiry resets turnStartAt so the next turn does not log stale latency', async t => {
    let now = 1_000_000;
    const origNow = Date.now;
    Date.now = () => now;
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logs.push(args.map(String).join(' '));
    t.teardown(() => { Date.now = origNow; console.log = origLog; });

    const { stt, connects } = load();
    const tone = Buffer.alloc(1600 * 2);
    for (let i = 0; i < 1600; i++) tone.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);
    const silence = Buffer.alloc(320 * 2);

    stt.start();
    await open(connects.at(-1)!);

    stt.write(tone);
    now += 2_500;
    stt.write(silence); // exceeds MAX_SILENCE_TAIL_MS without a server final

    now += 25_000;
    stt.write(tone);
    now += 120;
    connects[0].callbacks.onmessage({ serverContent: { interimInputTranscription: { text: 'Invented fresh' } } });
    now += 80;
    connects[0].callbacks.onmessage({ serverContent: { inputTranscription: { text: 'Invented fresh turn.' } } });

    const turnLog = logs.find(line => line.includes('[GeminiLive] turn:'));
    t.ok(turnLog, 'turn telemetry logged');
    t.ok(turnLog!.includes('120 ms from first speech to first interim'), `expected 120 ms, got: ${turnLog}`);
    stt.stop();
});

t.test('goAway defers rotation until active turn finishes and resumes with sessionResumption handle', async t => {
    const { clock, stt, connects } = await opened(t);
    t.same(connects[0].config.sessionResumption, {});
    connects[0].callbacks.onmessage(handle('invented-resume-token-1'));

    stt.write(TONE);
    connects[0].callbacks.onmessage(goAway('30s'));
    await clock.advance(700);
    stt.write(SILENCE);
    t.equal(connects[0].closed, false, 'does not rotate mid-speech while turn is active');

    connects[0].callbacks.onmessage(final('Invented completed phrase.'));
    t.equal(connects[0].closed, false, 'the final itself does not close the session');
    stt.write(SILENCE);
    await clock.advance(0);
    t.equal(connects[0].closed, true, 'old session closes on the first silence after the final');
    t.equal(connects.length, 2);
    t.same(connects[1].config.sessionResumption, { handle: 'invented-resume-token-1' });

    stt.write(TONE);
    await open(connects[1]);
    t.equal(connects[1].heard, 1, 'audio written while connecting reaches the new session');
    stt.stop();
});

t.test('rotation keeps the next sentence when its audio was sent before the final of the last one', async t => {
    const { clock, stt, connects } = await opened(t);
    stt.write(TONE);
    connects[0].callbacks.onmessage(goAway('30s'));
    await clock.advance(700);
    stt.write(SILENCE);
    for (let i = 0; i < 8; i++) {
        await clock.advance(100);
        stt.write(TONE);
    }
    connects[0].callbacks.onmessage(final('Invented first sentence.'));
    t.equal(connects[0].closed, false);

    const before = connects[0].heard;
    await clock.advance(700);
    stt.write(SILENCE);
    t.equal(connects[0].closed, false, 'the pause after the second sentence does not rotate before its final');
    t.equal(connects[0].heard, before + 1, 'the server hears that pause, so it can finalize');

    connects[0].callbacks.onmessage(final('Invented second sentence.'));
    stt.write(SILENCE);
    t.equal(connects[0].closed, true);
    await clock.advance(0);
    await open(connects[1]);
    stt.stop();
});

t.test('a final slower than the silence tail still arrives before the rotation', async t => {
    const { clock, stt, connects, seen } = await opened(t);
    stt.write(TONE);
    connects[0].callbacks.onmessage(interim('Invented slow'));
    connects[0].callbacks.onmessage(goAway('30s'));
    await clock.advance(2_500);
    stt.write(SILENCE);
    stt.write(SILENCE);
    t.equal(connects[0].closed, false, 'the final of the heard words is still awaited');
    connects[0].callbacks.onmessage(final('Invented slow line.'));
    stt.write(SILENCE);
    t.equal(connects[0].closed, true);
    t.same(seen, [['Invented slow', false, false], ['Invented slow line.', true, true]]);
    await clock.advance(0);
    await open(connects[1]);
    stt.stop();
});

t.test('the hard timer emits the last interim as final before it closes the session', async t => {
    const { clock, stt, connects, seen } = await opened(t);
    stt.write(TONE);
    connects[0].callbacks.onmessage(interim('Invented words without an end'));
    connects[0].callbacks.onmessage(goAway('30s'));
    await clock.advance(26_000);
    stt.write(TONE);
    t.equal(connects[0].closed, false);
    await clock.advance(1_000);
    t.equal(connects[0].closed, true);
    const promoted = [['Invented words without an end', false, false], ['Invented words without an end', true, false]];
    t.same(seen, promoted, 'final without a boundary: the sentence goes on in the next session');

    connects[0].callbacks.onmessage(final('Invented words without an end.'));
    t.same(seen, promoted, 'a late final does not repeat the words');
    await clock.advance(0);
    await open(connects[1]);
    stt.stop();
});

t.test('an unexpected close mid-turn keeps the last interim and the unsent audio', async t => {
    const { clock, stt, connects, seen } = await opened(t);
    stt.write(TONE.subarray(0, 1600)); // 50 ms, less than one piece
    connects[0].callbacks.onmessage(interim('Invented cut line'));
    t.equal(connects[0].heard, 0);
    connects[0].callbacks.onclose({ code: 1011 });
    t.same(seen.at(-1), ['Invented cut line', true, false]);
    await clock.advance(0);
    t.same(connects[1].config.sessionResumption, {}, 'a close after setup keeps resumption on');
    await open(connects[1]);
    t.equal(connects[1].heard, 1, 'the partial piece goes to the new session');
    stt.stop();
});

t.test('an idle stream rotates when the soft timer fires', async t => {
    const { clock, stt, connects } = await opened(t);
    t.same(clock.waits(), [495_000]);
    await clock.advance(495_000);
    await clock.advance(0);
    t.equal(connects[0].closed, true);
    t.equal(connects.length, 2);
    await open(connects[1]);
    stt.stop();
});

t.test('sessions that close soon after setup back off; one that lived 30 s retries at once', async t => {
    const { clock, stt, connects } = await opened(t);
    for (const delay of [0, 1000, 2000, 4000]) {
        const current = connects.at(-1)!;
        current.callbacks.onmessage(interim('Invented sign of life'));
        await clock.advance(5);
        current.callbacks.onclose({ code: 1011 });
        t.same(clock.waits(), [delay]);
        await clock.advance(delay);
        await open(connects.at(-1)!);
    }
    await clock.advance(30_000);
    connects.at(-1)!.callbacks.onclose({ code: 1011 });
    t.same(clock.waits(), [0]);
    stt.stop();
});

t.test('a goAway right after setup does not rotate in a tight loop', async t => {
    const { clock, stt, connects } = await opened(t);
    for (const delay of [0, 1000, 2000]) {
        connects.at(-1)!.callbacks.onmessage(goAway('0s'));
        t.same(clock.waits(), [delay]);
        await clock.advance(delay);
        await open(connects.at(-1)!);
    }
    stt.stop();
});

t.test('a close before setupComplete is retried, and only a refusal drops resumption', async t => {
    const { clock, stt, connects, errors } = await opened(t);
    const next = async () => { await clock.advance(clock.waits()[0]); return connects.at(-1)!; };
    connects[0].callbacks.onmessage(handle('invented-resume-token-2'));
    connects[0].callbacks.onclose({ code: 1011 });

    const dropped = await next();
    dropped.callbacks.onclose({ code: 1006 });
    await ready();
    t.same(errors, ['Gemini Live closed during setup (code 1006)']);

    const refusedHandle = await next();
    t.same(refusedHandle.config.sessionResumption, { handle: 'invented-resume-token-2' }, 'a network error keeps the handle');
    refusedHandle.callbacks.onclose({ code: 1008, reason: 'invented reason' });
    await ready();
    t.equal(errors.at(-1), 'Gemini Live closed during setup (code 1008: invented reason)');

    const refusedField = await next();
    t.same(refusedField.config.sessionResumption, {}, 'a refused handle is dropped first');
    refusedField.callbacks.onclose({ code: 1007 });
    await ready();

    const plain = await next();
    t.equal(plain.config.sessionResumption, undefined, 'then resumption itself');
    stt.write(TONE);
    await open(plain);
    t.equal(plain.heard, 1, 'recognition works again');
    stt.stop();
});

t.test('a setup that is never answered times out, and a late answer leaves no open session', async t => {
    const { clock, stt, connects, errors } = await opened(t);
    connects[0].callbacks.onclose({ code: 1011 });
    await clock.advance(0);
    await clock.advance(15_000);
    t.same(errors, ['Gemini Live did not answer the session setup']);
    await open(connects[1]);
    t.equal(connects[1].closed, true);
    await clock.advance(1_000);
    t.same(connects[2].config.sessionResumption, {}, 'a timeout is not a refusal');
    await open(connects[2]);
    t.equal(connects[2].closed, false);
    stt.stop();
});

t.test('late messages of a replaced session do not touch the new one', async t => {
    const { clock, stt, connects, seen } = await opened(t);
    connects[0].callbacks.onmessage(goAway('30s'));
    await clock.advance(0);
    await open(connects[1]);
    connects[1].callbacks.onmessage(handle('invented-new-token'));
    stt.write(TONE);

    connects[0].callbacks.onmessage(final('Invented late line.'));
    connects[0].callbacks.onmessage(handle('invented-old-token'));
    connects[0].callbacks.onmessage(goAway('0s'));
    connects[0].callbacks.onclose({ code: 1000 });
    t.same(seen, [['Invented late line.', true, true]], 'the late final is not lost');
    t.equal(connects[1].closed, false);

    await clock.advance(200);
    stt.write(SILENCE);
    t.equal(connects[1].heard, 2, 'the turn of the new session is still open');
    connects[1].callbacks.onclose({ code: 1011 });
    await clock.advance(clock.waits()[0]);
    t.same(connects[2].config.sessionResumption, { handle: 'invented-new-token' });
    await open(connects[2]);
    stt.stop();
});

t.test('a language change while connecting reaches the new session with the audio heard so far', async t => {
    const { stt, connects } = load();
    stt.start();
    stt.write(TONE);
    stt.setRecognitionLanguage('french');
    await open(connects[0]);
    t.equal(connects[0].closed, true);
    t.same(connects[1].config.inputAudioTranscription.languageCodes, ['fr']);
    await open(connects[1]);
    t.equal(connects[1].heard, 1);
    t.equal(connects.length, 2);
    stt.stop();
});

t.test('stop and start while connecting leave one session, and none after the last stop', async t => {
    const { stt, connects } = load();
    stt.start();
    stt.stop();
    stt.start();
    await open(connects[0]);
    stt.write(TONE);
    await open(connects[1]);
    t.same(connects.map(c => [c.closed, c.heard]), [[true, 0], [false, 1]]);
    stt.stop();
    t.same(connects.map(c => c.closed), [true, true]);
});

t.test('stray interim after MAX_SILENCE_TAIL_MS and simultaneous goAway+final keep state clean', async t => {
    let now = 2_000_000;
    const origNow = Date.now;
    Date.now = () => now;
    const logs: string[] = [];
    const origLog = console.log;
    console.log = (...args: unknown[]) => logs.push(args.map(String).join(' '));
    t.teardown(() => { Date.now = origNow; console.log = origLog; });

    const { stt, connects } = load();
    const seen: Array<{ text: string; isFinal: boolean }> = [];
    stt.on('transcript', (value: never) => seen.push(value));
    const tone = Buffer.alloc(1600 * 2);
    for (let i = 0; i < 1600; i++) tone.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);

    stt.start();
    await open(connects.at(-1)!);

    stt.write(tone);
    now += 2_500;
    stt.write(Buffer.alloc(320 * 2)); // expires MAX_SILENCE_TAIL_MS and clears lastSpeechAt

    now += 15_000;
    connects[0].callbacks.onmessage({ serverContent: { interimInputTranscription: { text: 'Invented stray interim' } } });

    stt.write(tone);
    now += 50;
    connects[0].callbacks.onmessage({
        goAway: { timeLeft: '1s' },
        serverContent: { inputTranscription: { text: 'Invented clean final.' } },
    });
    await new Promise(resolve => setTimeout(resolve, 20));
    await open(connects[1]);

    const turnLog = logs.find(line => line.includes('[GeminiLive] turn:'));
    t.ok(turnLog, 'turn telemetry logged');
    t.ok(turnLog!.includes('max 0 ms'), `stray idle interim did not pollute interimBehind max: ${turnLog}`);
    t.same(seen.map(s => [s.text, s.isFinal]), [['Invented stray interim', false], ['Invented clean final.', true]]);
    t.equal(connects[0].closed, true, 'goAway rotated after emitting final');
    t.equal(connects.length, 2, 'opened replacement session');
    stt.stop();
});
