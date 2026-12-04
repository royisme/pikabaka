import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { blockClass } from './buttonStyles';
import { SettingsRow, SettingsSection, StatusWord, Switch } from './controls';

type AnswerSources = { meetings: boolean; materials: boolean };

const ROWS: Array<{ key: keyof AnswerSources; label: string; sentence: string }> = [
    { key: 'meetings', label: 'Past meetings', sentence: 'Pika may search your recorded meetings when you ask a question.' },
    { key: 'materials', label: 'Materials (notes and documents)', sentence: 'Pika may search your notes and imported documents when you ask a question. Off until you turn it on.' },
];

/**
 * The two "Use when answering" switches on the Sources page. Their defaults are whatever the main
 * process reports; nothing is turned on here before that reply arrives.
 */
const AnswerSourcesSettings: React.FC = () => {
    const queryClient = useQueryClient();
    const sources = useQuery({ queryKey: ['answer-sources'], queryFn: () => window.electronAPI.getAnswerSources() });
    const save = useMutation({ mutationFn: async ({ key, value }: { key: keyof AnswerSources; value: boolean }) => {
            const result = await window.electronAPI.setAnswerSources({ [key]: value });
            if (!result.success) throw new Error(result.error || 'Could not save');
        }, onSuccess: () => queryClient.invalidateQueries({ queryKey: ['answer-sources'] }) });
    const queryError = sources.error instanceof Error ? sources.error.message : sources.error ? String(sources.error) : '';
    const saveError = save.error instanceof Error ? save.error.message : save.error ? String(save.error) : '';
    // Nothing is assumed before the reply: an unreported state is neither On nor Off.
    const stateText = sources.isLoading ? 'Loading…' : 'Unknown';
    return (
        <SettingsSection title="Use when answering">
            {ROWS.map(({ key, label, sentence }) => {
                const on = sources.data?.[key] === true;
                return (
                    <SettingsRow key={key} label={label} description={sentence}>
                        {sources.data === undefined && <span className="text-xs text-text-secondary">{stateText}</span>}
                        <Switch
                            label={`Use ${label} when answering`}
                            checked={on}
                            disabled={sources.data === undefined || save.isPending}
                            onChange={(value) => {
                                save.reset();
                                save.mutate({ key, value });
                            }}
                        />
                    </SettingsRow>
                );
            })}
            {queryError ? <p role="alert" className={`${blockClass} text-xs text-text-primary`}><StatusWord status="Not working" /> {queryError}</p> : null}
            {saveError ? <p role="alert" className={`${blockClass} text-xs text-text-primary`}><StatusWord status="Not working" /> {saveError}</p> : null}
        </SettingsSection>
    );
};

export default AnswerSourcesSettings;
