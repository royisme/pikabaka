import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { InterpretingSettings as Settings, VoiceChoice, VoiceProviderId } from '../../../electron/services/interpretingSettings';
import { KeyBadge } from '../ui/KeyBadge';
import { useShortcuts } from '../../hooks/useShortcuts';
import { useInterpretingPlayback } from '../../hooks/useInterpretingPlayback';
import { isKnownVirtualName, listOutputDevices } from '../../lib/virtualOutput';
import { NO_VIRTUAL_DEVICE, PERSISTENT_NOTICE, noticeNeeded, outputNames, preselectOutput } from '../../lib/interpretingSettingsUi';
import { blockClass, inputClass, secondaryButton, selectClass } from './buttonStyles';
import { SettingsRow, SettingsSection, StatusWord, Switch } from './controls';
import InterpretingNoticeDialog from './InterpretingNoticeDialog';
import VoiceCloneDialog from './VoiceCloneDialog';

const providers: Array<{ id: VoiceProviderId; name: string }> = [{ id: 'fishaudio', name: 'Fish Audio' }, { id: 'elevenlabs', name: 'ElevenLabs' }];

/** Voice interpreting: the notice, the switch, the voice service, the voice and the virtual microphone. */
const InterpretingSettings = () => {
    useInterpretingPlayback(); // The test voice is played by the window that asked for it.
    const queryClient = useQueryClient();
    const { data: settings } = useQuery<Settings>({ queryKey: ['interpreting-settings'], queryFn: () => window.electronAPI.interpretingGetSettings() });
    const { data: credentials } = useQuery({ queryKey: ['speech-credentials'], queryFn: () => window.electronAPI.getStoredCredentials() });
    const { shortcuts } = useShortcuts();
    const interpretingTalk = shortcuts.interpretingTalk;
    const [names, setNames] = useState<string[]>([]);
    const [noticeOpen, setNoticeOpen] = useState(false);
    const [cloneOpen, setCloneOpen] = useState(false);
    const [voiceDraft, setVoiceDraft] = useState<string | undefined>();
    const [keyDraft, setKeyDraft] = useState('');
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

    const fail = (error: unknown) => setMessage({ ok: false, text: error instanceof Error ? error.message : 'Something went wrong.' });
    const save = useMutation({
        mutationFn: (patch: Partial<Settings>) => window.electronAPI.interpretingSetSettings(patch),
        onSuccess: () => { setMessage(null); void queryClient.invalidateQueries({ queryKey: ['interpreting-settings'] }); },
        onError: fail,
    });
    const saveKey = useMutation({
        mutationFn: () => window.electronAPI.setFishAudioApiKey(keyDraft.trim()),
        onSuccess: () => { setKeyDraft(''); setMessage({ ok: true, text: 'Fish Audio key saved.' }); void queryClient.invalidateQueries({ queryKey: ['speech-credentials'] }); },
        onError: fail,
    });
    const testVoice = useMutation({
        mutationFn: () => window.electronAPI.interpretingTestVoice(),
        onSuccess: () => setMessage({ ok: true, text: 'Test voice sent.' }),
        onError: fail,
    });

    // A failed delete keeps the record, so the user knows the provider still holds the voice.
    const deleteVoice = useMutation({
        mutationFn: (id: VoiceProviderId) => window.electronAPI.interpretingDeleteVoice(id),
        onSuccess: () => { setMessage({ ok: true, text: 'Your voice was deleted.' }); void queryClient.invalidateQueries({ queryKey: ['interpreting-settings'] }); },
        onError: fail,
    });

    const refreshDevices = () => { void listOutputDevices().then((devices) => setNames(outputNames(devices))).catch(fail); };
    useEffect(refreshDevices, []);

    // A known virtual driver is chosen for the user once, so the saved name is what playback looks up.
    const proposed = settings ? preselectOutput(settings.outputLabel, names) : '';
    const proposedSent = useRef(false);
    useEffect(() => {
        if (!settings || settings.outputLabel || !proposed || proposedSent.current) return;
        proposedSent.current = true;
        save.mutate({ outputLabel: proposed });
    }, [settings, proposed, save]);

    if (!settings) return null;
    const provider = settings.provider;
    const keySaved = provider === 'fishaudio' ? !!credentials?.hasFishAudioKey : !!credentials?.hasElevenLabsKey;
    const voiceId = voiceDraft ?? settings.voices[provider]?.voiceId ?? '';
    const providerName = providers.find((item) => item.id === provider)?.name ?? provider;
    const cloned = settings.voices[provider]?.cloned ? settings.voices[provider] : undefined;
    const keepClone = (choice: VoiceChoice) => { setCloneOpen(false); save.mutate({ voices: { ...settings.voices, [provider]: choice } }); };
    const turnOn = () => { setNoticeOpen(false); save.mutate({ enabled: true, noticeAcceptedAt: new Date().toISOString() }); };
    const onToggle = () => {
        if (settings.enabled) save.mutate({ enabled: false });
        else if (noticeNeeded(settings)) setNoticeOpen(true);
        else save.mutate({ enabled: true });
    };

    return (
        <div id="interpreting-settings" className="min-w-0 space-y-5">
            <SettingsSection title="Interpreting">
                <SettingsRow label="Interpreting" description={PERSISTENT_NOTICE}>
                    <Switch label="Interpreting" checked={settings.enabled} onChange={onToggle} />
                </SettingsRow>
                <SettingsRow
                    label="Voice service"
                    description={provider === 'fishaudio' ? undefined : keySaved ? 'Uses the ElevenLabs key from Connections.' : (
                        <button type="button" onClick={() => void window.electronAPI.openSettingsSection('providers')} className="text-primary hover:underline text-left">
                            No ElevenLabs key saved. Add one in Connections.
                        </button>
                    )}
                >
                    <select
                        aria-label="Voice service"
                        value={provider}
                        onChange={(event) => { setVoiceDraft(undefined); save.mutate({ provider: event.target.value as VoiceProviderId }); }}
                        className={selectClass}
                    >
                        {providers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                </SettingsRow>
                {provider === 'fishaudio' && (
                    <SettingsRow label="Fish Audio API key">
                        <div className="w-64">
                            <input type="password" autoComplete="off" value={keyDraft} onChange={(event) => setKeyDraft(event.target.value)} placeholder={keySaved ? 'Key saved. Paste a new key to replace it.' : 'Fish Audio API key'} aria-label="Fish Audio API key" className={inputClass} />
                        </div>
                        <button type="button" disabled={!keyDraft.trim() || saveKey.isPending} onClick={() => saveKey.mutate()} className={secondaryButton}>Save</button>
                    </SettingsRow>
                )}
                {cloned ? (
                    <SettingsRow
                        label="Voice"
                        description={`Your voice, cloned on ${cloned.consentAt ? new Date(cloned.consentAt).toLocaleDateString() : 'an unknown date'}. It stays at ${providerName} until you delete it here.`}
                    >
                        <button type="button" disabled={deleteVoice.isPending} onClick={() => deleteVoice.mutate(provider)} className={secondaryButton}>{deleteVoice.isError ? 'Retry delete' : 'Delete my voice'}</button>
                    </SettingsRow>
                ) : (
                    <SettingsRow label="Voice ID">
                        <div className="w-64">
                            <input id="interpreting-voice-id" aria-label="Voice ID" value={voiceId} onChange={(event) => setVoiceDraft(event.target.value)} placeholder="Paste a voice ID" className={inputClass} />
                        </div>
                        <button type="button" disabled={voiceDraft === undefined} onClick={() => { save.mutate({ voices: { ...settings.voices, [provider]: { voiceId: voiceId.trim(), cloned: false } } }); setVoiceDraft(undefined); }} className={secondaryButton}>Save</button>
                        <button type="button" onClick={() => setCloneOpen(true)} className={secondaryButton}>Clone my voice</button>
                    </SettingsRow>
                )}
            </SettingsSection>

            <SettingsSection title="Virtual microphone">
                <SettingsRow
                    label="Virtual microphone"
                    description={<>
                        In your meeting app, choose this device as the microphone. They will hear only the translation, not your own voice.
                        {!names.some(isKnownVirtualName) ? <> {NO_VIRTUAL_DEVICE}</> : null}
                    </>}
                >
                    <select id="interpreting-output" aria-label="Virtual microphone" value={settings.outputLabel || proposed} onChange={(event) => save.mutate({ outputLabel: event.target.value })} className={`${selectClass} w-64`}>
                        {!(settings.outputLabel || proposed) ? <option value="">Choose a device</option> : null}
                        {settings.outputLabel && !names.includes(settings.outputLabel) ? <option value={settings.outputLabel}>{settings.outputLabel}</option> : null}
                        {names.map((name) => <option key={name} value={name}>{name}</option>)}
                    </select>
                    <button type="button" onClick={refreshDevices} className={secondaryButton}>Refresh</button>
                </SettingsRow>
                <SettingsRow label="Test voice" description="The test really goes into the virtual microphone: in a meeting, they will hear it too.">
                    <button type="button" disabled={testVoice.isPending} onClick={() => testVoice.mutate()} className={secondaryButton}>Test voice</button>
                </SettingsRow>
                <SettingsRow label="Talk" description="Press once to start, again to send.">
                    {interpretingTalk.length > 0 ? <KeyBadge keys={interpretingTalk} /> : <span className="text-xs text-text-secondary">not set</span>}
                </SettingsRow>
                {message ? (
                    <div className={blockClass}>
                        <p role={message.ok ? 'status' : 'alert'} className="text-xs text-text-primary break-words [overflow-wrap:anywhere]">
                            {!message.ok && <><StatusWord status="Not working" /> </>}{message.text}
                        </p>
                    </div>
                ) : null}
            </SettingsSection>
            {cloneOpen ? <VoiceCloneDialog provider={provider} providerName={providerName} outputLabel={settings.outputLabel} onKeep={keepClone} onClose={() => setCloneOpen(false)} /> : null}
            {noticeOpen ? <InterpretingNoticeDialog onConfirm={turnOn} onCancel={() => setNoticeOpen(false)} /> : null}
        </div>
    );
};

export default InterpretingSettings;
