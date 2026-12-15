import t from 'tap';
import path from 'node:path';
import { mockRequire } from '../../node_modules/@tapjs/mock/dist/esm/mock-require.js';

function setupSttIpc() {
    let provider = 'gemini';
    const models: Record<string, string> = { gemini: 'gemini-transcribe-live-1' };
    let groqModel = 'whisper-large-v3-turbo';
    let azureRegion = 'eastus';
    const keys: Record<string, string | undefined> = { gemini: 'invented-gemini-key' };
    let reconfigureCount = 0;
    let failNext = false;
    let meetingActive = false;
    const stoppedStreams: string[] = [];
    const makeStream = (name: string) => ({
        stop: () => { stoppedStreams.push(name); },
        removeAllListeners: () => {},
    });
    const appState = {
        googleSTT: makeStream('googleSTT') as ReturnType<typeof makeStream> | null,
        googleSTT_User: makeStream('googleSTT_User') as ReturnType<typeof makeStream> | null,
        getIsMeetingActive: () => meetingActive,
    };

    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    const { registerSttHandlers } = mockRequire(path.resolve('electron/ipc/stt.ts'), {
        electron: {
            ipcMain: {
                removeHandler: () => {},
                handle: (name: string, fn: (...args: unknown[]) => Promise<unknown>) => handlers.set(name, fn),
            },
        },
        [path.resolve('electron/services/CredentialsManager.ts')]: {
            CredentialsManager: {
                getInstance: () => ({
                    getSttProvider: () => provider,
                    setSttProvider: (next: string) => { provider = next; },
                    getSttModel: (p: string) => (p === 'groq' ? groqModel : models[p] || ''),
                    setSttModel: (p: string, m: string) => {
                        if (p === 'groq') {
                            groqModel = m.trim() || 'whisper-large-v3-turbo';
                            return;
                        }
                        if (m.trim()) models[p] = m.trim();
                        else delete models[p];
                    },
                    getGroqSttModel: () => groqModel,
                    setGroqSttModel: (m: string) => { groqModel = m.trim() || 'whisper-large-v3-turbo'; },
                    getAzureRegion: () => azureRegion,
                    setAzureRegion: (r: string) => { azureRegion = r; },
                    getGroqSttApiKey: () => keys.groq,
                    setGroqSttApiKey: (k: string) => { keys.groq = k; },
                    getOpenAiSttApiKey: () => keys.openai,
                    setOpenAiSttApiKey: (k: string) => { keys.openai = k; },
                    getDeepgramApiKey: () => keys.deepgram,
                    setDeepgramApiKey: (k: string) => { keys.deepgram = k; },
                    getElevenLabsApiKey: () => keys.elevenlabs,
                    setElevenLabsApiKey: (k: string) => { keys.elevenlabs = k; },
                    getAzureApiKey: () => keys.azure,
                    setAzureApiKey: (k: string) => { keys.azure = k; },
                    getIbmWatsonApiKey: () => keys.ibmwatson,
                    setIbmWatsonApiKey: (k: string) => { keys.ibmwatson = k; },
                    getGeminiApiKey: () => keys.gemini,
                    setGeminiApiKey: (k: string) => { keys.gemini = k; },
                    getSonioxApiKey: () => keys.soniox,
                    setSonioxApiKey: (k: string) => { keys.soniox = k; },
                    getEmbeddingUse: () => ({}),
                }),
            },
        },
        [path.resolve('electron/services/SettingsManager.ts')]: {
            SettingsManager: { getInstance: () => ({ get: () => undefined, set: () => {} }) },
        },
        [path.resolve('electron/lib/audio-pipeline.ts')]: {
            reconfigureSttProvider: async () => {
                reconfigureCount += 1;
                if (failNext) {
                    failNext = false;
                    appState.googleSTT = null;
                    throw new Error('Invented reconfigure failed');
                }
                appState.googleSTT = makeStream('googleSTT');
            },
        },
        [path.resolve('electron/main.ts')]: {},
        [path.resolve('electron/audio/AudioDevices.ts')]: {},
        [path.resolve('electron/rag/embeddingConfig.ts')]: {},
    }) as { registerSttHandlers: (appState: unknown) => void };

    registerSttHandlers(appState);
    return {
        invoke: (channel: string, ...args: unknown[]) => handlers.get(channel)!(null, ...args),
        reconfigures: () => reconfigureCount,
        failNextReconfigure: () => { failNext = true; },
        setMeetingActive: (on: boolean) => { meetingActive = on; },
        stoppedStreams,
        appState,
    };
}

