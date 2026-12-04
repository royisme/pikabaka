import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { blockClass, primaryButton, textareaClass } from './buttonStyles';
import { SettingsSection } from './controls';

/**
 * Facts about the user or their work, one per line. They are searched like an imported document when a
 * question relates to them; a question they do not cover is answered without inventing a past.
 */
const NotesSettings: React.FC = () => {
    const queryClient = useQueryClient();
    const { data: saved } = useQuery({ queryKey: ['profile-notes'], queryFn: () => window.electronAPI.profileGetNotes() });
    const [draft, setDraft] = useState<string | null>(null);
    const value = draft ?? saved ?? '';

    const save = useMutation({ mutationFn: async (text: string) => {
            const result = await window.electronAPI.profileSetNotes(text);
            if (!result.success) throw new Error(result.error || 'Could not save');
        }, onSuccess: async () => {
                await Promise.all([
                    queryClient.invalidateQueries({ queryKey: ['profile-notes'] }),
                    queryClient.invalidateQueries({ queryKey: ['profile', 'status'] }),
                ]);
                setDraft(null);
            } });

    return (
        <SettingsSection title="Notes about you">
            <div className={blockClass}>
                <p className="text-xs text-text-secondary">
                    Optional. Facts about you or your work, one per line: a project and what you did, a number, a decision, why you moved on. When a question relates to them, they are searched and used in the answer. When nothing matches, the answer is given the way an expert in the field would answer, without inventing your past.
                </p>
                <textarea
                    value={value}
                    onChange={(e) => { save.reset(); setDraft(e.target.value); }}
                    rows={8}
                    maxLength={20000}
                    placeholder={'Led the billing migration at the last company: moved 40 services, no downtime.\nCut the monthly close from 5 days to 2 by automating reconciliation.'}
                    className={textareaClass}
                />
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        onClick={() => save.mutate(value)}
                        disabled={save.isPending || draft === null}
                        className={primaryButton}
                    >
                        {save.isPending ? 'Saving…' : save.isSuccess && draft === null ? 'Saved!' : 'Save notes'}
                    </button>
                    {save.error ? <p className="text-[11px] text-state-danger break-words">{(save.error as Error).message}</p> : null}
                </div>
            </div>
        </SettingsSection>
    );
};

export default NotesSettings;
