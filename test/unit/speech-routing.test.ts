import t, { type Test } from 'tap';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import TranscriptPanel from '../../src/components/meeting/TranscriptPanel';
import { audioStatus } from '../../src/lib/audioStatus';
import { mockRequire } from '../../node_modules/@tapjs/mock/dist/esm/mock-require.js';
import type { AppState } from '../../electron/main';

const file = (name: string) => path.resolve(`electron/${name}.ts`);
const services = [
    ['deepgram', 'Deepgram', 'getDeepgramApiKey', 'DeepgramStreamingSTT'],
    ['soniox', 'Soniox', 'getSonioxApiKey', 'SonioxStreamingSTT'],
    ['elevenlabs', 'ElevenLabs', 'getElevenLabsApiKey', 'ElevenLabsStreamingSTT'],
    ['openai', 'OpenAI', 'getOpenAiSttApiKey', 'OpenAIStreamingSTT'],
    ['groq', 'Groq', 'getGroqSttApiKey', 'RestSTT'],
    ['azure', 'Azure', 'getAzureApiKey', 'RestSTT'],
    ['ibmwatson', 'IBM Watson', 'getIbmWatsonApiKey', 'RestSTT'],
];

function pipeline(service: string | undefined, credential?: string) {
    const constructed: string[] = [];
    const argumentsByProvider: unknown[][] = [];
    const started: string[] = [];
    const credentials = {
        getSttProvider: () => service || 'google',
        getSttLanguage: () => 'english-us', getSttLanguageUser: () => 'japanese',
        getSttModel: () => 'invented-model', getGroqSttModel: () => 'invented-groq-model',
        getAzureRegion: () => 'westeurope', getIbmWatsonRegion: () => 'us-south',
        getGoogleServiceAccountPath: () => credential,
        getLocalSttHost: () => credential,
        ...Object.fromEntries(services.map(([, , getter]) => [getter, () => credential])),
    };
    const modules = ['GoogleSTT', 'RestSTT', 'DeepgramStreamingSTT', 'SonioxStreamingSTT', 'ElevenLabsStreamingSTT', 'OpenAIStreamingSTT', 'SystemAudioCapture', 'MicrophoneCapture'];
    const mocks = Object.fromEntries(modules.map(name => [file(`audio/${name}`), { [name]: class extends EventEmitter {
        model?: string;
        language?: string;
        constructor(...args: unknown[]) { super(); constructed.push(name); argumentsByProvider.push(args); }
        setModel(model: string) { this.model = model; }
        setRecognitionLanguage(language: string) { this.language = language; }
        setSampleRate() {}
        setAudioChannelCount() {}
        getSampleRate() { return 48000; }
        start() { started.push(name); }
    } }]));
    const audio = mockRequire(file('lib/audio-pipeline'), {
        ...mocks,
        electron: {},
        [file('services/CredentialsManager')]: { CredentialsManager: { getInstance: () => credentials } },
        [file('lib/transcript-assembler')]: { resetBufferedTranscriptTurns: () => {} },
        [file('lib/transcript-translation')]: {},
    }) as typeof import('../../electron/lib/audio-pipeline');
    const captures = Object.fromEntries(['SystemAudioCapture', 'MicrophoneCapture'].map(name => [file(`audio/${name}`), mocks[file(`audio/${name}`)]]));
    return { audio, captures, constructed, argumentsByProvider, started };
}

for (const [id, name, , provider] of services) {
    t.test(`${name}: a missing key refuses the selected service, never constructing Google`, t => {
        for (const key of [undefined, '', '   ']) {
            const f = pipeline(id, key);
            for (const speaker of ['them', 'user'] as const) {
                t.throws(() => f.audio.createSTTProvider({} as AppState, speaker), {
                    message: `${name} is not configured: add its key in Connections.`,
                });
            }
            t.same(f.constructed, [], 'no provider is constructed');
        }
        t.end();
    });
    t.test(`${name}: a saved key constructs only its own provider with the existing model and speaker languages`, t => {
        const f = pipeline(id, 'invented-key');
        const theirs = f.audio.createSTTProvider({} as AppState, 'them');
        const yours = f.audio.createSTTProvider({} as AppState, 'user');
        t.same(f.constructed, [provider, provider]);
        const expected = provider === 'RestSTT'
            ? [id, 'invented-key', id === 'groq' ? 'invented-groq-model' : undefined, id === 'groq' ? undefined : id === 'azure' ? 'westeurope' : 'us-south']
            : ['invented-key'];
        t.ok(f.argumentsByProvider.every(args => JSON.stringify(args) === JSON.stringify(expected)), 'the original credential/model/region arguments reach only the chosen service');
        t.equal(Reflect.get(theirs, 'model'), 'invented-model');
        t.equal(Reflect.get(yours, 'model'), 'invented-model');
        t.equal(Reflect.get(theirs, 'language'), 'english-us');
        t.equal(Reflect.get(yours, 'language'), 'japanese');
        t.end();
    });
}

