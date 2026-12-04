import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AgentGateDecision } from '../../types/electron';
import { blockClass, inputClass, primaryButton, secondaryButton, selectClass } from './buttonStyles';
import { SettingsRow, SettingsSection, StatusWord } from './controls';

type Mode = 'log' | 'on' | 'off';
type Status = Awaited<ReturnType<Window['electronAPI']['agentGateStatus']>>;

const MODE_HELP: Record<Mode, string> = {
    log: 'Judge each line the other party says and keep a log. No card is shown.',
    on: 'Judge each line and show a card when help is wanted.',
    off: 'Do nothing.',
};

function percent(value?: number): string {
    return value === undefined ? '–' : `${Math.round(value * 100)}%`;
}

/**
 * Settings for the proactive-help gate: which decision model judges the conversation, when it may
 * speak up, and the log of its latest decisions (no speech text is kept in it).
 */
const ProactiveHelpSettings = ({ onOpenProviders }: { onOpenProviders: () => void }) => {
    const queryClient = useQueryClient();
    const settings = useQuery({ queryKey: ['agent-gate-settings'], queryFn: () => window.electronAPI.agentGateGetSettings() });
    const status = useQuery<Status>({ queryKey: ['agent-gate-status'], queryFn: () => window.electronAPI.agentGateStatus() });
    const log = useQuery<AgentGateDecision[]>({ queryKey: ['agent-gate-log'], queryFn: () => window.electronAPI.agentGateLog() });

    // What is typed is a draft over the saved settings.
    const [draft, setDraft] = useState<{ mode?: Mode; model?: string; threshold?: number; cooldownSeconds?: number }>({});
    const saved = settings.data;
    const mode: Mode = draft.mode ?? saved?.mode ?? 'log';
    const model = draft.model ?? saved?.model ?? '';
    const baseUrl = saved?.baseUrl ?? '';
    const threshold = draft.threshold ?? saved?.threshold ?? 0.7;
    const cooldownSeconds = draft.cooldownSeconds ?? saved?.cooldownSeconds ?? 120;
    const decisions = log.data ?? [];

    const refreshAll = async () => {
        await Promise.all([
            queryClient.invalidateQueries({ queryKey: ['agent-gate-settings'] }),
            queryClient.invalidateQueries({ queryKey: ['agent-gate-status'] }),
            queryClient.invalidateQueries({ queryKey: ['agent-gate-log'] }),
        ]);
    };

    const save = useMutation({ mutationFn: async () => {
            const result = await window.electronAPI.agentGateSetSettings({
                mode,
                model,
                threshold,
                cooldownSeconds,
            });
            if (!result.success) throw new Error(result.error || 'Could not save');
        }, onSuccess: async () => {
                await refreshAll();
                setDraft({});
            } });

    // The test uses the draft model with the saved service URL and key.
    const test = useMutation({ mutationFn: () => window.electronAPI.agentGateTest({ model, baseUrl }) });

    // "Saved!" shows while the draft is empty after a successful save, so it clears itself when you edit again.
    const showSaved = save.isSuccess && Object.keys(draft).length === 0;

    const statusLine =
        status.data?.state === 'unavailable'
            ? <><StatusWord status="Not working" /> Proactive help unavailable: {status.data.reason ?? 'unknown reason'}</>
            : status.data?.state === 'unconfigured'
              ? <><StatusWord status="Not set up" /> Set a model, a base URL and a key (a key is optional for a local address).</>
              : status.data?.state === 'ok'
                ? <StatusWord status="Ready" />
                : null;

    return (
        <div className="space-y-5">
            <SettingsSection title="Proactive help">
                <div className={blockClass}>
                    <p className="text-xs text-text-secondary">
                        A decision model reads the conversation and judges whether help is needed. Show cards is on by default once a decision model is configured.
                    </p>
                    <p className="text-xs text-text-secondary">
                        The decision service address and key are in <button type="button" onClick={onOpenProviders} className="text-primary hover:underline">Connections</button>.
                    </p>
                    {statusLine && <p className="text-xs text-text-primary break-words">{statusLine}</p>}
                </div>
                <SettingsRow label="Mode" description={MODE_HELP[mode]}>
                    <select aria-label="Mode" value={mode} onChange={(e) => setDraft({ ...draft, mode: e.target.value as Mode })} className={selectClass}>
                        <option value="log">Log only</option>
                        <option value="on">Show cards</option>
                        <option value="off">Off</option>
                    </select>
                </SettingsRow>
                <SettingsRow label="Decision model">
                    <div className="w-64">
                        <input type="text" value={model} onChange={(e) => setDraft({ ...draft, model: e.target.value })} placeholder="Model id" className={inputClass} />
                    </div>
                </SettingsRow>
                <SettingsRow label="Threshold" description="Help is offered only when the model is at least this sure.">
                    <input
                        type="range"
                        aria-label="Threshold"
                        min={0}
                        max={1}
                        step={0.05}
                        value={threshold}
                        onChange={(e) => setDraft({ ...draft, threshold: Number(e.target.value) })}
                        className="w-40"
                    />
                    <span className="w-10 text-right text-xs font-medium text-text-primary tabular-nums">{percent(threshold)}</span>
                </SettingsRow>
                <SettingsRow label="Cooldown (seconds)" description="At most one card in this time.">
                    <div className="w-24">
                        <input
                            type="number"
                            aria-label="Cooldown (seconds)"
                            min={0}
                            max={86400}
                            value={cooldownSeconds}
                            onChange={(e) => setDraft({ ...draft, cooldownSeconds: Math.max(0, Number(e.target.value) || 0) })}
                            className={inputClass}
                        />
                    </div>
                </SettingsRow>
                <div className={blockClass}>
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            onClick={() => save.mutate()}
                            disabled={save.isPending}
                            className={primaryButton}
                        >
                            {showSaved ? 'Saved!' : 'Save proactive help settings'}
                        </button>
                        <button
                            onClick={() => test.mutate()}
                            disabled={test.isPending}
                            className={secondaryButton}
                        >
                            {test.isPending ? 'Testing…' : 'Test decision model'}
                        </button>
                    </div>
                    {(test.isError || test.data) && (
                        <div className="text-xs text-text-primary break-words">
                            {test.isError ? (
                                <p><StatusWord status="Not working" /> {(test.error as Error).message}</p>
                            ) : test.data?.success ? (
                                <p>
                                    <StatusWord status="Ready" /> It decided help is {percent(test.data.help)} likely, kind: {test.data.kind?.replace('_', ' ')}{test.data.latencyMs === undefined ? '.' : `, in ${test.data.latencyMs} ms. Live use allows 2 s: ${test.data.latencyMs > 2000 ? 'this reply would have been too slow live.' : 'this reply is fast enough live.'}`}
                                    {test.data.help !== undefined && ` The help score is ${test.data.help < threshold ? 'below' : 'at or above'} the ${percent(threshold)} threshold.`}
                                    {' Mode, help kind, staleness, cooldown and card drafting also determine whether a card appears.'}
                                </p>
                            ) : (
                                <p><StatusWord status="Not working" /> {test.data?.error}</p>
                            )}
                        </div>
                    )}
                    {save.error ? <p className="text-xs text-text-primary break-words"><StatusWord status="Not working" /> {(save.error as Error).message}</p> : null}
                </div>
            </SettingsSection>

            <SettingsSection title="Latest decisions">
                <div className={blockClass}>
                    <button onClick={() => void refreshAll()} className={secondaryButton}>
                        Refresh
                    </button>
                    {decisions.length === 0 ? (
                        <p className="text-xs text-text-secondary">No decisions yet. They appear here during a meeting.</p>
                    ) : (
                        <div className="overflow-x-auto rounded-lg border border-outline-variant">
                            <table className="w-full text-[11px] text-text-secondary">
                                <thead className="text-left text-text-secondary">
                                    <tr>
                                        <th className="px-2 py-1.5 font-medium">Time</th>
                                        <th className="px-2 py-1.5 font-medium">Help</th>
                                        <th className="px-2 py-1.5 font-medium">Kind</th>
                                        <th className="px-2 py-1.5 font-medium">Latency</th>
                                        <th className="px-2 py-1.5 font-medium">Outcome</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {decisions.map((decision) => (
                                        <tr key={`${decision.segmentId}-${decision.revision}-${decision.time}`} className="border-t border-outline-variant">
                                            <td className="px-2 py-1.5 whitespace-nowrap">{new Date(decision.time).toLocaleTimeString()}</td>
                                            <td className="px-2 py-1.5">{percent(decision.help)}</td>
                                            <td className="px-2 py-1.5">{decision.kind ? decision.kind.replace('_', ' ') : '–'}</td>
                                            <td className="px-2 py-1.5 whitespace-nowrap">{decision.latencyMs === undefined ? '–' : `${decision.latencyMs} ms`}</td>
                                            <td className="px-2 py-1.5">{decision.outcome}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>
            </SettingsSection>
        </div>
    );
};

export default ProactiveHelpSettings;
