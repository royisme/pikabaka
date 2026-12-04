import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import ConnectionModelPicker from './ConnectionModelPicker';
import TranslationTest from './TranslationTest';
import { blockClass, primaryButton, secondaryButton, selectClass, textareaClass } from './buttonStyles';
import { SettingsRow, SettingsSection, Switch } from './controls';

const DEFAULT_TRANSCRIPT_TRANSLATION_PROMPT =
    'You are a realtime subtitle translator. Preserve meaning, tone, technical terms, product names, numbers, and code tokens exactly when appropriate. Do not summarize, do not add explanations, and do not omit information. Return only the translated sentence(s), with no prefix/suffix and no markdown.';

type TranscriptAssemblerProfile = 'sentence_bias' | 'low_latency' | 'coherent';

const TRANSCRIPT_ASSEMBLER_PROFILE_OPTIONS: Array<{ value: TranscriptAssemblerProfile; label: string; desc: string }> = [
    { value: 'sentence_bias', label: 'Sentence-biased', desc: 'Balanced sentence completeness with moderate delay.' },
    { value: 'low_latency', label: 'Low-latency', desc: 'Fastest transcript updates, but long sentences may split earlier.' },
    { value: 'coherent', label: 'Coherent', desc: 'Most complete segments for translation; final subtitles may arrive 5-30s later.' },
];

type DisplayMode = 'original' | 'translated' | 'both';

type TranslationValues = {
    enabled: boolean;
    provider: string;
    model: string;
    prompt: string;
    displayMode: DisplayMode;
    sourceLanguage: string;
    targetLanguage: string;
};

/**
 * Recorded speech is translated after the fact. What is shown is a draft over the saved settings; Save
 * sends all seven fields at once, as the transcript assembler reads them. Segmentation applies on press.
 */