t.test('the local server: no address refuses it; an address constructs RestSTT with no key', t => {
    for (const host of [undefined, '', '   ']) {
        const f = pipeline('local', host);
        t.throws(() => f.audio.createSTTProvider({} as AppState, 'them'), {
            message: 'The local speech server is not configured: add its address in Connections.',
        });
        t.same(f.constructed, []);
    }
    const f = pipeline('local', ' http://127.0.0.1:8000 ');
    const yours = f.audio.createSTTProvider({} as AppState, 'user');
    t.same(f.constructed, ['RestSTT']);
    t.same(f.argumentsByProvider, [['local', '', undefined, 'http://127.0.0.1:8000']]);
    t.equal(Reflect.get(yours, 'language'), 'japanese');
    t.end();
});

t.test('Google, explicit or legacy default, requires the saved service-account file', t => {
    for (const selected of ['google', undefined]) {
        const missing = pipeline(selected);
        t.throws(() => missing.audio.createSTTProvider({} as AppState, 'them'), {
            message: 'Google Cloud is not configured: choose its service-account file in Connections.',
        });
        t.same(missing.constructed, []);
        const configured = pipeline(selected, '/synthetic/account.json');
        const stt = configured.audio.createSTTProvider({} as AppState, 'them');
        t.same(configured.constructed, ['GoogleSTT']);
        t.equal(Reflect.get(stt, 'language'), 'english-us');
    }
    t.end();
});

function meeting(t: Test, f: ReturnType<typeof pipeline>, settings: { transcribeMicrophone?: boolean; recordMeetingAudio?: boolean } = {}, meetingId: string | null = null) {
    const permissionAsks: string[] = [];
    const recordings: unknown[][] = [];
    const modules = [
        'helpers/WindowHelper', 'helpers/SettingsWindowHelper', 'helpers/ModelSelectorWindowHelper',
        'helpers/CropperWindowHelper', 'helpers/ScreenshotHelper', 'services/KeybindManager', 'helpers/ProcessingHelper',
        'IntelligenceManager', 'audio/SystemAudioCapture', 'audio/MicrophoneCapture', 'helpers/ThemeManager',
        'rag/RAGManager', 'rag/embeddingConfig', 'agent/MeetingAgent', 'llm/index',
        'lib/auto-updater', 'lib/transcript-assembler', 'lib/transcript-translation', 'lib/tray-menu', 'helpers/stealth',
        'knowledge/KnowledgeOrchestrator', 'knowledge/KnowledgeDatabaseManager', 'services/CredentialsManager',
        'lib/verboseLog', 'services/OllamaManager',
    ];
    const events = ['uncaughtException', 'unhandledRejection'] as const;
    const previous = events.map(event => process.listeners(event));
    const { AppState: State } = mockRequire(file('main'), {
        ...Object.fromEntries(modules.map(name => [file(name), {}])),
        electron: { app: { isPackaged: true } },
        ...f.captures,
        [file('lib/audio-pipeline')]: f.audio,
        [file('services/SettingsManager')]: { SettingsManager: { getInstance: () => ({ get: (key: keyof typeof settings) => settings[key] }) } },
        [file('db/DatabaseManager')]: { DatabaseManager: { getInstance: () => ({ getMeetingDetails: () => ({ startTimeMs: 1234 }) }) } },
        [file('lib/meeting-recording')]: {
            startRecording: (...args: unknown[]) => {
                recordings.push(args);
                return { them: { write: () => {}, markGap: () => {}, close: () => recordings.push(['closed', args[0]]) }, me: null };
            },
            stopRecording: (recording: { them: { close(): void } } | null) => recording?.them.close(),
            deleteRecording: () => {},
        },
        [file('lib/logging')]: { setupConsoleOverrides: () => {}, ensureMacMicrophoneAccess: async (context: string) => { permissionAsks.push(context); return true; } },
        [file('lib/lifecycle')]: { initializeApp: async () => {} },
        [file('agent/instance')]: { refreshGate: async () => {} },
    }) as typeof import('../../electron/main');
    t.teardown(() => events.forEach((event, i) => {
        for (const listener of process.listeners(event)) if (!previous[i].includes(listener)) process.removeListener(event, listener);
    }));
    const state = Object.create(State.prototype) as AppState;
    const broadcasts: Array<{ channel: string; payload: unknown }> = [];
    Reflect.set(state, 'broadcast', (channel: string, payload: unknown) => broadcasts.push({ channel, payload }));
    Reflect.set(state, 'intelligenceManager', { startMeeting: () => meetingId, setMeetingMetadata: () => {} });
    Reflect.set(state, 'getMeetingAgent', () => ({ open: async () => {} }));
    Reflect.set(state, 'getWindowHelper', () => ({ getOverlayWindow: () => undefined, getLauncherWindow: () => undefined }));
    for (const name of ['setMicrophoneMuted', 'resetBufferedTranscriptTurns', 'broadcastMeetingState']) Reflect.set(state, name, () => {});
    Reflect.set(state, 'setMicrophoneOn', (on: boolean) => Reflect.set(state, 'microphoneOn', on));
    Reflect.set(state, 'interpreting', { reset: () => {} });
    return { state, broadcasts, permissionAsks, recordings };
}