t.test('saving speech settings without changing provider or model does not reconfigure STT', async t => {
    const { invoke, reconfigures } = setupSttIpc();

    await invoke('set-stt-provider', 'gemini');
    await invoke('set-stt-model', 'gemini', 'gemini-transcribe-live-1');
    t.equal(reconfigures(), 0, 'no reconfigure when provider and model are unchanged');

    await invoke('set-stt-provider', 'gemini');
    await invoke('set-stt-model', 'gemini', 'invented-live-2');
    t.equal(reconfigures(), 1, 'reconfigures once when only model changes');

    await invoke('set-stt-model', 'deepgram', 'invented-nova');
    t.equal(reconfigures(), 1, 'changing a non-active provider model does not rebuild active streams');

    await invoke('set-stt-provider', 'deepgram');
    await invoke('set-stt-model', 'deepgram', 'invented-nova');
    t.equal(reconfigures(), 2, 'switching to deepgram with its saved model reconfigures once');

    await invoke('set-azure-region', 'westus');
    t.equal(reconfigures(), 2, 'changing azure region while deepgram is active does not reconfigure');

    await invoke('set-stt-provider', 'groq');
    t.equal(reconfigures(), 3);
    await invoke('set-stt-model', 'groq', '');
    await invoke('set-groq-stt-model', '');
    t.equal(reconfigures(), 3, 'default groq model normalization avoids spurious reconfigure');

    await invoke('set-groq-stt-model', 'invented-groq-model');
    t.equal(reconfigures(), 4, 'a real groq model change reconfigures');
    await invoke('set-groq-stt-model', 'invented-groq-model');
    t.equal(reconfigures(), 4, 'saving the same groq model again does not reconfigure');
    await invoke('set-groq-stt-model', '');
    t.equal(reconfigures(), 5, 'clearing back to the groq default reconfigures once');
});

t.test('a failed provider switch is retried on the next save, not reported as success with no streams', async t => {
    const { invoke, reconfigures, failNextReconfigure, appState } = setupSttIpc();

    failNextReconfigure();
    const first = await invoke('set-stt-provider', 'deepgram') as { success: boolean };
    t.equal(first.success, false, 'first switch reports the failure');
    t.equal(appState.googleSTT, null, 'failed rebuild leaves no stream');
    t.equal(reconfigures(), 1);

    const second = await invoke('set-stt-provider', 'deepgram') as { success: boolean };
    t.equal(second.success, true, 'second save succeeds');
    t.equal(reconfigures(), 2, 'second save retries the rebuild even though the provider did not change again');
    t.ok(appState.googleSTT, 'streams exist after the retry');
});

t.test('a failed model change is retried on the next save', async t => {
    const { invoke, reconfigures, failNextReconfigure, appState } = setupSttIpc();

    failNextReconfigure();
    await t.rejects(() => invoke('set-stt-model', 'gemini', 'invented-live-9'), 'first model save surfaces the failure');
    t.equal(appState.googleSTT, null, 'failed rebuild leaves no stream');

    await invoke('set-stt-model', 'gemini', 'invented-live-9');
    t.equal(reconfigures(), 2, 'saving the same model retries the rebuild while streams are missing');
    t.ok(appState.googleSTT, 'streams exist after the retry');
});

t.test('changing the active provider key rebuilds the streams; an inactive or unchanged key does not', async t => {
    const { invoke, reconfigures, failNextReconfigure, appState } = setupSttIpc();

    await invoke('set-groq-stt-api-key', 'invented-groq-key');
    t.equal(reconfigures(), 0, 'a changed key for an inactive provider does not rebuild');

    await invoke('set-gemini-api-key', 'invented-gemini-key');
    t.equal(reconfigures(), 0, 'saving the same active key does not rebuild');

    await invoke('set-gemini-api-key', 'invented-gemini-key-2');
    t.equal(reconfigures(), 1, 'a changed key for the active provider rebuilds');

    await invoke('set-gemini-api-key', 'invented-gemini-key-2');
    t.equal(reconfigures(), 1, 'saving the same key again does not rebuild');

    failNextReconfigure();
    const failed = await invoke('set-gemini-api-key', 'invented-gemini-key-3') as { success: boolean };
    t.equal(failed.success, false, 'a failed key rebuild reports failure');
    t.equal(appState.googleSTT, null, 'failed rebuild leaves no stream');

    const retried = await invoke('set-gemini-api-key', 'invented-gemini-key-3') as { success: boolean };
    t.equal(retried.success, true, 'saving again after adding the key retries');
    t.equal(reconfigures(), 3, 'the retry rebuilds even though the key value is unchanged');
    t.ok(appState.googleSTT, 'streams exist after the retry');
});

t.test('removing the active provider key succeeds without rebuilding and clears retained idle streams', async t => {
    const { invoke, reconfigures, setMeetingActive, stoppedStreams, appState } = setupSttIpc();

    const removed = await invoke('set-gemini-api-key', '') as { success: boolean };
    t.equal(removed.success, true, 'removing the active key succeeds');
    t.equal(reconfigures(), 0, 'removal does not call reconfigureSttProvider');
    t.equal(appState.googleSTT, null, 'retained them stream is cleared so the removed key cannot linger');
    t.equal(appState.googleSTT_User, null, 'retained user stream is cleared');
    t.same(stoppedStreams, ['googleSTT', 'googleSTT_User'], 'retained streams are stopped');

    await invoke('set-gemini-api-key', 'invented-gemini-key-again');
    t.equal(reconfigures(), 1, 'adding a key again rebuilds the streams');
    t.ok(appState.googleSTT, 'streams exist after adding a key again');

    setMeetingActive(true);
    const removedMidMeeting = await invoke('set-gemini-api-key', '') as { success: boolean };
    t.equal(removedMidMeeting.success, true, 'removing the key during a meeting still succeeds');
    t.equal(reconfigures(), 1, 'removal during a meeting does not rebuild');
    t.ok(appState.googleSTT, 'the running meeting stream is left alone');
});
