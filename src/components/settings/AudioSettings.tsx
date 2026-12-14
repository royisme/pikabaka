import React, { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { LanguageOption } from '../../../electron/config/languages';
import { Speaker } from 'lucide-react';
import { useWindowEvent } from '../../hooks/useWindowEvent';
import { useLocalStorageValue } from '../../hooks/useLocalStorageValue';
import { isMac } from '../../utils/platformUtils';
import SttModelPicker, { STT_MODEL_DEFAULTS } from './SttModelPicker';
import { speechServices } from './SpeechProvidersSettings';
import TranslationSettings from './TranslationSettings';
import CorrectionSettings from './CorrectionSettings';
import InterpretingSettings from './InterpretingSettings';
import { blockClass, primaryButton, secondaryButton, selectClass } from './buttonStyles';
import { SettingsRow, SettingsSection, StatusWord, Switch } from './controls';

// Providers that don't support multi-language / auto-detect in a single request.
const STT_PROVIDERS_WITHOUT_AUTO = new Set(['azure', 'ibmwatson']);

// What each speech service is, shown under the choice; the names come from speechServices.
const SPEECH_SERVICE_NOTES: Record<string, { desc: string; recommended?: boolean }> = {
    google: { desc: 'gRPC streaming via Service Account', recommended: true },
    groq: { desc: 'Ultra-fast REST transcription', recommended: true },
    openai: { desc: 'Streaming transcription with REST fallback' },
    deepgram: { desc: 'Streaming transcription with a configurable model', recommended: true },
    elevenlabs: { desc: 'Scribe Realtime API with a configurable model' },
    azure: { desc: 'Microsoft Cognitive Services STT' },
    ibmwatson: { desc: 'IBM Watson cloud STT service' },
    soniox: { desc: '60+ languages, multilingual, domain context', recommended: true },
    gemini: { desc: 'Streaming transcription with your Gemini API key', recommended: true },
    local: { desc: 'Cohere Transcribe on your own server; each pause sends a finished line, no live words' },
};

// One native select for a device, language or region. A value that is not among the options (nothing held yet,
// or a stored value the list lacks) shows as itself, never as the first option.
const optionSelect = (label: string, value: string, options: Array<{ value: string; label: string }>, onChange: (value: string) => void, placeholder: string) => (
    <select aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} className={`${selectClass} w-64`}>
        {!options.some((option) => option.value === value) && <option value={value} disabled>{value || placeholder}</option>}
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
);

const deviceOptions = (devices: MediaDeviceInfo[]) => devices.map((device) => ({ value: device.deviceId, label: device.label || `Device ${device.deviceId.slice(0, 5)}...` }));

/**
 * The Audio and Translation panes: their state, effects and handlers run in the Settings window's own
 * render (the shell calls the hook unconditionally, in the same order every time); below only draws them.
 */