for (const [id, name] of [...services, ['google', 'Google Cloud']]) for (const devices of [false, true]) {
    t.test(`meeting start with unconfigured ${name}${devices ? ' and chosen devices' : ''} broadcasts the exact setup error once and starts nothing`, async t => {
        const f = pipeline(id);
        const { state, broadcasts } = meeting(t, f);
        await state.startMeeting(devices ? { audio: { inputDeviceId: 'synthetic-input', outputDeviceId: 'synthetic-output' } } : undefined);
        await new Promise(resolve => setTimeout(resolve, 20));
        const message = id === 'google'
            ? 'Google Cloud is not configured: choose its service-account file in Connections.'
            : `${name} is not configured: add its key in Connections.`;
        t.same(broadcasts, [{ channel: 'meeting-audio-error', payload: message }], 'one real error, no invented transcript');
        t.same(f.started, [], 'neither capture nor either speech stream starts');
        t.equal(state.getNativeAudioStatus().lastError, message, 'polling the existing status retains the exact error');
        t.equal(state.getNativeAudioStatus().connected, false);
        t.notOk(state.googleSTT);
        t.notOk(state.googleSTT_User);
    });
}

t.test('meeting start with a configured service starts both captures and only the selected speech streams', async t => {
    const f = pipeline('deepgram', 'invented-key');
    const { state, broadcasts } = meeting(t, f);
    await state.startMeeting();
    await new Promise(resolve => setTimeout(resolve, 20));
    t.same(f.started, ['SystemAudioCapture', 'DeepgramStreamingSTT', 'MicrophoneCapture', 'DeepgramStreamingSTT']);
    t.same(broadcasts, []);
    t.equal(state.getNativeAudioStatus().lastError, null);
    t.equal(state.getNativeAudioStatus().connected, true);
});

t.test('microphone transcription off: the meeting asks no microphone permission and starts only system audio', async t => {
    const f = pipeline('deepgram', 'invented-key');
    const { state, broadcasts, permissionAsks } = meeting(t, f, { transcribeMicrophone: false });
    await state.startMeeting();
    await new Promise(resolve => setTimeout(resolve, 20));
    t.same(permissionAsks, []);
    t.same(f.started, ['SystemAudioCapture', 'DeepgramStreamingSTT']);
    t.same(f.constructed, ['SystemAudioCapture', 'DeepgramStreamingSTT'], 'no microphone capture or own speech stream is created');
    t.notOk(state.microphoneCapture);
    t.notOk(state.googleSTT_User);
    t.same(broadcasts, []);
});

for (const record of [undefined, true]) {
    t.test(`meeting audio is ${record ? '' : 'not '}recorded when Settings says ${record ? 'so' : 'nothing'}`, async t => {
        const f = pipeline('deepgram', 'invented-key');
        const { state, recordings } = meeting(t, f, { recordMeetingAudio: record, transcribeMicrophone: false }, 'meeting-1');
        await state.startMeeting();
        await new Promise(resolve => setTimeout(resolve, 20));
        t.same(recordings, record ? [['meeting-1', 1234, false]] : [], 'from the meeting start, without the microphone it does not open');
    });
}

t.test('a meeting started over a recorded one closes that recording first', async t => {
    const f = pipeline('deepgram', 'invented-key');
    const { state, recordings } = meeting(t, f, { recordMeetingAudio: true, transcribeMicrophone: false }, 'meeting-1');
    await state.startMeeting();
    await state.startMeeting();
    await new Promise(resolve => setTimeout(resolve, 20));
    t.same(recordings, [['meeting-1', 1234, false], ['closed', 'meeting-1'], ['meeting-1', 1234, false]]);
});

