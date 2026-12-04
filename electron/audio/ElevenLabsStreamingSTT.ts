import { EventEmitter } from 'events';
import WebSocket from 'ws';
import { RECOGNITION_LANGUAGES } from '../config/languages';

const ELEVENLABS_WS_URL = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime';

export class ElevenLabsStreamingSTT extends EventEmitter {
    private apiKey: string;
    private ws: WebSocket | null = null;
    private isActive = false;
    private shouldReconnect = false;
    private reconnectAttempts = 0;
    private reconnectTimer: NodeJS.Timeout | null = null;
    private inputSampleRate = 48000; // what the mic/system audio captures at
    private targetSampleRate = 16000; // what ElevenLabs Scribe v2 requires
    
    private buffer: Buffer[] = [];
    private isConnecting = false;
    private isSessionReady = false;
    private languageCode = 'en'; // Default to English
    
    
    // Chunk buffering properties (250ms @ 16k = 4000 samples)
    private pcmAccumulator: Int16Array[] = [];
    private pcmAccumulatorLen = 0;
    private readonly SEND_THRESHOLD_SAMPLES = 4000;
    private lastWriteAt = 0;
    private static readonly MAX_FILL_MS = 1000;
    
    constructor(apiKey: string) {
        super();
        this.apiKey = apiKey;
    }

    public setSampleRate(rate: number): void {
        this.inputSampleRate = rate;
        console.log(`[ElevenLabsStreaming] Input sample rate set to ${rate}Hz`);
        // We always downsample to 16000Hz for ElevenLabs
    }

    /** No-op - channel count is expected to be mono by ElevenLabs Scribe */
    public setAudioChannelCount(_count: number): void {}

    /** Recognition language - maps Pika key to ISO-639-1 for ElevenLabs */
    /** The ElevenLabs model; an empty value keeps the default. */
    private model = 'scribe_v2_realtime';

    public setModel(model: string): void {
        if (model.trim()) this.model = model.trim();
    }

    public setRecognitionLanguage(key: string): void {
        const config = RECOGNITION_LANGUAGES[key];
        if (config) {
            const newCode = config.iso639;
            if (this.languageCode !== newCode) {
                console.log(`[ElevenLabsStreaming] Language changed: ${this.languageCode} -> ${newCode}`);
                this.languageCode = newCode;
                
                if (this.isActive) {
                    console.log('[ElevenLabsStreaming] Restarting session to apply new language...');
                    this.stop();
                    this.start();
                }
            }
        }
    }

    /** No-op - credentials passed via API key */
    public setCredentials(_path: string): void {}

    public start(): void {
        if (this.isActive) return;     // Already active
        if (this.isConnecting) return; // Already mid-connect (prevents double-connect race)
        this.shouldReconnect = true;
        this.reconnectAttempts = 0;
        this.connect();
    }

    public stop(): void {
        this.shouldReconnect = false;
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        if (this.ws) {
            this.ws.removeAllListeners();
            this.ws.close();
            this.ws = null;
        }
        this.isActive = false;
        this.isConnecting = false;
        this.isSessionReady = false;
        this.buffer = [];
        this.pcmAccumulator = [];
        this.pcmAccumulatorLen = 0;
        console.log('[ElevenLabsStreaming] Stopped');
    }

    /**
     * Write raw PCM audio data.
     * ElevenLabs WebSocket expects "input_audio_chunk" in base64 16-bit PCM.
     * Note: Input from Pika DSP is 32-bit Float PCM (F32).
     */
    public write(chunk: Buffer): void {
        if (!this.isActive) return;

        if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.isSessionReady) {
            this.buffer.push(chunk);
            if (this.buffer.length > 500) {
                this.buffer.shift(); // Cap buffer size
                console.warn('[ElevenLabsStreaming] Buffer full — oldest audio chunk dropped.');
            }

            if (!this.isConnecting && this.shouldReconnect && !this.reconnectTimer) {
                console.log('[ElevenLabsStreaming] WS not ready. Lazy connecting on new audio...');
                this.connect();
            }
            return;
        }

