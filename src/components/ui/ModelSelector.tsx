import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import ConnectionModelPicker from '../settings/ConnectionModelPicker';
import { useMainEvent } from '../../hooks/useMainEvent';
import { useWindowEvent } from '../../hooks/useWindowEvent';

type ChatUse = { connectionId: string; model: string };

/** The picker inside the floating model-selector window. */
export const QuickAnswersPicker = () => {
    const queryClient = useQueryClient();
    const { data: saved, error } = useQuery({ queryKey: ['chat-model'], queryFn: () => window.electronAPI.chatModelGet() });
    const [draft, setDraft] = useState<ChatUse | null>(null);
    const value = draft ?? saved ?? { connectionId: '', model: '' };
    const save = useMutation({ mutationFn: async (use: ChatUse) => {
        const result = await window.electronAPI.chatModelSet(use);
        if (!result.success) throw new Error(result.error || 'Could not switch model');
        return use;
    }, onSuccess: (use) => {
            queryClient.setQueryData(['chat-model'], use);
            setDraft(null);
        } });
    useMainEvent(window.electronAPI?.onModelChanged, () => {
        setDraft(null);
        void queryClient.invalidateQueries({ queryKey: ['chat-model'] });
    });
    useWindowEvent('focus', () => {
        setDraft(null);
        save.reset();
        void queryClient.invalidateQueries({ queryKey: ['chat-model'] });
        void queryClient.invalidateQueries({ queryKey: ['ai-connections'] });
    });

    return (
        <div className="space-y-3 p-3">
            <h3 className="text-sm font-bold text-text-primary">Quick answers</h3>
            <fieldset disabled={save.isPending || !saved} className="min-w-0">
                <ConnectionModelPicker
                    id="quick-answers"
                    connectionId={value.connectionId}
                    model={value.model}
                    emptyLabel="Choose a connection"
                    onChange={(next) => { save.reset(); setDraft(next); }}
                    onModelSelect={(next) => { if (next.connectionId && next.model) save.mutate(next); }}
                />
            </fieldset>
            <p className="text-[11px] text-text-secondary" aria-live="polite">
                {save.error || error ? ((save.error || error) as Error).message
                    : save.isPending ? 'Switching…' : save.isSuccess && !draft ? 'Model switched.' : 'Pick a model, or type its id and press Enter to apply.'}
            </p>
        </div>
    );
};