t.test('system audio: the speech stream and the recording take the device rate the capture reports with its audio', t => {
    const f = pipeline('deepgram', 'invented-key');
    const capture = new EventEmitter() as EventEmitter & { getSampleRate(): number };
    let deviceRate = 24000; // a Bluetooth headset while its microphone is in use
    capture.getSampleRate = () => deviceRate;
    const calls: unknown[][] = [];
    const state = {
        systemAudioCapture: capture,
        googleSTT: { setSampleRate: (rate: number) => calls.push(['rate', rate]), write: () => calls.push(['write']) },
        meetingRecording: { them: { write: (_: Buffer, rate: number) => calls.push(['record', rate]) } },
    } as unknown as AppState;
    f.audio.wireSystemAudio(state);
    capture.emit('data', Buffer.alloc(4));
    capture.emit('data', Buffer.alloc(4));
    deviceRate = 48000; // the headset back to music
    capture.emit('data', Buffer.alloc(4));
    t.same(calls, [['rate', 24000], ['write'], ['record', 24000], ['write'], ['record', 24000], ['rate', 48000], ['write'], ['record', 48000]]);
    t.end();
});

t.test('microphone transcription off: a microphone kept from an earlier meeting is stopped, not started', async t => {
    const f = pipeline('deepgram', 'invented-key');
    const { state, permissionAsks } = meeting(t, f, { transcribeMicrophone: false });
    const stopped: string[] = [];
    Reflect.set(state, 'microphoneCapture', { start: () => f.started.push('old microphone'), stop: () => stopped.push('capture') });
    Reflect.set(state, 'googleSTT_User', { start: () => f.started.push('old stream'), stop: () => stopped.push('stream'), removeAllListeners: () => {} });
    await state.startMeeting({ audio: { inputDeviceId: 'synthetic-input', outputDeviceId: 'synthetic-output' } });
    await new Promise(resolve => setTimeout(resolve, 20));
    t.same(permissionAsks, []);
    t.same(f.started, ['SystemAudioCapture', 'DeepgramStreamingSTT']);
    t.ok(stopped.includes('capture') && stopped.includes('stream'));
    t.notOk(state.microphoneCapture);
    t.notOk(state.googleSTT_User);
});

t.test('the meeting overlay polls the retained setup error and shows its real message with the existing repair action', async t => {
    const f = pipeline('deepgram');
    const { state } = meeting(t, f);
    await state.startMeeting();
    await new Promise(resolve => setTimeout(resolve, 20));
    const values: unknown[] = [];
    const effects: Array<() => void | (() => void)> = [];
    let index = 0;
    let mounted = false;
    let polls = 0;
    Object.defineProperty(globalThis, 'window', { configurable: true, value: {
        electronAPI: { getNativeAudioStatus: async () => { polls++; return state.getNativeAudioStatus(); } },
        setInterval: () => 1, clearInterval: () => {},
    } });
    const { useMeetingAudio } = mockRequire(path.resolve('src/hooks/useMeetingAudio.ts'), {
        react: {
            useState: (initial: unknown) => {
                const slot = index++;
                if (!(slot in values)) values[slot] = typeof initial === 'function' ? initial() : initial;
                return [values[slot], (next: unknown) => { values[slot] = typeof next === 'function' ? next(values[slot]) : next; }];
            },
            useRef: (current: unknown) => {
                const slot = index++;
                return values[slot] ??= { current };
            },
            useMemo: (fn: () => unknown) => fn(),
            useEffect: (effect: () => void | (() => void)) => { if (!mounted) effects.push(effect); },
        },
        [path.resolve('src/hooks/useMainEvent.ts')]: { useMainEvent: () => {} },
    }) as typeof import('../../src/hooks/useMeetingAudio');
    useMeetingAudio(); mounted = true;
    const cleanups = effects.map(effect => effect());
    t.teardown(() => cleanups.forEach(cleanup => cleanup?.()));
    await new Promise(resolve => setImmediate(resolve));
    index = 0;
    const audio = useMeetingAudio();
    const status = audioStatus(audio.audioStatusInput);
    t.equal(polls, 1, 'the existing status IPC is read, not a fabricated UI error');
    t.equal(status.detail, state.lastAudioPipelineError);
    const html = renderToStaticMarkup(React.createElement(TranscriptPanel, {
        transcriptSegments: [], livePartial: null,
        transcriptDisplayMode: 'original', translationEnabled: false, showTranscript: true,
        handleTranslateTranscriptSegment: () => {}, status, onFixAudio: () => {},
    }));
    t.match(html, 'Deepgram is not configured: add its key in Connections.');
    t.match(html, '✕');
    t.match(html, 'Fix audio');
});