export function useAudioSettings({ isOpen, isActive }: { isOpen: boolean; isActive: boolean }) {
    // Recognition Language
    const [recognitionLanguage, setRecognitionLanguage] = useState('');
    const [secondaryRecognitionLanguage, setSecondaryRecognitionLanguage] = useState('');
    const [userRecognitionLanguage, setUserRecognitionLanguage] = useState('');
    const [selectedSttGroup, setSelectedSttGroup] = useState('');
    const [availableLanguages, setAvailableLanguages] = useState<Record<string, LanguageOption & { alternates?: string[] }>>({});

    useEffect(() => {
        const loadLanguages = async () => {
            if (window.electronAPI?.getRecognitionLanguages) {
                const langs = await window.electronAPI.getRecognitionLanguages();
                setAvailableLanguages(langs);

                // Load stored preference or auto-detect
                const storedStt = await window.electronAPI.getSttLanguage();
                let currentLangKey = storedStt;

                if (!currentLangKey) {
                    const systemLocale = navigator.language;
                    // Try to find exact match or primary match
                    const match = Object.entries(langs).find(([_, config]) =>
                        config.bcp47 === systemLocale ||
                        config.iso639 === systemLocale ||
                        (config.alternates && config.alternates.includes(systemLocale))
                    );

                    currentLangKey = match ? match[0] : 'english-us';

                    // Save the auto-detected default
                    if (window.electronAPI?.setRecognitionLanguage) {
                        window.electronAPI.setRecognitionLanguage(currentLangKey);
                    }
                }

                setRecognitionLanguage(currentLangKey);

                // Initialize Group based on current language
                if (langs[currentLangKey]) {
                    setSelectedSttGroup(langs[currentLangKey].group);
                } else {
                    setSelectedSttGroup(currentLangKey === 'auto' ? 'Auto' : 'English');
                }

                if (window.electronAPI?.getSttLanguage) {
                    const storedUserStt = await window.electronAPI.getSttLanguage('user');
                    setUserRecognitionLanguage(storedUserStt || currentLangKey || 'english-us');
                }
                if (window.electronAPI?.getSttSecondaryLanguage) {
                    const storedSecondary = await window.electronAPI.getSttSecondaryLanguage();
                    setSecondaryRecognitionLanguage(storedSecondary || '');
                }
            }
        };
        loadLanguages();
    }, []);

    const handleLanguageChange = async (key: string) => {
        setRecognitionLanguage(key);
        if (key === 'auto') {
            setSelectedSttGroup('Auto');
        } else if (availableLanguages[key]) {
            setSelectedSttGroup(availableLanguages[key].group);
        }
        const primaryIso = availableLanguages[key]?.iso639;
        if (key === 'auto' || (primaryIso && availableLanguages[secondaryRecognitionLanguage]?.iso639 === primaryIso)) {
            setSecondaryRecognitionLanguage('');
        }
        // Nothing is sent here: the choice is applied when Save is pressed.
    };

    const handleUserLanguageChange = async (key: string) => {
        setUserRecognitionLanguage(key);
    };

    const handleGroupChange = (group: string) => {
        setSelectedSttGroup(group);
        if (group === 'Auto') {
            handleLanguageChange('auto');
            return;
        }
        // Find default variant for this group (first one)
        const firstVariant = Object.entries(availableLanguages).find(([_, lang]) => lang.group === group);
        if (firstVariant) {
            handleLanguageChange(firstVariant[0]);
        }
    };

    // Base list of unique language groups. The "Auto" group is injected at
    // render time below (only when the current STT provider supports it).
    const baseLanguageGroups = Array.from(new Set(Object.values(availableLanguages).map(l => l.group)))
        .sort((a, b) => {
            if (a === 'English') return -1;
            if (b === 'English') return 1;
            return a.localeCompare(b);
        });

    const translationLanguageOptions = useMemo(() => {
        return Object.entries(availableLanguages)
            .map(([k, v]) => ({ value: k, label: v.label || k }))
            .sort((a, b) => a.label.localeCompare(b.label));
    }, [availableLanguages]);

    const secondaryLanguageOptions = useMemo(() => {
        const primaryIso = availableLanguages[recognitionLanguage]?.iso639;
        const seenIso = new Set<string>(primaryIso ? [primaryIso] : []);
        const opts: Array<{ value: string; label: string }> = [{ value: '', label: 'None (single language)' }];
        for (const group of baseLanguageGroups) {
            const match = Object.entries(availableLanguages).find(([, lang]) => lang.group === group);
            if (!match) continue;
            const [key, lang] = match;
            if (seenIso.has(lang.iso639)) continue;
            seenIso.add(lang.iso639);
            opts.push({ value: key, label: group });
        }
        return opts;
    }, [availableLanguages, baseLanguageGroups, recognitionLanguage]);

    // Helper to get variants for current group
    const currentGroupVariants = Object.entries(availableLanguages)

        .filter(([_, lang]) => lang.group === selectedSttGroup)
        .map(([key, lang]) => ({
            deviceId: key,
            label: lang.label,
            kind: 'audioinput' as MediaDeviceKind,
            groupId: '',
            toJSON: () => ({})
        }));
    // Audio Settings
    const { data: devices } = useQuery({ queryKey: ['settings', 'devices'], queryFn: async () => {
            const [inputs, outputs] = await Promise.all([
                window.electronAPI?.getInputDevices() || Promise.resolve([]),
                window.electronAPI?.getOutputDevices() || Promise.resolve([])
            ]);
            const formatDevices = (devs: Array<{ id: string; name: string }>) =>
                devs.map(d => ({
                    deviceId: d.id,
                    label: d.name,
                    kind: 'audioinput' as MediaDeviceKind,
                    groupId: '',
                    toJSON: () => d,
                }));
            return {
                inputs: formatDevices(inputs),
                outputs: formatDevices(outputs),
            };
        }, enabled: isOpen && !!window.electronAPI?.getInputDevices });
    const inputDevices = devices?.inputs ?? [];
    const outputDevices = devices?.outputs ?? [];
    const [preferredInputId, setPreferredInputId] = useLocalStorageValue('preferredInputDeviceId');
    const [preferredOutputId, setPreferredOutputId] = useLocalStorageValue('preferredOutputDeviceId');
    const selectedInput = (preferredInputId && inputDevices.some((d) => d.deviceId === preferredInputId))
        ? preferredInputId
        : (inputDevices[0]?.deviceId ?? '');
    const selectedOutput = (preferredOutputId && outputDevices.some((d) => d.deviceId === preferredOutputId))
        ? preferredOutputId
        : (outputDevices[0]?.deviceId ?? '');
    const [micLevel, setMicLevel] = useState(0);
    const [inputDeviceNotFound, setInputDeviceNotFound] = useState(false);
    const [storedSck, setStoredSck] = useLocalStorageValue('useExperimentalSckBackend');
    const useExperimentalSck = storedSck === 'true';
    // Whether meetings transcribe the microphone at all; saved in the main process and read when a meeting starts.
    const { data: transcribeMicrophone = true, refetch: refetchTranscribeMicrophone } = useQuery<boolean>({ queryKey: ['microphone-transcription'], queryFn: () => window.electronAPI.getMicrophoneTranscription() });
    const setTranscribeMicrophone = (on: boolean) => { void window.electronAPI.setMicrophoneTranscription(on).then(() => refetchTranscribeMicrophone()); };
    const { data: recordMeetingAudio = false, refetch: refetchRecordMeetingAudio } = useQuery<boolean>({ queryKey: ['record-meeting-audio'], queryFn: () => window.electronAPI.getRecordMeetingAudio() });
    const setRecordMeetingAudio = (on: boolean) => { void window.electronAPI.setRecordMeetingAudio(on).then(() => refetchRecordMeetingAudio()); };

    // STT Provider settings
    const [sttProvider, setSttProvider] = useState<'google' | 'groq' | 'openai' | 'deepgram' | 'elevenlabs' | 'azure' | 'ibmwatson' | 'soniox' | 'gemini' | 'local'>('google');
    const { data: speechCredentials, error: speechCredentialsError } = useQuery({ queryKey: ['speech-credentials'], queryFn: () => window.electronAPI.getStoredCredentials(), enabled: isOpen && !!window.electronAPI?.getStoredCredentials });
    const configuredSpeechServices = speechServices.filter(service => speechCredentials && service.configured(speechCredentials));
    const speechServiceConfigured = configuredSpeechServices.some(service => service.id === sttProvider);
    const selectedSpeechService = speechServices.find(service => service.id === sttProvider);
    const [isSttDropdownOpen, setIsSttDropdownOpen] = useState(false);
    const sttDropdownRef = React.useRef<HTMLDivElement>(null);

    // Close STT dropdown when clicking outside
    useWindowEvent(
        'mousedown',
        (event) => {
            if (isSttDropdownOpen && sttDropdownRef.current && !sttDropdownRef.current.contains(event.target as Node)) {
                setIsSttDropdownOpen(false);
            }
        },
        'document'
    );

    // Load STT settings on mount
    useEffect(() => {
        const loadSttSettings = async () => {
            try {
                const creds = await window.electronAPI?.getStoredCredentials?.();
                if (creds) {
                    setSttProvider(creds.sttProvider || 'google');
                    setSttModelDraft({ ...(creds.sttModels || {}), groq: creds.groqSttModel || '' });
                }
            } catch (e) {
                console.error('Failed to load STT settings:', e);
            }
        };
        if (isOpen) loadSttSettings();
    }, [isOpen]);

    // The speech settings are a draft until Save: provider, model and both languages are applied together
    // and read back, so the screen shows what the app really holds.
    const [sttModelDraft, setSttModelDraft] = useState<Record<string, string>>({});
    const [speechSaving, setSpeechSaving] = useState(false);
    const [speechResult, setSpeechResult] = useState<{ ok: boolean; text: string } | null>(null);

    const handleSaveSpeechSettings = async () => {
        const api = window.electronAPI;
        setSpeechSaving(true);
        setSpeechResult(null);
        try {
            // Switch first: saving a model rebuilds the pipeline, and the old service may have no key.
            const providerResult = await api.setSttProvider?.(sttProvider);
            if (providerResult && !providerResult.success) throw new Error(providerResult.error || 'The service was not saved');
            const wantModel = (sttModelDraft[sttProvider] ?? '').trim();
            if (sttProvider in STT_MODEL_DEFAULTS) {
                const modelResult = await api.setSttModel(sttProvider, wantModel);
                if (!modelResult.success) throw new Error(modelResult.error || 'The model was not saved');
            }
            const wantSecondary = recognitionLanguage === 'auto' ? '' : secondaryRecognitionLanguage;
            await api.setRecognitionLanguage(recognitionLanguage, 'them', wantSecondary);
            await api.setRecognitionLanguage(userRecognitionLanguage || recognitionLanguage, 'user');

            // Read back what the app holds now.
            const [creds, theirs, secondary, yours, running] = await Promise.all([
                api.getStoredCredentials(),
                api.getSttLanguage('them'),
                api.getSttSecondaryLanguage ? api.getSttSecondaryLanguage() : Promise.resolve(''),
                api.getSttLanguage('user'),
                api.getMeetingActive().catch(() => false),
            ]);
            const heldModel = sttProvider === 'groq' ? creds.groqSttModel : creds.sttModels?.[sttProvider];
            const matches =
                creds.sttProvider === sttProvider &&
                theirs === recognitionLanguage &&
                (secondary || '') === wantSecondary &&
                yours === (userRecognitionLanguage || recognitionLanguage) &&
                (!(sttProvider in STT_MODEL_DEFAULTS) || (heldModel || '') === (sttProvider === 'groq' && !wantModel ? 'whisper-large-v3-turbo' : wantModel));
            const label = (key: string) => availableLanguages[key]?.label ?? key;
            const theirDisplay = secondary ? `${label(theirs)} + ${availableLanguages[secondary]?.group ?? label(secondary)}` : label(theirs);
            setSpeechResult(
                matches
                    ? {
                          ok: true,
                          text: `Saved: ${sttProvider}${sttProvider in STT_MODEL_DEFAULTS ? ` · ${heldModel || 'default model'}` : ''} · their audio ${theirDisplay} · you ${label(yours)}. ${running ? 'The running meeting restarted its recognition with these.' : 'They apply from your next meeting.'}`,
                      }
                    : { ok: false, text: 'Saved, but the app reports different values. Close this window and open it again to see what is in effect.' }
            );
        } catch (e) {
            setSpeechResult({ ok: false, text: (e as Error).message || 'Could not save' });
        } finally {
            setSpeechSaving(false);
        }
    };

    const handleSttProviderChange = async (provider: 'google' | 'groq' | 'openai' | 'deepgram' | 'elevenlabs' | 'azure' | 'ibmwatson' | 'soniox' | 'gemini' | 'local') => {
        setSttProvider(provider);
        setIsSttDropdownOpen(false);
        setSpeechResult(null);
        // Nothing is sent here: the provider is applied when Save is pressed.
        // If switching to a provider that doesn't support multi-language detection
        // and the current STT language is "auto", fall back to a sensible default.
        if (STT_PROVIDERS_WITHOUT_AUTO.has(provider) && recognitionLanguage === 'auto') {
            await handleLanguageChange('english-us');
        }
    };

    // Load stored credentials on mount




    // Use the native mic test path so device IDs stay consistent with the meeting runtime.
    useEffect(() => {
        if (isOpen && isActive) {
            const unsubscribe = window.electronAPI?.onAudioTestLevel?.((level) => {
                setMicLevel(Math.max(0, Math.min(100, level * 100)));
            });

            window.electronAPI?.startAudioTest(selectedInput || undefined).then((result) => {
                if (result?.warning) {
                    setInputDeviceNotFound(true);
                    setPreferredInputId(null);
                } else {
                    setInputDeviceNotFound(false);
                }
            }).catch((error) => {
                console.error("Error starting native microphone test:", error);
                setMicLevel(0);
            });

            return () => {
                unsubscribe?.();
                window.electronAPI?.stopAudioTest?.().catch((error) => {
                    console.error("Error stopping native microphone test:", error);
                });
                setMicLevel(0);
            };
        } else {
            setMicLevel(0);
            window.electronAPI?.stopAudioTest?.().catch((error) => {
                console.error("Error stopping native microphone test:", error);
            });
        }
    }, [isOpen, isActive, selectedInput, setPreferredInputId]);

    return {
        sttProvider,
        handleSttProviderChange,
        speechCredentials,
        speechCredentialsError,
        configuredSpeechServices,
        speechServiceConfigured,
        selectedSpeechService,
        sttModelDraft,
        setSttModelDraft,
        setSpeechResult,
        speechSaving,
        speechResult,
        handleSaveSpeechSettings,
        recognitionLanguage,
        secondaryRecognitionLanguage,
        setSecondaryRecognitionLanguage,
        secondaryLanguageOptions,
        userRecognitionLanguage,
        handleUserLanguageChange,
        selectedSttGroup,
        handleGroupChange,
        handleLanguageChange,
        baseLanguageGroups,
        translationLanguageOptions,
        currentGroupVariants,
        inputDevices,
        outputDevices,
        selectedInput,
        selectedOutput,
        setPreferredInputId,
        setPreferredOutputId,
        inputDeviceNotFound,
        setInputDeviceNotFound,
        micLevel,
        useExperimentalSck,
        setStoredSck,
        transcribeMicrophone,
        setTranscribeMicrophone,
        recordMeetingAudio,
        setRecordMeetingAudio,
    };
}

