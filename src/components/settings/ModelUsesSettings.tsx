import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import ConnectionModelPicker from './ConnectionModelPicker';
import AnswerLanguageSetting from './AnswerLanguageSetting';
import AnswerStyleSettings from './AnswerStyleSettings';
import ScenarioSettings from './ScenarioSettings';
import PromptsSettings from './PromptsSettings';
import { secondaryButton } from './buttonStyles';
import { StatusWord, Switch } from './controls';

type ModelUse = { connectionId: string; model: string; supportsImages?: boolean };
type Job = 'chat' | 'summary' | 'agent' | 'card';

const jobs: Job[] = ['chat', 'summary', 'agent', 'card'];
const labels = { chat: 'Quick answers', summary: 'Summaries', agent: 'Agent', card: 'Cards' };
const descriptions = {
    chat: 'Answers in the overlay. The top-bar model selector switches this model.',
    summary: 'Meeting summaries and titles.',
    agent: 'The assistant you talk to during a meeting: it reads the transcript and can run commands you approve.',
    card: 'Shown on its own in a second or two: pick a fast model that does not think.',
};

const readUse = (job: Job) => job === 'chat' ? window.electronAPI.chatModelGet()
    : job === 'summary' ? window.electronAPI.summaryModelGet()
    : job === 'card' ? window.electronAPI.cardModelGet()
    : window.electronAPI.agentModelGet();

const same = (a: ModelUse, b: ModelUse) => a.connectionId === b.connectionId && a.model.trim() === b.model.trim() && (a.supportsImages ?? false) === (b.supportsImages ?? false);
// A connection without a model is half a choice: the job would fail until a model is set.
const complete = (use: ModelUse) => !use.connectionId || use.model.trim() !== '';

/**
 * One job's connection and model. A change is saved when it is committed: a connection chosen from the
 * list (or "same as" another job), a model picked, entered or left with Enter or blur. Keystrokes in the
 * model field and a new connection without a model are only a draft, because saving them would leave a
 * running meeting with a half-typed id or a connection that has no model.
 */
