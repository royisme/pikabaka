import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { blockClass, inputClass, primaryButton, secondaryButton, selectClass } from './buttonStyles';
import { SettingsSection, StatusWord } from './controls';

type Credentials = Awaited<ReturnType<typeof window.electronAPI.getStoredCredentials>>;
type Service = Credentials['sttProvider'];
export const speechServices: Array<{ id: Service; name: string; configured: (credentials: Credentials) => boolean }> = [
    { id: 'google', name: 'Google Cloud', configured: c => !!c.googleServiceAccountPath },
    { id: 'groq', name: 'Groq Whisper', configured: c => c.hasSttGroqKey },
    { id: 'openai', name: 'OpenAI', configured: c => c.hasSttOpenaiKey },
    { id: 'deepgram', name: 'Deepgram', configured: c => c.hasDeepgramKey },
    { id: 'elevenlabs', name: 'ElevenLabs Scribe', configured: c => c.hasElevenLabsKey },
    { id: 'azure', name: 'Azure Speech', configured: c => c.hasAzureKey },
    { id: 'ibmwatson', name: 'IBM Watson', configured: c => c.hasIbmWatsonKey },
    { id: 'soniox', name: 'Soniox', configured: c => !!c.hasSonioxKey },
    { id: 'gemini', name: 'Gemini Live', configured: c => !!c.hasGeminiKey },
    { id: 'local', name: 'Local (Cohere Transcribe)', configured: c => !!c.localSttHost },
];

const keyUrls: Partial<Record<Service, string>> = {
    groq: 'https://console.groq.com/keys', openai: 'https://platform.openai.com/api-keys',
    deepgram: 'https://console.deepgram.com', elevenlabs: 'https://elevenlabs.io/app/settings/api-keys',
    azure: 'https://portal.azure.com/#create/Microsoft.CognitiveServicesSpeech', ibmwatson: 'https://cloud.ibm.com/catalog/services/speech-to-text',
    gemini: 'https://aistudio.google.com/apikey',
};

function setSpeechKey(provider: Exclude<Service, 'google'>, key: string) {
    const api = window.electronAPI;
    const setters = {
        groq: api.setGroqSttApiKey, openai: api.setOpenAiSttApiKey, deepgram: api.setDeepgramApiKey,
        elevenlabs: api.setElevenLabsApiKey, azure: api.setAzureApiKey, ibmwatson: api.setIbmWatsonApiKey, soniox: api.setSonioxApiKey, gemini: api.setGeminiApiKey,
        local: api.setLocalSttHost,
    };
    return setters[provider](key);
}