export function renderAudioSettings(
    state: ReturnType<typeof useAudioSettings>,
    onOpenProviders: () => void
) {
    const {
        sttProvider,
        handleSttProviderChange,
        speechCredentials,
        speechCredentialsError,
        configuredSpeechServices,
        speechServiceConfigured,
        selectedSpeechService,
        sttModelDraft,
        setSttModelDraft,
        setSpeechResult,
        speechSaving,
        speechResult,
        handleSaveSpeechSettings,
        recognitionLanguage,
        secondaryRecognitionLanguage,
        setSecondaryRecognitionLanguage,
        secondaryLanguageOptions,
        userRecognitionLanguage,
        handleUserLanguageChange,
        selectedSttGroup,
        handleGroupChange,
        handleLanguageChange,
        baseLanguageGroups,
        translationLanguageOptions,
        currentGroupVariants,
        inputDevices,
        outputDevices,
        selectedInput,
        selectedOutput,
        setPreferredInputId,
        setPreferredOutputId,
        inputDeviceNotFound,
        setInputDeviceNotFound,
        micLevel,
        useExperimentalSck,
        setStoredSck,
        transcribeMicrophone,
        setTranscribeMicrophone,
        recordMeetingAudio,
        setRecordMeetingAudio,
    } = state;

    return (
        <div className="space-y-5 animated fadeIn pb-10">
            <SettingsSection title="Devices">
                <SettingsRow
                    label="Input Device"
                    description={inputDeviceNotFound && <span className="text-state-warning-strong">Previously selected device not found. Using default microphone.</span>}
                >
                    {optionSelect('Input Device', selectedInput, deviceOptions(inputDevices), (id) => {
                        setInputDeviceNotFound(false);
                        setPreferredInputId(id);
                    }, 'Default Microphone')}
                </SettingsRow>
                <SettingsRow
                    label="Transcribe my microphone"
                    description="Off: only system audio is transcribed (the other side of a call or an online class) and meetings never open the microphone (the level meter here still tests it). Keep it on when the speaker is in the room with you. A meeting already running keeps its microphone until it ends."
                >
                    <Switch label="Transcribe my microphone" checked={transcribeMicrophone} onChange={setTranscribeMicrophone} />
                </SettingsRow>
                <SettingsRow
                    label="Record meeting audio"
                    description="Saves what each meeting hears, and your microphone when it is transcribed, as WAV files on this computer (16 kHz, about 170 MB per side for 90 minutes), to replay a meeting and check its transcript and suggestions. Deleting a meeting deletes its recording. Applies from the next meeting."
                >
                    <div className="flex items-center gap-2">
                        <button type="button" className={secondaryButton} onClick={() => void window.electronAPI.showRecordings()}>Show recordings</button>
                        <Switch label="Record meeting audio" checked={recordMeetingAudio} onChange={setRecordMeetingAudio} />
                    </div>
                </SettingsRow>
                <SettingsRow label="Input Level">
                    <div className="h-1.5 w-64 overflow-hidden rounded-full bg-bg-input">
                        <div
                            className="h-full bg-state-success transition-all duration-100 ease-out"
                            style={{ width: `${micLevel}%` }}
                        />
                    </div>
                </SettingsRow>
                <SettingsRow
                    label="System audio source (output device)"
                    description="Chooses which output device's system audio is captured, starting with the next meeting."
                >
                    {optionSelect('System audio source (output device)', selectedOutput, deviceOptions(outputDevices), setPreferredOutputId, 'Default Speakers')}
                    <button
                        onClick={async () => {
                            try {
                                const ctx = new AudioContext();

                                if (ctx.state === 'suspended') {
                                    await ctx.resume();
                                }

                                const oscillator = ctx.createOscillator();
                                const gainNode = ctx.createGain();

                                oscillator.connect(gainNode);
                                gainNode.connect(ctx.destination);

                                oscillator.type = 'sine';
                                oscillator.frequency.setValueAtTime(523.25, ctx.currentTime);
                                gainNode.gain.setValueAtTime(0.5, ctx.currentTime);
                                gainNode.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 1.0);

                                if (selectedOutput) {
                                    try {
                                        await ctx.setSinkId(selectedOutput);
                                    } catch (e) {
                                        console.warn("Error setting sink for AudioContext", e);
                                    }
                                }

                                oscillator.start();
                                oscillator.stop(ctx.currentTime + 1.0);
                            } catch (e) {
                                console.error("Error playing test sound", e);
                            }
                        }}
                        className={`${secondaryButton} flex items-center gap-2`}
                    >
                        <Speaker size={12} /> Test Sound
                    </button>
                </SettingsRow>
                {isMac && (
                    <SettingsRow label="SCK Backend" description="Use ScreenCaptureKit instead of CoreAudio to capture system audio at the next meeting.">
                        <Switch label="Use ScreenCaptureKit backend" checked={useExperimentalSck} onChange={(next) => setStoredSck(next ? 'true' : 'false')} />
                    </SettingsRow>
                )}
            </SettingsSection>

            <SettingsSection title="Speech recognition">
                <SettingsRow label="Speech Provider" description={speechServiceConfigured ? SPEECH_SERVICE_NOTES[sttProvider]?.desc : undefined}>
                    {configuredSpeechServices.length > 0 && (
                        <select
                            aria-label="Speech Provider"
                            value={sttProvider}
                            onChange={(event) => handleSttProviderChange(event.target.value as typeof sttProvider)}
                            className={`${selectClass} w-64`}
                        >
                            {!speechServiceConfigured && <option value={sttProvider} disabled>{selectedSpeechService?.name} (not configured)</option>}
                            {configuredSpeechServices.map((service) => (
                                <option key={service.id} value={service.id}>{service.name}{SPEECH_SERVICE_NOTES[service.id]?.recommended ? ' · Recommended' : ''}</option>
                            ))}
                        </select>
                    )}
                </SettingsRow>
                {(!!speechCredentialsError || !speechCredentials || !speechServiceConfigured || !configuredSpeechServices.length) && (
                    <div className={`${blockClass} text-xs text-text-secondary`}>
                        {!!speechCredentialsError ? <p role="alert" className="break-words text-text-primary"><StatusWord status="Not working" /> {(speechCredentialsError as Error).message}</p>
                            : !speechCredentials ? <p>Loading speech providers…</p>
                            : <>
                                {!speechServiceConfigured && <p className="text-text-primary"><StatusWord status="Not set up" /> {selectedSpeechService?.name}: not configured</p>}
                                {!configuredSpeechServices.length && <p>No speech services configured.</p>}
                            </>}
                    </div>
                )}

                {/* Model (services that let you choose one) */}
                {speechServiceConfigured && sttProvider in STT_MODEL_DEFAULTS && (
                    <div className={blockClass}>
                        <p className="text-[13px] font-medium text-text-primary">Model</p>
                        <SttModelPicker
                            provider={sttProvider}
                            model={sttModelDraft[sttProvider] ?? ''}
                            apiKey=""
                            onChange={(model) => { setSttModelDraft({ ...sttModelDraft, [sttProvider]: model }); setSpeechResult(null); }}
                        />
                        <p className="text-[11px] text-text-secondary">Leave empty for the default. The saved speech key is used to fetch the list.</p>
                    </div>
                )}

                <div className={blockClass}>
                    <p className="text-xs text-text-secondary">
                        Keys and accounts are in <button type="button" onClick={onOpenProviders} className="text-primary hover:underline">Connections</button>.
                    </p>
                </div>

                {/* Recognition Language Family */}
                <SettingsRow
                    label="Their language"
                    description={selectedSttGroup === 'Auto'
                        ? 'Auto: detect language per segment for multilingual meetings. Not available on Azure / IBM Watson.'
                        : 'Select the primary language being spoken in the meeting. Choose Auto for multilingual meetings.'}
                >
                    {optionSelect('Their language', selectedSttGroup, (STT_PROVIDERS_WITHOUT_AUTO.has(sttProvider)
                        ? baseLanguageGroups
                        : ['Auto', ...baseLanguageGroups]
                    ).map((group) => ({ value: group, label: group === 'Auto' ? 'Auto (multi-language)' : group })), handleGroupChange, 'Select Language')}
                </SettingsRow>

                {/* Variant/Accent Selector (Conditional) */}
                {currentGroupVariants.length > 1 && (
                    <SettingsRow label="Accent / Region">
                        {optionSelect('Accent / Region', recognitionLanguage, deviceOptions(currentGroupVariants), handleLanguageChange, 'Select Region')}
                    </SettingsRow>
                )}

                {/* Optional second recognition language for bilingual Gemini Live calls */}
                {sttProvider === 'gemini' && selectedSttGroup !== 'Auto' && (
                    <SettingsRow
                        label="Second language (optional)"
                        description="For bilingual meetings (for example Chinese + French). Sent as a second language hint to Gemini Live."
                    >
                        {optionSelect('Second language (optional)', secondaryRecognitionLanguage, secondaryLanguageOptions, (value) => { setSecondaryRecognitionLanguage(value); setSpeechResult(null); }, 'None (single language)')}
                    </SettingsRow>
                )}

                <SettingsRow label="You speak">
                    {optionSelect('You speak', userRecognitionLanguage || 'english-us', translationLanguageOptions, (key) => { void handleUserLanguageChange(key); }, 'Select Language')}
                </SettingsRow>

                <div className={blockClass}>
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            onClick={handleSaveSpeechSettings}
                            disabled={speechSaving || !speechServiceConfigured}
                            className={primaryButton}
                        >
                            {speechSaving ? '● Saving...' : 'Save speech settings'}
                        </button>
                        <span className="text-[11px] text-text-secondary">The service, model and languages above apply when you press Save. A key has its own Save.</span>
                    </div>
                    {speechResult && (
                        <p className="text-xs text-text-primary break-words"><StatusWord status={speechResult.ok ? 'Ready' : 'Not working'} /> {speechResult.text}</p>
                    )}
                </div>
            </SettingsSection>

            <CorrectionSettings />

            <InterpretingSettings />

        </div>
    );
}

export function renderTranslationSettings({ translationLanguageOptions }: ReturnType<typeof useAudioSettings>) {
    return (
        <div className="space-y-5 animated fadeIn pb-10">
            <TranslationSettings languages={translationLanguageOptions} />
        </div>
    );
}