const ModelUsesSettings: React.FC<{ job: Job }> = ({ job }) => {
    const queryClient = useQueryClient();
    // All three saved rows are read so a row can name the jobs that also run on its connection and model.
    const uses = {
        chat: useQuery<ModelUse>({ queryKey: ['chat-model'], queryFn: () => readUse('chat') }),
        summary: useQuery<ModelUse>({ queryKey: ['summary-model'], queryFn: () => readUse('summary') }),
        agent: useQuery<ModelUse>({ queryKey: ['agent-model'], queryFn: () => readUse('agent') }),
        card: useQuery<ModelUse>({ queryKey: ['card-model'], queryFn: () => readUse('card') }),
    };
    const { data: saved, error } = uses[job];
    // Summaries and the agent inherit quick answers only when their own connection is empty, and cards inherit the agent first, as resolveModelUse does.
    const effective = (which: Job): ModelUse | undefined =>
        uses[which].data?.connectionId || which === 'chat' ? uses[which].data : which === 'card' ? effective('agent') : uses.chat.data;
    const own = effective(job);
    const sharedWith = own?.connectionId && own.model
        ? jobs.filter(other => other !== job && effective(other)?.connectionId === own.connectionId && effective(other)?.model === own.model)
        : [];
    const [draft, setDraft] = useState<ModelUse | null>(null);
    // The newest choice sent for saving: it is what the next commit is compared with while its reply is still on the way.
    const [lastCommitted, setLastCommitted] = useState<ModelUse | null>(null);
    const value = draft ?? saved ?? { connectionId: '', model: '', supportsImages: false };

    const save = useMutation({ mutationFn: async (use: ModelUse) => {
            const result = await (job === 'chat' ? window.electronAPI.chatModelSet(use)
                : job === 'summary' ? window.electronAPI.summaryModelSet(use)
                : job === 'card' ? window.electronAPI.cardModelSet(use)
                : window.electronAPI.agentModelSet(use));
            if (!result.success) throw new Error(result.error || 'Could not save');
        }, onSuccess: async (_, use) => {
                await queryClient.invalidateQueries({ queryKey: [`${job}-model`] });
                // Keep what was typed meanwhile; drop the draft only when it is what was saved.
                setDraft(current => current && same(current, use) ? null : current);
            },
            onSettled: (_result, _error, use) => setLastCommitted(current => current && same(current, use) ? null : current) });

    // Tests run the model as shown (saved or not) through the job's own path; nothing is stored.
    const test = useMutation<{ success: boolean; reply?: string; firstTokenMs?: number; totalMs?: number; error?: string; toolCalls?: boolean | null }, Error>({ mutationFn: () =>
        job === 'agent'
            ? window.electronAPI.agentTest({ connectionId: value.connectionId, model: value.model, supportsImages: value.supportsImages })
            : window.electronAPI.modelTest({ job, connectionId: value.connectionId, model: value.model }) });
    const tested = test.data;

    const edit = (next: ModelUse) => { save.reset(); test.reset(); setDraft(next); };
    const commit = (next: ModelUse) => {
        const use = { ...next, model: next.model.trim() };
        const known = lastCommitted ?? saved;
        if (complete(use) && !(known && same(use, known))) {
            setLastCommitted(use);
            save.mutate(use);
        }
    };
    const toolsFailed = job === 'agent' && tested?.success && tested.toolCalls === false;

    return (
        <div className="min-w-0 space-y-2 px-3.5 py-3">
            <div>
                <h4 className="text-[13px] font-medium text-text-primary">{labels[job]}</h4>
                <p className="mt-0.5 text-xs text-text-secondary">{descriptions[job]}</p>
                {sharedWith.length > 0 && (
                    <p className="mt-0.5 text-[11px] text-text-secondary">Also used by: {sharedWith.map(other => labels[other]).join(', ')}</p>
                )}
            </div>
            <ConnectionModelPicker
                compact
                id={job}
                connectionId={value.connectionId}
                model={value.model}
                emptyLabel={job === 'chat' ? 'Choose a connection' : job === 'card' ? 'Same as agent' : 'Same as quick answers'}
                onChange={(next) => {
                    // Back to the connection in force: its saved model returns and nothing is half chosen.
                    if (saved && next.connectionId !== value.connectionId && next.connectionId === saved.connectionId) {
                        save.reset();
                        test.reset();
                        setDraft(null);
                        commit(saved);
                        return;
                    }
                    edit({ ...value, ...next });
                    // Only the list commits here; typing in the model field does not.
                    if (next.connectionId !== value.connectionId) commit({ ...value, ...next });
                }}
                onModelSelect={(next) => commit({ ...value, ...next })}
                onModelBlur={(next) => commit({ ...value, ...next })}
            >
                <button
                    type="button"
                    onClick={() => test.mutate()}
                    disabled={test.isPending || !saved}
                    className={secondaryButton}
                >
                    {test.isPending ? 'Testing…' : 'Test'}
                </button>
                <span aria-live="polite" className="text-[11px] text-text-tertiary">{save.isPending ? 'Saving…' : save.isSuccess && !draft ? 'Saved' : ''}</span>
            </ConnectionModelPicker>
            {job === 'agent' && value.connectionId && (
                <div className="flex items-center justify-between gap-3 text-xs text-text-secondary">
                    <span>This model reads images (lets the agent look at the screen)</span>
                    <Switch
                        label="This model reads images"
                        checked={value.supportsImages ?? false}
                        onChange={(supportsImages) => { edit({ ...value, supportsImages }); commit({ ...value, supportsImages }); }}
                    />
                </div>
            )}
            {draft && !complete(draft) && <p className="text-[11px] text-text-tertiary">Not saved yet: choose a model to finish. The saved choice stays in use until then.</p>}
            {save.error || error ? <p role="alert" className="text-[11px] text-state-danger">{((save.error || error) as Error).message}</p> : null}
            {(test.isError || tested) && (
                <div role="status" className="space-y-0.5 break-words text-xs">
                    {test.isError ? (
                        <p className="text-state-danger"><StatusWord status="Not working" /> {(test.error as Error).message}</p>
                    ) : tested?.success ? (
                        <>
                            <p className="text-text-primary"><StatusWord status={toolsFailed ? 'Not working' : 'Ready'} /> Answered: {tested.reply}</p>
                            {job === 'agent' && (
                                <p className={`text-[11px] ${toolsFailed ? 'text-state-warning' : 'text-text-tertiary'}`}>
                                    {tested.toolCalls ? 'Tool calls work.' : 'This model did not call a tool when it was offered one: the agent needs that to read the transcript and run commands.'}
                                    {tested.totalMs !== undefined && ` Done in ${(tested.totalMs / 1000).toFixed(1)} s.`}
                                </p>
                            )}
                        </>
                    ) : (
                        <p className="text-state-danger"><StatusWord status="Not working" /> {tested?.error}</p>
                    )}
                    {job !== 'agent' && tested?.totalMs !== undefined && (
                        <p className="text-[11px] text-text-tertiary">
                            {tested.firstTokenMs !== undefined && `First token: ${(tested.firstTokenMs / 1000).toFixed(1)} s. `}
                            Total: {(tested.totalMs / 1000).toFixed(1)} s.
                        </p>
                    )}
                </div>
            )}
            {job === 'chat' && (!saved?.connectionId || !saved.model) && <p className="text-xs text-text-secondary"><StatusWord status="Not set up" /> Chat answers will say so until you pick a model.</p>}
            {job === 'chat' && (
                <div className="space-y-3 border-t border-outline-variant pt-3">
                    <AnswerLanguageSetting />
                    <ScenarioSettings />
                    <AnswerStyleSettings />
                    <PromptsSettings />
                </div>
            )}
        </div>
    );
};

export default ModelUsesSettings;
