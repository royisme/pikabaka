import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import ConnectionModelPicker from './ConnectionModelPicker';
import { blockClass, primaryButton } from './buttonStyles';
import { SettingsRow, SettingsSection, Switch } from './controls';

type CorrectionValues = { enabled: boolean; provider: string; model: string };

/**
 * A model fixes clearly misheard words in a line once it is final, from the lines before it. What is
 * shown is a draft over the saved settings; Save sends all three fields.
 */
const CorrectionSettings = () => {
    const { data: credentials } = useQuery({ queryKey: ['speech-credentials'], queryFn: () => window.electronAPI.getStoredCredentials(), enabled: !!window.electronAPI?.getStoredCredentials });
    const [draft, setDraft] = useState<Partial<CorrectionValues>>({});
    const [savedShown, setSavedShown] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);

    const value: CorrectionValues = {
        enabled: draft.enabled ?? !!credentials?.transcriptCorrectionEnabled,
        provider: draft.provider ?? credentials?.transcriptCorrectionProvider ?? 'ollama',
        model: draft.model ?? credentials?.transcriptCorrectionModel ?? '',
    };
    const change = (patch: Partial<CorrectionValues>) => setDraft((previous) => ({ ...previous, ...patch }));

    const save = async () => {
        setSaveError(null);
        setSavedShown(false);
        try {
            const result = await window.electronAPI.setTranscriptCorrectionSettings(value);
            if (!result.success) throw new Error(result.error || 'Could not save the correction settings');
            setSavedShown(true);
            setTimeout(() => setSavedShown(false), 2000);
        } catch (error) {
            setSaveError((error as Error).message || 'Could not save the correction settings');
        }
    };

    return (
        <SettingsSection title="Fix misheard words">
            <SettingsRow
                label="Fix misheard words"
                description="After a line is final, a model fixes words the recognizer clearly misheard, using the earlier lines as context. The original stays available on hover. A failure keeps the line as heard. Off by default: choose a connection and model below."
            >
                <Switch label="Fix misheard words" checked={value.enabled} onChange={(enabled) => change({ enabled })} />
            </SettingsRow>
            <div className={blockClass}>
                <p className="text-[13px] font-medium text-text-primary">Correction model</p>
                <ConnectionModelPicker
                    id="correction"
                    connectionId={value.provider}
                    model={value.model}
                    onChange={(next) => change({ provider: next.connectionId, model: next.model })}
                />
            </div>
            <div className={blockClass}>
                <button onClick={() => void save()} className={primaryButton}>
                    {savedShown ? '✓ Saved' : 'Save Correction Settings'}
                </button>
                {saveError ? <p role="alert" className="text-[11px] text-state-danger break-words [overflow-wrap:anywhere]">{saveError}</p> : null}
            </div>
        </SettingsSection>
    );
};

export default CorrectionSettings;