        // Snapshot ws reference before async operations to guard against concurrent close
        const ws = this.ws;

        try {
            // The input buffer from the native module is ALREADY 16-bit PCM (Int16LE).
            // Do NOT read it as Float32.
            const inputS16 = new Int16Array(chunk.buffer, chunk.byteOffset, chunk.byteLength / 2);
            
            let outputS16: Int16Array;

            // The native gate replaces a pause with one short silent chunk now and then. The server decides that a
            // phrase is over from the length of the silence it hears, so a pause is stretched back to the time that
            // really passed.
            const now = Date.now();
            const silent = inputS16.every(sample => sample === 0);
            const elapsedMs = this.lastWriteAt ? Math.min(now - this.lastWriteAt, ElevenLabsStreamingSTT.MAX_FILL_MS) : 0;
            this.lastWriteAt = now;

            if (silent && elapsedMs > 0) {
                outputS16 = new Int16Array(Math.round(this.targetSampleRate * elapsedMs / 1000));
            } else if (this.inputSampleRate === this.targetSampleRate) {
                // No downsampling needed
                outputS16 = inputS16;
            } else {
                // Downsample from inputSampleRate (e.g. 48000) to 16000Hz
                const downsampleFactor = this.inputSampleRate / this.targetSampleRate;
                const outputLength = Math.floor(inputS16.length / downsampleFactor);
                outputS16 = new Int16Array(outputLength);

                for (let i = 0; i < outputLength; i++) {
                    // Simple decimation (take every Nth sample)
                    outputS16[i] = inputS16[Math.floor(i * downsampleFactor)];
                }
            }

            // Accumulate
            this.pcmAccumulator.push(outputS16);
            this.pcmAccumulatorLen += outputS16.length;

            if (this.pcmAccumulatorLen >= this.SEND_THRESHOLD_SAMPLES) {
                // Combine
                const combined = new Int16Array(this.pcmAccumulatorLen);
                let offset = 0;
                for (const arr of this.pcmAccumulator) {
                    combined.set(arr, offset);
                    offset += arr.length;
                }

                // Reset
                this.pcmAccumulator = [];
                this.pcmAccumulatorLen = 0;

                const base64 = Buffer.from(combined.buffer, combined.byteOffset, combined.byteLength).toString('base64');
                // ElevenLabs Scribe v2 requires fields message_type and audio_base_64
                // Use the snapshot captured earlier to avoid null-dereference from concurrent close
                if (ws && ws.readyState === WebSocket.OPEN) {
                    ws.send(JSON.stringify({
                        message_type: 'input_audio_chunk',
                        audio_base_64: base64,
                        // Both are required by the API schema; scribe_v2_realtime let them be absent.
                        commit: false,
                        sample_rate: this.targetSampleRate,
                    }));
                }
            }
        } catch (err) {
            console.warn('[ElevenLabsStreaming] write failed:', err);
        }
    }

    private connect(): void {
        if (this.isConnecting) return;
        this.isConnecting = true;
        this.isSessionReady = false;
        

        // raw WebSocket URL with parameters
        let url = `${ELEVENLABS_WS_URL}?model_id=${encodeURIComponent(this.model)}&audio_format=pcm_${this.targetSampleRate}` +
            // The default is manual commit and nothing here sends one, so no line was ever final.
            `&commit_strategy=vad&vad_silence_threshold_secs=0.8`;
        
        // Add language hints to prevent regional language hallucinations
        if (this.languageCode) {
            url += `&language_code=${this.languageCode}&include_language_detection=true`;
        }
        
        console.log(`[ElevenLabsStreaming] Connecting with URL: ${url.replace(this.apiKey, '***')}`);

        this.ws = new WebSocket(url, {
            headers: {
                'xi-api-key': this.apiKey,
            }
        });

        this.ws.on('open', () => {
            this.isActive = true;
            this.isConnecting = false;
            this.reconnectAttempts = 0;
            console.log('[ElevenLabsStreaming] Connected');
            
            // Note: ElevenLabs might require waiting for 'session_started' before sending.
            // We'll flush the buffer in 'session_started'.
        });

        this.ws.on('message', (data: WebSocket.RawData) => {
            try {
                const rawStr = data.toString();
                const msg = JSON.parse(rawStr);

                // Note: The websocket API might use "type" or "message_type"
                const msgType = msg.type || msg.message_type;

                switch (msgType) {
                    case 'session_started':
                        console.log('[ElevenLabsStreaming] Session started:', msg.config);
                        this.isSessionReady = true;
                        
                        // Flush buffered audio now that session is strictly ready
                        while (this.buffer.length > 0) {
                            const chunk = this.buffer.shift();
                            if (chunk) {
                                this.write(chunk);
                            }
                        }
                        break;

                    case 'partial_transcript':
                        if (msg.text) {
                            this.emit('transcript', { 
                                text: msg.text, 
                                isFinal: false, 
                                confidence: 1.0 
                            });
                        }
                        break;

                    case 'committed_transcript':
                        if (msg.text) {
                            this.emit('transcript', { 
                                text: msg.text, 
                                isFinal: true, 
                                confidence: 1.0 
                            });
                        }
                        break;

                    case 'auth_error':
                        this.rejectRequest(msg, msgType);
                        break;

                    default:
                        // The first message of a connection is session_started; anything else before it is the
                        // service refusing the request (a bad model, parameter or key).
                        if (!this.isSessionReady) {
                            this.rejectRequest(msg, msgType);
                        } else if (msg.error) {
                            console.error('[ElevenLabsStreaming] Server error:', msg.error);
                            this.emit('error', new Error(this.serviceText(msg, msgType)));
                        } else {
                            console.log('[ElevenLabsStreaming] Received message:', msgType, Object.keys(msg));
                        }
                }
            } catch (err) {
                console.error('[ElevenLabsStreaming] Failed to parse message:', err);
            }
        });

        this.ws.on('close', (code, reason) => {
            // Null out the ws reference immediately to prevent stale reuse
            this.ws = null;
            this.isConnecting = false;
            this.isSessionReady = false;
            console.log(`[ElevenLabsStreaming] Closed: code=${code} reason=${reason}`);
            if (this.shouldReconnect && code !== 1000) {
                this.scheduleReconnect();
            } else {
                // If not reconnecting, mark session as truly inactive
                this.isActive = false;
            }
        });

        this.ws.on('error', (err) => {
            console.error('[ElevenLabsStreaming] WS error:', err);
            this.emit('error', err);
        });
    }

    /** The service refused the request: reconnecting would be refused again, so stop and show its own words. */
    private rejectRequest(msg: Record<string, any>, msgType: string): void {
        if (!this.shouldReconnect) return; // the service may send several errors before the socket closes
        const text = this.serviceText(msg, msgType);
        console.error('[ElevenLabsStreaming] Request rejected:', text);
        this.shouldReconnect = false;
        this.emit('error', new Error(text));
        this.ws?.close();
    }

    /** The text of a server error message (a string or an object with a message), else its type. */
    private serviceText(msg: Record<string, any>, msgType: string): string {
        const detail = msg.error ?? msg.message;
        return (typeof detail === 'string' ? detail : detail?.message) || msgType || 'unknown error message';
    }

    private scheduleReconnect(): void {
        if (!this.shouldReconnect) return;
        
        const delay = Math.min(1000 * Math.pow(2, this.reconnectAttempts), 30000);
        this.reconnectAttempts++;
        
        console.log(`[ElevenLabsStreaming] Reconnecting in ${delay}ms...`);
        this.reconnectTimer = setTimeout(() => {
            this.reconnectTimer = null;
            if (this.shouldReconnect) {
                this.connect();
            }
        }, delay);
    }
}
