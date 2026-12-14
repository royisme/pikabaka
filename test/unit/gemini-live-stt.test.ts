import t from 'tap';
import path from 'node:path';
import { mockRequire } from '../../node_modules/@tapjs/mock/dist/esm/mock-require.js';

interface Callbacks { onmessage(message: unknown): void }
type Adapter = { notifySpeechEnded(): void; setSampleRate(rate: number): void; setRecognitionLanguage(key: string, secondaryKey?: string): void; start(): void; write(chunk: Buffer): void; stop(): void; on(event: string, fn: (value: never) => void): void };

function load() {
    const connects: Array<{
        model: string;
        config: {
            inputAudioTranscription: { languageCodes: string[] };
            realtimeInputConfig?: { automaticActivityDetection?: { disabled?: boolean; endOfSpeechSensitivity?: string; silenceDurationMs?: number } };
        };
        callbacks: Callbacks;
    }> = [];
    const sent: Array<{ audio: { data: string; mimeType: string } }> = [];
    const { GeminiLiveSTT } = mockRequire(path.resolve('electron/audio/GeminiLiveSTT.ts'), {
        '@google/genai': {
            Modality: { TEXT: 'TEXT' },
            EndSensitivity: { END_SENSITIVITY_HIGH: 'END_SENSITIVITY_HIGH' },
            GoogleGenAI: class { live = { connect: async (args: (typeof connects)[number]) => { connects.push(args); return { sendRealtimeInput: (input: (typeof sent)[number]) => sent.push(input), close() {} }; } }; },
        },
    }) as { GeminiLiveSTT: new (key: string) => Adapter };
    return { stt: new GeminiLiveSTT('invented-key'), connects, sent };
}
import { fetchSttModels } from '../../electron/utils/sttModels';

const ready = () => new Promise<void>(resolve => setImmediate(resolve));

t.test('interim text is not final, the turn text is final with a boundary', async t => {
    const { stt, connects } = load();
    const seen: Array<{ text: string; isFinal: boolean; boundary?: boolean }> = [];
    stt.on('transcript', (value: never) => seen.push(value));
    stt.start();
    await ready();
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
    await ready();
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
    const { stt, sent } = load();
    const streamEnds = () => (sent as unknown as Array<{ audioStreamEnd?: boolean }>).filter(input => input.audioStreamEnd).length;
    stt.start();
    await ready();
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
    await ready();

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
    const { stt, sent } = load();
    const tone = Buffer.alloc(1600 * 2);
    for (let i = 0; i < 1600; i++) tone.writeInt16LE(Math.round(Math.sin(i / 8) * 8000), i * 2);

    stt.start();
    await ready();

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
    await ready();
    stt.write(tone);
    stt.write(partialTone);
    t.equal(sent.length, 1, 'partial tail remains buffered until stop');
    stt.stop();

    await new Promise(resolve => setTimeout(resolve, 50));
    stt.start();
    await ready();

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
