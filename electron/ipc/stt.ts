import { buildEmbeddingConfig } from "../rag/embeddingConfig"
import { fetchSttModels, STT_MODEL_PROVIDERS, type SttModelProvider } from "../utils/sttModels"
import { AppState } from "../main"
import { AudioDevices } from "../audio/AudioDevices"
import { DEFAULT_TRANSCRIPT_ASSEMBLER_PROFILE, isTranscriptAssemblerProfile } from "../lib/transcript-assembler"
import { SettingsManager } from "../services/SettingsManager"
import WebSocket from "ws"
import { safeHandle } from "./safeHandle"
import { reconfigureSttProvider } from "../lib/audio-pipeline"

export function registerSttHandlers(appState: AppState): void {
  // A changed key for the active service rebuilds its streams. A removed key must not rebuild (that would
  // throw "not configured" and fail the removal); between meetings the retained idle streams are dropped instead.
  const applySttKeyChange = async (
    cm: { getSttProvider: () => string },
    provider: string,
    before: string | undefined,
    after: string | undefined,
  ): Promise<void> => {
    if (cm.getSttProvider() !== provider) return;
    if (after) {
      if (before !== after || !appState.googleSTT) await reconfigureSttProvider(appState);
      return;
    }
    if (appState.getIsMeetingActive()) return;
    for (const stream of ['googleSTT', 'googleSTT_User'] as const) {
      const current = appState[stream];
      if (!current) continue;
      try { current.stop(); } catch { /* already stopped */ }
      try { current.removeAllListeners(); } catch { /* not an emitter */ }
      appState[stream] = null;
    }
  };

  // ==========================================
  // STT Provider Management Handlers
  // ==========================================

  // Mute the microphone (for example when the other party is heard through speakers).
  safeHandle("get-microphone-muted", () => appState.microphoneMuted);

  safeHandle("set-microphone-muted", (_, muted: boolean) => {
    appState.setMicrophoneMuted(muted === true);
    return { success: true };
  });

  // The saved choice to transcribe the microphone at all; a meeting reads it when it starts.
  safeHandle("get-microphone-transcription", () => SettingsManager.getInstance().get('transcribeMicrophone') ?? true);

  safeHandle("set-microphone-transcription", (_, on: boolean) => {
    SettingsManager.getInstance().set('transcribeMicrophone', on === true);
    // Between meetings it applies at once, so a speech-service change does not open the microphone.
    if (!appState.getIsMeetingActive()) appState.setMicrophoneOn(on === true);
    return { success: true };
  });

  // Whether the current meeting opened the microphone.
  safeHandle("get-microphone-on", () => appState.microphoneOn);

  safeHandle("set-stt-provider", async (_, provider: 'google' | 'groq' | 'openai' | 'deepgram' | 'elevenlabs' | 'azure' | 'ibmwatson' | 'soniox' | 'gemini' | 'local') => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const changed = cm.getSttProvider() !== provider;
      cm.setSttProvider(provider);

      // Reconfigure only when the active provider actually changed so saving other settings does not rebuild streams;
      // a missing stream means a previous switch failed, so saving again retries the rebuild.
      if (changed || !appState.googleSTT) {
        await reconfigureSttProvider(appState);
      }

      return { success: true };
    } catch (error: unknown) {
      console.error("Error setting STT provider:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  // The model of a speech service (empty means its default). Applies by rebuilding the recognition streams.
  safeHandle("set-stt-model", async (_, provider: string, model: string) => {
    if (!STT_MODEL_PROVIDERS.includes(provider as SttModelProvider) || typeof model !== 'string' || model.length > 200) {
      return { success: false, error: 'This speech service has no model to choose' };
    }
    const { CredentialsManager } = require('../services/CredentialsManager');
    const cm = CredentialsManager.getInstance();
    const before = cm.getSttModel(provider);
    cm.setSttModel(provider, model);
    const changed = before !== cm.getSttModel(provider);
    if ((changed || !appState.googleSTT) && cm.getSttProvider() === provider) {
      await reconfigureSttProvider(appState);
    }
    return { success: true };
  });

  // What a speech service offers. A key typed but not yet saved is used when given; otherwise the saved one.
  safeHandle("fetch-stt-models", async (_, provider: string, apiKey?: string) => {
    if (!STT_MODEL_PROVIDERS.includes(provider as SttModelProvider)) return { success: false, error: 'This speech service has no model list' };
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const saved: Record<string, string | undefined> = {
        groq: cm.getGroqSttApiKey(), openai: cm.getOpenAiSttApiKey(), deepgram: cm.getDeepgramApiKey(),
        elevenlabs: cm.getElevenLabsApiKey(), soniox: cm.getSonioxApiKey(), gemini: cm.getGeminiApiKey(),
      };
      const models = await fetchSttModels(provider as SttModelProvider, (typeof apiKey === 'string' && apiKey.trim()) || saved[provider] || '');
      return { success: true, models };
    } catch (error) {
      return { success: false, error: (error as Error).message };
    }
  });

  safeHandle("get-stt-provider", async () => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      return CredentialsManager.getInstance().getSttProvider();
    } catch (error: unknown) {
      return 'google';
    }
  });

  safeHandle("get-transcript-assembler-profile", async () => {
    const profile = SettingsManager.getInstance().get('transcriptAssemblerProfile');
    return isTranscriptAssemblerProfile(profile) ? profile : DEFAULT_TRANSCRIPT_ASSEMBLER_PROFILE;
  });

  safeHandle("set-transcript-assembler-profile", async (_, profile: unknown) => {
    if (!isTranscriptAssemblerProfile(profile)) {
      return { success: false, error: 'Invalid transcript assembler profile' };
    }

    SettingsManager.getInstance().set('transcriptAssemblerProfile', profile);
    appState.transcriptAssemblerProfile = profile;
    return { success: true };
  });

  safeHandle("set-groq-stt-api-key", async (_, apiKey: string) => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const before = cm.getGroqSttApiKey();
      cm.setGroqSttApiKey(apiKey);
      await applySttKeyChange(cm, 'groq', before, cm.getGroqSttApiKey());
      return { success: true };
    } catch (error: unknown) {
      console.error("Error saving Groq STT API key:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  safeHandle("set-openai-stt-api-key", async (_, apiKey: string) => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const before = cm.getOpenAiSttApiKey();
      cm.setOpenAiSttApiKey(apiKey);
      await applySttKeyChange(cm, 'openai', before, cm.getOpenAiSttApiKey());
      return { success: true };
    } catch (error: unknown) {
      console.error("Error saving OpenAI STT API key:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  safeHandle("set-deepgram-api-key", async (_, apiKey: string) => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const before = cm.getDeepgramApiKey();
      cm.setDeepgramApiKey(apiKey);
      await applySttKeyChange(cm, 'deepgram', before, cm.getDeepgramApiKey());
      return { success: true };
    } catch (error: unknown) {
      console.error("Error saving Deepgram API key:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  safeHandle("set-groq-stt-model", async (_, model: string) => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const before = cm.getGroqSttModel();
      cm.setGroqSttModel(model);
      const changed = before !== cm.getGroqSttModel();

      if ((changed || !appState.googleSTT) && cm.getSttProvider() === 'groq') {
        await reconfigureSttProvider(appState);
      }

      return { success: true };
    } catch (error: unknown) {
      console.error("Error setting Groq STT model:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  safeHandle("set-elevenlabs-api-key", async (_, apiKey: string) => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const before = cm.getElevenLabsApiKey();
      cm.setElevenLabsApiKey(apiKey);
      await applySttKeyChange(cm, 'elevenlabs', before, cm.getElevenLabsApiKey());
      return { success: true };
    } catch (error: unknown) {
      console.error("Error saving ElevenLabs API key:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  safeHandle("set-azure-api-key", async (_, apiKey: string) => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const before = cm.getAzureApiKey();
      cm.setAzureApiKey(apiKey);
      await applySttKeyChange(cm, 'azure', before, cm.getAzureApiKey());
      return { success: true };
    } catch (error: unknown) {
      console.error("Error saving Azure API key:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  safeHandle("set-local-stt-host", async (_, host: string) => {
    const { CredentialsManager } = require('../services/CredentialsManager');
    const cm = CredentialsManager.getInstance();
    const trimmed = typeof host === 'string' ? host.trim() : '';
    cm.setLocalSttHost(trimmed);
    // A new address reaches a meeting already running on the local server; removing it waits for the next start.
    if (trimmed && cm.getSttProvider() === 'local' && appState.getIsMeetingActive()) await reconfigureSttProvider(appState);
    return { success: true };
  });

  safeHandle("set-azure-region", async (_, region: string) => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const changed = (cm.getAzureRegion() || '') !== region;
      cm.setAzureRegion(region);

      if ((changed || !appState.googleSTT) && cm.getSttProvider() === 'azure') {
        await reconfigureSttProvider(appState);
      }

      return { success: true };
    } catch (error: unknown) {
      console.error("Error setting Azure region:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  safeHandle("set-ibmwatson-api-key", async (_, apiKey: string) => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const before = cm.getIbmWatsonApiKey();
      cm.setIbmWatsonApiKey(apiKey);
      await applySttKeyChange(cm, 'ibmwatson', before, cm.getIbmWatsonApiKey());
      return { success: true };
    } catch (error: unknown) {
      console.error("Error saving IBM Watson API key:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  safeHandle("set-gemini-api-key", async (_, apiKey: string) => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const before = cm.getGeminiApiKey();
      cm.setGeminiApiKey(apiKey);
      await applySttKeyChange(cm, 'gemini', before, cm.getGeminiApiKey());
      // The same key serves the AI connection; embeddings that use it must follow it.
      if (cm.getEmbeddingUse().connectionId === 'gemini') {
        await appState.getRAGManager()?.initializeEmbeddings(buildEmbeddingConfig(cm), { force: true });
      }
      return { success: true };
    } catch (error) {
      console.error("Error saving Gemini API key:", error);
      return { success: false, error: (error as Error).message };
    }
  });

  safeHandle("set-soniox-api-key", async (_, apiKey: string) => {
    try {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const before = cm.getSonioxApiKey();
      cm.setSonioxApiKey(apiKey);
      await applySttKeyChange(cm, 'soniox', before, cm.getSonioxApiKey());
      return { success: true };
    } catch (error: unknown) {
      console.error("Error saving Soniox API key:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  // Helper to sanitize error messages (remove API key references)
  const sanitizeErrorMessage = (msg: string): string => {
    // Remove patterns like ": sk-***...***" or ": sdasdada***...dwwC"
    return msg.replace(/:\s*[a-zA-Z0-9*]+\*+[a-zA-Z0-9*]+\.?$/g, '').trim();
  };

  safeHandle("test-stt-connection", async (_, provider: 'groq' | 'openai' | 'deepgram' | 'elevenlabs' | 'azure' | 'ibmwatson' | 'soniox' | 'gemini' | 'local', apiKey: string, region?: string) => {
    console.log(`[IPC] Received test - stt - connection request for provider: ${provider} `);

    // If no key provided, fall back to the stored key
    if (!apiKey || !apiKey.trim()) {
      const { CredentialsManager } = require('../services/CredentialsManager');
      const cm = CredentialsManager.getInstance();
      const storedKeyMap: Record<string, () => string | undefined> = {
        groq: () => cm.getGroqSttApiKey(),
        openai: () => cm.getOpenAiSttApiKey(),
        deepgram: () => cm.getDeepgramApiKey(),
        elevenlabs: () => cm.getElevenLabsApiKey(),
        azure: () => cm.getAzureApiKey(),
        local: () => cm.getLocalSttHost(),
        ibmwatson: () => cm.getIbmWatsonApiKey(),
        soniox: () => cm.getSonioxApiKey(),
        gemini: () => cm.getGeminiApiKey(),
      };
      apiKey = storedKeyMap[provider]?.() || '';
      if (!region && provider === 'azure') {
        region = cm.getAzureRegion() || 'eastus';
      }
      if (!apiKey) {
        return { success: false, error: 'No API key found. Please enter one first.' };
      }
    }

    try {
      if (provider === 'local') {
        // The server's address comes in the key slot. Its model list answers without loading a model.
        const axios = require('axios');
        await axios.get(`${apiKey.trim().replace(/\/+$/, '')}/v1/models`, { timeout: 5000 });
        return { success: true };
      }

      if (provider === 'deepgram') {
        // Test Deepgram via WebSocket connection
        return await new Promise<{ success: boolean; error?: string }>((resolve) => {
          const url = 'wss://api.deepgram.com/v1/listen?model=nova-3&encoding=linear16&sample_rate=16000&channels=1';
          const ws = new WebSocket(url, {
            headers: { Authorization: `Token ${apiKey} ` },
          });

          const timeout = setTimeout(() => {
            ws.close();
            resolve({ success: false, error: 'Connection timed out' });
          }, 15000);

          ws.on('open', () => {
            clearTimeout(timeout);
            try { ws.send(JSON.stringify({ type: 'CloseStream' })); } catch { }
            ws.close();
            resolve({ success: true });
          });

          ws.on('error', (err: Error) => {
            clearTimeout(timeout);
            resolve({ success: false, error: err.message || 'Connection failed' });
          });
        });
      }

      if (provider === 'soniox') {
        // Test Soniox via WebSocket connection
        return await new Promise<{ success: boolean; error?: string }>((resolve) => {
          const ws = new WebSocket('wss://stt-rt.soniox.com/transcribe-websocket');

          const timeout = setTimeout(() => {
            ws.close();
            resolve({ success: false, error: 'Connection timed out' });
          }, 15000);

          ws.on('open', () => {
            // Send a minimal config to validate the API key
            ws.send(JSON.stringify({
              api_key: apiKey,
              model: 'stt-rt-v4',
              audio_format: 'pcm_s16le',
              sample_rate: 16000,
              num_channels: 1,
            }));
          });

          ws.on('message', (msg: WebSocket.RawData) => {
            clearTimeout(timeout);
            try {
              const res = JSON.parse(msg.toString());
              if (res.error_code) {
                resolve({ success: false, error: `${res.error_code}: ${res.error_message}` });
              } else {
                resolve({ success: true });
              }
            } catch {
              const firstLine = msg.toString().split(/\r?\n/, 1)[0].trim().slice(0, 200);
              const safeLine = firstLine.split(apiKey).join('***');
              resolve({ success: false, error: `The service sent a reply that is not JSON: ${safeLine || '(empty reply)'}` });
            }
            ws.close();
          });

          ws.on('error', (err: Error) => {
            clearTimeout(timeout);
            resolve({ success: false, error: err.message || 'Connection failed' });
          });
        });
      }

      const axios = require('axios');
      const FormData = require('form-data');

      // Generate a tiny silent WAV (0.5s of silence at 16kHz mono 16-bit)
      const numSamples = 8000;
      const pcmData = Buffer.alloc(numSamples * 2);
      const wavHeader = Buffer.alloc(44);
      wavHeader.write('RIFF', 0);
      wavHeader.writeUInt32LE(36 + pcmData.length, 4);
      wavHeader.write('WAVE', 8);
      wavHeader.write('fmt ', 12);
      wavHeader.writeUInt32LE(16, 16);
      wavHeader.writeUInt16LE(1, 20);
      wavHeader.writeUInt16LE(1, 22);
      wavHeader.writeUInt32LE(16000, 24);
      wavHeader.writeUInt32LE(32000, 28);
      wavHeader.writeUInt16LE(2, 32);
      wavHeader.writeUInt16LE(16, 34);
      wavHeader.write('data', 36);
      wavHeader.writeUInt32LE(pcmData.length, 40);
      const testWav = Buffer.concat([wavHeader, pcmData]);

      if (provider === 'gemini') {
        // Checks key acceptance by listing one model, not speech recognition.
        await axios.get('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
          headers: { 'x-goog-api-key': apiKey },
          timeout: 10000,
        });
      } else if (provider === 'elevenlabs') {
        // Checks key acceptance at /v1/voices, not speech recognition.
        await axios.get('https://api.elevenlabs.io/v1/voices', {
          headers: { 'xi-api-key': apiKey },
          timeout: 10000,
        });
      } else if (provider === 'azure') {
        // Azure: raw binary with subscription key
        const azureRegion = region || 'eastus';
        await axios.post(
          `https://${azureRegion}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=en-US`,
          testWav,
          {
            headers: { 'Ocp-Apim-Subscription-Key': apiKey, 'Content-Type': 'audio/wav' },
            timeout: 15000,
          }
        );
      } else if (provider === 'ibmwatson') {
        // IBM Watson: raw binary with Basic auth
        const ibmRegion = region || 'us-south';
        await axios.post(
          `https://api.${ibmRegion}.speech-to-text.watson.cloud.ibm.com/v1/recognize`,
          testWav,
          {
            headers: {
              Authorization: `Basic ${Buffer.from(`apikey:${apiKey}`).toString('base64')}`,
              'Content-Type': 'audio/wav',
            },
            timeout: 15000,
          }
        );
      } else {
        // Groq / OpenAI: multipart FormData
        const endpoint = provider === 'groq'
          ? 'https://api.groq.com/openai/v1/audio/transcriptions'
          : 'https://api.openai.com/v1/audio/transcriptions';
        const model = provider === 'groq' ? 'whisper-large-v3-turbo' : 'whisper-1';

        const form = new FormData();
        form.append('file', testWav, { filename: 'test.wav', contentType: 'audio/wav' });
        form.append('model', model);

        await axios.post(endpoint, form, {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            ...form.getHeaders(),
          },
          timeout: 15000,
        });
      }

      return { success: true };
    } catch (error: unknown) {
      const axiosError = error as { message?: string; response?: { data?: unknown } };
      const respData = axiosError.response?.data as
        | { error?: { message?: string }; detail?: { message?: string }; message?: string }
        | undefined;
      const rawMsg = respData?.error?.message || respData?.detail?.message || respData?.message || axiosError.message || 'Connection failed';
      const msg = sanitizeErrorMessage(rawMsg);
      console.error("STT connection test failed:", msg);
      return { success: false, error: msg };
    }
  });

  // --- Model Selector Window IPC ---

  safeHandle("show-model-selector", (_, coords: { x: number; y: number }) => {
    appState.modelSelectorWindowHelper.showWindow(coords.x, coords.y);
  });

  safeHandle("hide-model-selector", () => {
    appState.modelSelectorWindowHelper.hideWindow();
  });

  safeHandle("toggle-model-selector", (_, coords: { x: number; y: number }) => {
    appState.modelSelectorWindowHelper.toggleWindow(coords.x, coords.y);
  });



  // Native Audio Service Handlers
  // Native Audio handlers removed as part of migration to driverless architecture
  safeHandle("native-audio-status", async () => {
    return appState.getNativeAudioStatus();
  });

  safeHandle("get-input-devices", async () => {
    return AudioDevices.getInputDevices();
  });

  safeHandle("get-output-devices", async () => {
    return AudioDevices.getOutputDevices();
  });

  safeHandle("start-audio-test", async (event, deviceId?: string) => {
    const result = await appState.startAudioTest(deviceId);
    if (result.fallbackUsed && deviceId) {
      return { success: true, warning: `Device '${deviceId}' not found, using default microphone.` };
    }
    return { success: true };
  });

  safeHandle("stop-audio-test", async () => {
    appState.stopAudioTest();
    return { success: true };
  });

  safeHandle("set-recognition-language", async (_, key: string, speaker?: 'them' | 'user', secondaryKey?: string) => {
    appState.setRecognitionLanguage(key, speaker === 'user' ? 'user' : 'them', secondaryKey);
    return { success: true };
  });
}