const TranslationSettings = ({ languages }: { languages: Array<{ value: string; label: string }> }) => {
    const { data: credentials } = useQuery({ queryKey: ['speech-credentials'], queryFn: () => window.electronAPI.getStoredCredentials(), enabled: !!window.electronAPI?.getStoredCredentials });
    const savedProfile = useQuery<TranscriptAssemblerProfile>({ queryKey: ['transcript-assembler-profile'], queryFn: async () => (await window.electronAPI.getTranscriptAssemblerProfile()) || 'sentence_bias', enabled: !!window.electronAPI?.getTranscriptAssemblerProfile });

    const [draft, setDraft] = useState<Partial<TranslationValues>>({});
    const [profileDraft, setProfileDraft] = useState<TranscriptAssemblerProfile | null>(null);
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [savedShown, setSavedShown] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);

    const value: TranslationValues = {
        enabled: draft.enabled ?? !!credentials?.transcriptTranslationEnabled,
        provider: draft.provider ?? credentials?.transcriptTranslationProvider ?? 'ollama',
        model: draft.model ?? credentials?.transcriptTranslationModel ?? '',
        prompt: draft.prompt ?? (credentials?.transcriptTranslationPrompt ? credentials.transcriptTranslationPrompt : DEFAULT_TRANSCRIPT_TRANSLATION_PROMPT),
        displayMode: draft.displayMode ?? credentials?.transcriptTranslationDisplayMode ?? 'original',
        sourceLanguage: draft.sourceLanguage ?? (typeof credentials?.transcriptTranslationSourceLanguage === 'string' ? credentials.transcriptTranslationSourceLanguage : 'auto'),
        targetLanguage: draft.targetLanguage ?? credentials?.transcriptTranslationTargetLanguage ?? 'chinese',
    };
    const profile = profileDraft ?? savedProfile.data ?? 'sentence_bias';
    const change = (patch: Partial<TranslationValues>) => setDraft((previous) => ({ ...previous, ...patch }));

    const save = async () => {
        setSaveError(null);
        setSavedShown(false);
        try {
            const result = await window.electronAPI.setTranscriptTranslationSettings(value);
            if (!result.success) throw new Error(result.error || 'Could not save the translation settings');
            setSavedShown(true);
            setTimeout(() => setSavedShown(false), 2000);
        } catch (error) {
            setSaveError((error as Error).message || 'Could not save the translation settings');
        }
    };

    const chooseProfile = async (next: TranscriptAssemblerProfile) => {
        setProfileDraft(next);
        try {
            const result = await window.electronAPI.setTranscriptAssemblerProfile(next);
            if (!result.success) setProfileDraft(null);
        } catch {
            setProfileDraft(null);
        }
    };

    const chosenProfile = TRANSCRIPT_ASSEMBLER_PROFILE_OPTIONS.find((option) => option.value === profile);

    return (
        <div className="min-w-0 space-y-5">
            <p className="text-xs text-text-secondary">STT is realtime. Translation is applied asynchronously to final segments from the other party.</p>

            <SettingsSection title="Translation">
                <SettingsRow label="Enable Translation" description="Choose a connection and model below.">
                    <Switch label="Enable translation" checked={value.enabled} onChange={(enabled) => change({ enabled })} />
                </SettingsRow>
                <SettingsRow label="Target language">
                    <select
                        id="translation-target-language"
                        aria-label="Target language"
                        value={value.targetLanguage}
                        onChange={(event) => change({ targetLanguage: event.target.value })}
                        className={selectClass}
                    >
                        {!languages.some((option) => option.value === value.targetLanguage) && <option value={value.targetLanguage} disabled>{value.targetLanguage}</option>}
                        {languages.map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                    </select>
                </SettingsRow>
                <div className={blockClass}>
                    <p className="text-[13px] font-medium text-text-primary">Translation model</p>
                    <ConnectionModelPicker
                        id="translation"
                        connectionId={value.provider}
                        model={value.model}
                        onChange={(next) => change({ provider: next.connectionId, model: next.model })}
                    />
                    <p className="text-[11px] text-text-secondary">Add connections and their API keys in Connections.</p>
                    <TranslationTest
                        provider={value.provider}
                        model={value.model}
                        prompt={value.prompt}
                        targetLanguage={value.targetLanguage}
                    />
                </div>
                <div className={blockClass}>
                    <div className="flex flex-wrap items-center gap-2">
                        <button onClick={() => void save()} className={primaryButton}>
                            {savedShown ? '✓ Saved' : 'Save Translation Settings'}
                        </button>
                        <p className="text-[11px] text-text-secondary">Only final transcript segments from the other party are translated.</p>
                    </div>
                    {saveError ? <p role="alert" className="text-[11px] text-state-danger break-words [overflow-wrap:anywhere]">{saveError}</p> : null}
                </div>
            </SettingsSection>

            <div>
                <button
                    type="button"
                    aria-expanded={showAdvanced}
                    aria-controls="translation-advanced"
                    onClick={() => setShowAdvanced(!showAdvanced)}
                    className={secondaryButton}
                >
                    Advanced
                </button>
            </div>
            <div id="translation-advanced" hidden={!showAdvanced} className="space-y-5">
                <SettingsSection>
                    <SettingsRow label="Source language hint" description="Guides the translation model. When no language is detected, this is also used to skip translation if it matches the target language.">
                        <select
                            id="translation-source-language"
                            aria-label="Source language hint"
                            value={value.sourceLanguage}
                            onChange={(event) => change({ sourceLanguage: event.target.value })}
                            className={selectClass}
                        >
                            <option value="auto">Auto-detect (recommended)</option>
                            {value.sourceLanguage !== 'auto' && !languages.some((option) => option.value === value.sourceLanguage) && <option value={value.sourceLanguage} disabled>{value.sourceLanguage}</option>}
                            {languages.map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                        </select>
                    </SettingsRow>
                    <SettingsRow label="Display Mode">
                        <select
                            id="translation-display-mode"
                            aria-label="Display Mode"
                            value={value.displayMode}
                            onChange={(event) => change({ displayMode: event.target.value as DisplayMode })}
                            className={selectClass}
                        >
                            <option value="original">Original Only</option>
                            <option value="translated">Translation Only</option>
                            <option value="both">Original + Translation</option>
                        </select>
                    </SettingsRow>
                    <SettingsRow label="Transcript Segmentation" description={`How patiently Pika buffers final speech segments before translation. ${chosenProfile?.desc ?? ''}`}>
                        <select
                            id="translation-segmentation"
                            aria-label="Transcript Segmentation"
                            value={profile}
                            onChange={(event) => void chooseProfile(event.target.value as TranscriptAssemblerProfile)}
                            className={selectClass}
                        >
                            {TRANSCRIPT_ASSEMBLER_PROFILE_OPTIONS.map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                        </select>
                    </SettingsRow>
                    <div className={blockClass}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <label htmlFor="translation-prompt" className="text-[13px] font-medium text-text-primary">Translation Prompt</label>
                            <button
                                type="button"
                                onClick={() => change({ prompt: DEFAULT_TRANSCRIPT_TRANSLATION_PROMPT })}
                                className={secondaryButton}
                            >
                                Reset to Default
                            </button>
                        </div>
                        <textarea
                            id="translation-prompt"
                            value={value.prompt}
                            onChange={(event) => change({ prompt: event.target.value })}
                            rows={4}
                            className={textareaClass}
                        />
                    </div>
                </SettingsSection>
            </div>
        </div>
    );
};

export default TranslationSettings;