const SpeechProvidersSettings = () => {
    const queryClient = useQueryClient();
    const credentials = useQuery({ queryKey: ['speech-credentials'], queryFn: () => window.electronAPI.getStoredCredentials() });
    const visible = speechServices.filter(service => credentials.data && service.configured(credentials.data));
    const [editor, setEditor] = useState<Service | 'add' | null>(null);
    const [service, setService] = useState<Service>('google');
    const [sttKey, setSttKey] = useState('');
    const [region, setRegion] = useState('eastus');
    const [confirmService, setConfirmService] = useState<Service>();
    const [results, setResults] = useState<Partial<Record<Service, { success: boolean; message: string }>>>({});
    const sttProvider = editor === 'add' ? service : editor ?? 'google';
    const selected = speechServices.find(s => s.id === sttProvider)!;
    const configured = !!credentials.data && selected.configured(credentials.data);
    // The local server has an address instead of a key; it uses the key field and the key setters.
    const isLocal = sttProvider === 'local';
    const checkKey = async () => {
        if (sttProvider === 'google') return;
        if (!sttKey.trim() && !configured) throw new Error(isLocal ? 'Please enter the server address first' : 'Please enter an API key first');
        const result = await window.electronAPI.testSttConnection(sttProvider, sttKey.trim(), sttProvider === 'azure' ? region : undefined);
        if (!result.success) throw new Error(result.error || 'Connection failed');
    };
    const save = useMutation({ mutationFn: async () => {
        if (sttProvider === 'google') return;
        if (sttKey.trim()) {
            await checkKey();
            const result = await setSpeechKey(sttProvider, sttKey.trim());
            if (!result.success) throw new Error(result.error || 'Could not save key');
        }
        if (sttProvider === 'azure') {
            const result = await window.electronAPI.setAzureRegion(region.trim());
            if (!result.success) throw new Error(result.error || 'Could not save region');
        }
    }, onSuccess: () => { setEditor(null); void queryClient.invalidateQueries({ queryKey: ['speech-credentials'] }); } });
    const test = useMutation({ mutationFn: checkKey, onSuccess: () => setResults(previous => ({ ...previous, [sttProvider]: { success: true, message: isLocal ? 'The server answers' : 'The key is accepted' } })),
        onError: (error: Error) => setResults(previous => ({ ...previous, [sttProvider]: { success: false, message: error.message } })) });
    const remove = useMutation({ mutationFn: async (service: Exclude<Service, 'google'>) => {
        const result = await setSpeechKey(service, '');
        if (!result.success) throw new Error(result.error || 'Could not remove key');
    }, onSuccess: (_, service) => {
        setConfirmService(undefined);
        if (editor === service) setEditor(null);
        setResults(previous => { const next = { ...previous }; delete next[service]; return next; });
        void queryClient.invalidateQueries({ queryKey: ['speech-credentials'] });
    } });
    const chooseFile = useMutation({ mutationFn: async () => {
        const result = await window.electronAPI.selectServiceAccount();
        if (result.cancelled) return;
        if (!result.success) throw new Error(result.error || 'Could not select service account');
        return result.path;
    }, onSuccess: path => {
        if (path) { setEditor(null); void queryClient.invalidateQueries({ queryKey: ['speech-credentials'] }); }
    } });
    const busy = save.isPending || test.isPending || remove.isPending || chooseFile.isPending;
    const testResult = results[sttProvider];
    const open = (next: Service | 'add') => {
        save.reset();
        test.reset();
        remove.reset();
        chooseFile.reset();
        setConfirmService(undefined);
        setEditor(next);
        setService('google');
        setSttKey(next === 'local' ? credentials.data?.localSttHost || '' : '');
        setRegion(credentials.data?.azureRegion || 'eastus');
    };
    return <div className="space-y-5 min-w-0">
    <SettingsSection title="Speech-to-text providers">
        {credentials.isLoading ? <p className={`${blockClass} text-xs text-text-secondary`}>Loading speech providers…</p>
            : credentials.isError ? <p role="alert" className={`${blockClass} text-xs text-text-primary`}><StatusWord status="Not working" /> {(credentials.error as Error).message}</p>
            : !visible.length ? <p className={`${blockClass} text-xs text-text-secondary`}>No speech providers yet. Add one to set up its key or account.</p>
            : visible.map(service => <div key={service.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5 min-w-0">
                <button type="button" aria-label={`Edit ${service.name}`} disabled={busy} onClick={() => open(service.id)} className="min-w-0 flex-1 basis-full min-[560px]:basis-0 text-left space-y-0.5">
                    <span className="block text-[13px] font-medium text-text-primary break-words [overflow-wrap:anywhere]">{service.name}</span>
                    <span className="flex items-center gap-1.5 text-[11px] text-text-secondary">
                        <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full bg-state-success" />
                        {service.id === 'google' ? 'File chosen' : service.id === 'local' ? 'Address saved' : 'Key saved'}
                    </span>
                    {results[service.id] && <span className="block text-xs text-text-primary break-words [overflow-wrap:anywhere]"><StatusWord status={results[service.id]!.success ? 'Ready' : 'Not working'} /> {results[service.id]!.success ? '' : 'Test failed: '}{results[service.id]!.message}</span>}
                </button>
                {service.id === 'google' ? <p className="text-[11px] text-text-secondary">Account removal is not available.</p>
                    : service.id === 'gemini' ? <p className="text-[11px] text-text-secondary">This key is shared with AI providers; remove it there.</p>
                    : confirmService === service.id ? <div className="flex flex-wrap items-center gap-2 text-xs text-text-primary min-w-0">
                        <span className="break-words [overflow-wrap:anywhere]">Remove {service.name}?</span>
                        <button type="button" disabled={busy} onClick={() => { if (service.id !== 'google') remove.mutate(service.id); }} className={secondaryButton}>{remove.isPending ? 'Removing…' : 'Remove'}</button>
                        <button type="button" disabled={busy} onClick={() => setConfirmService(undefined)} className={secondaryButton}>Keep</button>
                    </div> : <button type="button" aria-label={`Remove ${service.name}`} disabled={busy} onClick={() => { remove.reset(); setConfirmService(service.id); }} className={secondaryButton}>Remove</button>}
            </div>)}
        {remove.isError && <p role="alert" className={`${blockClass} text-xs text-text-primary break-words [overflow-wrap:anywhere]`}><StatusWord status="Not working" /> {(remove.error as Error).message}</p>}
        <div className={blockClass}>
            <button type="button" disabled={busy} onClick={() => open('add')} className={primaryButton}>Add provider</button>
        </div>
    </SettingsSection>
    {editor && <SettingsSection title={editor === 'add' ? 'Add speech provider' : `Edit ${selected.name}`}>
        <div className={`${blockClass} min-w-0`}>
        <fieldset disabled={busy} className="space-y-3 min-w-0">
        <label className="block text-xs text-text-secondary space-y-1">Service{editor === 'add'
            ? <select aria-label="Service" value={service} onChange={e => { setService(e.target.value as Service); setSttKey(''); save.reset(); test.reset(); chooseFile.reset(); }} className={`${selectClass} w-full`}>
                {speechServices.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            : <input readOnly value={selected.name} className={inputClass} />}
        </label>
        {sttProvider === 'google' ? <div className="space-y-2">
            <p className="text-xs text-text-secondary">Service account file</p>
            <p className="text-xs text-text-primary break-words [overflow-wrap:anywhere]">{credentials.data?.googleServiceAccountPath?.split(/[\\/]/).pop() || 'No file selected'}</p>
            <button type="button" disabled={busy} onClick={() => chooseFile.mutate()} className={secondaryButton}>{chooseFile.isPending ? 'Choosing file…' : 'Choose file'}</button>
            <p className="text-[11px] text-text-secondary">Choosing a file saves it immediately. Account Test and removal are not available.</p>
        </div> : <div className="space-y-3">
            <p className="flex items-center gap-1.5 text-xs text-text-secondary">
                <span aria-hidden="true" className={`inline-block w-2 h-2 rounded-full ${configured ? 'bg-state-success' : 'border border-text-tertiary'}`} />
                {isLocal ? (configured ? 'Address saved' : 'No address') : configured ? 'Key saved' : 'No key'}
            </p>
            {isLocal
                ? <label className="block text-xs text-text-secondary space-y-1">Server address<input aria-label="Server address" type="url" autoComplete="off" placeholder="http://127.0.0.1:8000" value={sttKey} onChange={e => setSttKey(e.target.value)} className={inputClass} /></label>
                : <label className="block text-xs text-text-secondary space-y-1">API key<input aria-label="API key" type="password" autoComplete="off" value={sttKey} onChange={e => setSttKey(e.target.value)} className={inputClass} /></label>}
            {isLocal && <p className="text-[11px] text-text-secondary">An mlx-audio server on an Apple Silicon Mac, serving Cohere Transcribe 2. Its first answer takes longer while the model loads.</p>}
            {sttProvider === 'openai' && <p className="text-[11px] text-text-secondary">This key is separate from the OpenAI connection key.</p>}
            {sttProvider === 'ibmwatson' && <p className="text-[11px] text-text-secondary">Region: {credentials.data?.ibmWatsonRegion || 'us-south'}. Region editing is not available.</p>}
            {sttProvider === 'azure' && <label className="block text-xs text-text-secondary space-y-1">Region<input aria-label="Region" value={region} onChange={e => setRegion(e.target.value)} className={inputClass} /></label>}
        </div>}
        </fieldset>
        </div>
        <div className={blockClass}>
        <div className="flex flex-wrap gap-2">
            {sttProvider !== 'google' && <button type="button" disabled={busy} onClick={() => test.mutate()} className={secondaryButton}>{test.isPending ? 'Testing…' : 'Test'}</button>}
            {sttProvider !== 'google' && <button type="button" disabled={busy || (!sttKey.trim() && !(sttProvider === 'azure' && configured)) || (sttProvider === 'azure' && !region.trim())} onClick={() => save.mutate()} className={primaryButton}>{save.isPending ? 'Saving…' : 'Save'}</button>}
            <button type="button" disabled={busy} onClick={() => setEditor(null)} className={secondaryButton}>Cancel</button>
            {keyUrls[sttProvider] && <button type="button" disabled={busy} onClick={() => void window.electronAPI.openExternal(keyUrls[sttProvider]!)} className={secondaryButton}>Get API key</button>}
        </div>
        {sttProvider !== 'google' && <p className="text-[11px] text-text-secondary">{isLocal ? 'Checks that the server answers, not the model.' : 'Checks the key, not the selected model or languages.'}</p>}
        <div aria-live="polite" className="text-xs text-text-primary break-words [overflow-wrap:anywhere]">
            {testResult && <p><StatusWord status={testResult.success ? 'Ready' : 'Not working'} /> {testResult.success ? '' : 'Test failed: '}{testResult.message}</p>}
        </div>
        {chooseFile.isError && <p role="alert" className="text-xs text-text-primary break-words [overflow-wrap:anywhere]"><StatusWord status="Not working" /> {(chooseFile.error as Error).message}</p>}
        {save.isError && <p role="alert" className="text-xs text-text-primary break-words [overflow-wrap:anywhere]"><StatusWord status="Not working" /> {(save.error as Error).message}</p>}
        </div>
    </SettingsSection>}
    </div>;
};
export default SpeechProvidersSettings;
