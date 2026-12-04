import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import ConnectionModelPicker from './ConnectionModelPicker';
import { blockClass, primaryButton, secondaryButton } from './buttonStyles';
import { SettingsSection, StatusWord } from './controls';

type EmbeddingUse = { connectionId: string; model: string };

const SearchIndexSettings: React.FC = () => {
    const queryClient = useQueryClient();
    const { data: saved, error } = useQuery({ queryKey: ['embedding-use'], queryFn: () => window.electronAPI.embeddingUseGet() });
    const status = useQuery({ queryKey: ['embedding-status'], queryFn: () => window.electronAPI.embeddingStatus(), refetchInterval: 2000 });
    const queue = useQuery({ queryKey: ['embedding-queue'], queryFn: () => window.electronAPI.ragGetQueueStatus(), refetchInterval: 2000 });
    const [confirmCount, setConfirmCount] = useState<number | null>(null);
    const [draft, setDraft] = useState<EmbeddingUse | null>(null);
    const value = draft ?? saved ?? { connectionId: '', model: '' };

    const save = useMutation({ mutationFn: async (use: EmbeddingUse) => {
            const result = await window.electronAPI.embeddingUseSet(use);
            if (!result.success) throw new Error(result.error || 'Could not save');
        }, onSuccess: async () => {
                await queryClient.invalidateQueries({ queryKey: ['embedding-use'] });
                setDraft(null);
                rebuild.reset();
                retry.reset();
                reindex.reset();
                setConfirmCount(null);
            },
            onSettled: () => Promise.all([
                queryClient.invalidateQueries({ queryKey: ['embedding-status'] }),
                queryClient.invalidateQueries({ queryKey: ['knowledge-documents'] }),
            ]) });
    const rebuild = useMutation({ mutationFn: async () => {
            const result = await window.electronAPI.reindexIncompatibleMeetings();
            if (!result.success) throw new Error(result.error || 'Could not rebuild the index');
        }, onSettled: () => queryClient.invalidateQueries({ queryKey: ['embedding-status'] }) });
    const refresh = () => Promise.all([
        queryClient.invalidateQueries({ queryKey: ['embedding-status'] }),
        queryClient.invalidateQueries({ queryKey: ['embedding-queue'] }),
    ]);
    const retry = useMutation({ mutationFn: async () => {
            const result = await window.electronAPI.ragRetryEmbeddings();
            if (!result.success) throw new Error(result.error || 'Could not retry failed meetings');
        }, onSettled: refresh });
    const reindex = useMutation({ mutationFn: async () => {
            const result = await window.electronAPI.reindexAllMeetings();
            if (!result.success) throw new Error(result.error || 'Could not re-index all meetings');
        }, onSettled: refresh });
    const current = status.data;
    const busy = save.isPending || rebuild.isPending || retry.isPending || reindex.isPending;
    const failure = save.error || rebuild.error || retry.error || reindex.error || error || status.error || queue.error;

    return (
        <div className="space-y-5">
            <SettingsSection title="Search index">
                <div className={blockClass}>
                    <p className="text-xs text-text-secondary">The embedding model makes meetings (transcript passages and summaries), your notes and imported documents searchable. One model serves both meetings and materials.</p>
                    <fieldset disabled={busy} className="space-y-3 min-w-0">
                        <ConnectionModelPicker
                            id="embedding"
                            connectionId={value.connectionId}
                            model={value.model}
                            types={['openai', 'gemini']}
                            emptyLabel="Automatic"
                            onChange={(next) => { save.reset(); setDraft(next); }}
                        />
                        <p className="text-[11px] text-text-secondary">Automatic tries OpenAI, then Gemini, then Ollama nomic-embed-text, then the bundled on-device model.</p>
                        <button
                            onClick={() => save.mutate(value)}
                            disabled={!saved}
                            className={primaryButton}
                        >
                            {save.isPending ? 'Saving…' : save.isSuccess && !draft ? 'Saved!' : 'Save'}
                        </button>
                    </fieldset>
                </div>
            </SettingsSection>
            <SettingsSection title="Index status">
                <div className={`${blockClass} text-xs text-text-secondary break-words`} aria-live="polite">
                    <p>{current?.providerName ? <><StatusWord status="Ready" /> In use: {current.providerName} ({current.dimensions} dimensions)</> : status.isLoading ? 'Loading index status…' : <><StatusWord status="Not set up" /> Search index unavailable: no embedding model is in use.</>}</p>
                    {current?.selectedLabel && !current.usingSelected && current.providerName && (
                        <p className="text-state-warning-strong">The chosen model did not answer; {current.providerName} is used instead.</p>
                    )}
                    {queue.data && <p>Jobs: {queue.data.pending} pending · {queue.data.processing} processing · {queue.data.completed} completed · {queue.data.failed} failed</p>}
                    {failure ? <p className="text-state-danger-strong"><StatusWord status="Not working" /> {(failure as Error).message}</p> : null}
                    {rebuild.isSuccess && <p>Index rebuild queued. Meetings become searchable as indexing finishes.</p>}
                    {retry.isSuccess && <p>Retry requested. Check the job counts above.</p>}
                    {reindex.isSuccess && <p>Re-index requested. Queued work is not indexed until completed.</p>}
                </div>
                {!!current?.incompatible && (
                    <div className={`${blockClass} text-xs text-text-secondary`}>
                        <p className="text-state-warning-strong">{current.incompatible} past meetings are indexed with another model and are not searched until the index is rebuilt.</p>
                        <button
                            onClick={() => rebuild.mutate()}
                            disabled={busy}
                            className={secondaryButton}
                        >
                            {rebuild.isPending ? 'Rebuilding…' : 'Rebuild index'}
                        </button>
                    </div>
                )}
                {!!current?.failedMeetings && (
                    <div className={`${blockClass} flex flex-wrap items-center gap-2 text-xs text-text-secondary`}>
                        <div className="min-w-0 flex-1 basis-full min-[560px]:basis-auto">
                            <p><StatusWord status="Not working" /> {current.failedMeetings} meetings failed</p>
                            {current.firstError && <p>{current.firstError}</p>}
                        </div>
                        <button
                            onClick={() => { reindex.reset(); retry.mutate(); }}
                            disabled={busy}
                            className={secondaryButton}
                        >
                            {retry.isPending ? 'Retrying…' : 'Retry failed'}
                        </button>
                    </div>
                )}
                <div className={`${blockClass} flex flex-wrap items-center gap-2 text-xs text-text-secondary`}>
                    <button
                        onClick={() => {
                            if (confirmCount === null) setConfirmCount(current!.meetingCount);
                            else { setConfirmCount(null); retry.reset(); reindex.mutate(); }
                        }}
                        disabled={busy || !current}
                        className={secondaryButton}
                    >
                        {reindex.isPending ? 'Re-indexing…' : confirmCount === null ? 'Re-index all' : `Re-index ${confirmCount} meetings?`}
                    </button>
                    <p className="min-w-0">Re-embeds saved meetings and notes with the model in use.</p>
                </div>
            </SettingsSection>
        </div>
    );
};

export default SearchIndexSettings;
