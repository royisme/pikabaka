import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { blockClass, primaryButton, secondaryButton } from './buttonStyles';
import { SettingsSection, StatusWord } from './controls';

/**
 * The one folder the agent's commands run under. Inside it each day gets a folder and each meeting a
 * folder named with its time and title, so a meeting's files are easy to find. Without a folder the
 * agent cannot run commands; recording and everything else keep working.
 */
const WorkspaceSettings: React.FC = () => {
    const queryClient = useQueryClient();
    const { data } = useQuery({ queryKey: ['agent-workspace'], queryFn: () => window.electronAPI.agentWorkspaceGet() });
    const refresh = () => queryClient.invalidateQueries({ queryKey: ['agent-workspace'] });

    const pick = useMutation({ mutationFn: async () => {
            const result = await window.electronAPI.agentWorkspacePick();
            if (result.error) throw new Error(result.error);
        }, onSuccess: refresh });
    const clear = useMutation({ mutationFn: () => window.electronAPI.agentWorkspaceClear(), onSuccess: refresh });

    const root = data?.root ?? '';
    const problem = pick.error ? (pick.error as Error).message : data?.error ?? '';

    return (
        <SettingsSection title="Agent workspace">
            <div className={blockClass}>
                <p className="text-xs text-text-secondary">
                    Where the agent runs commands and keeps files. Each day gets a folder, and each meeting a folder inside it named with its time and title. The agent asks you before every command, read, write and edit.
                </p>
                <div className="flex items-center gap-2">
                    <div className="flex h-9 min-w-0 flex-1 items-center rounded-lg border border-outline bg-bg-component px-2.5 text-xs text-text-primary">
                        <span className="truncate">{root || 'No folder chosen'}</span>
                    </div>
                    <button
                        onClick={() => pick.mutate()}
                        className={`${root ? secondaryButton : primaryButton} shrink-0`}
                    >
                        {root ? 'Change' : 'Choose folder'}
                    </button>
                    {root && (
                        <button onClick={() => clear.mutate()} className={`${secondaryButton} shrink-0`}>
                            Remove
                        </button>
                    )}
                </div>
                {problem && <p className="text-xs text-text-primary break-words"><StatusWord status="Not working" /> {problem}</p>}
            </div>
        </SettingsSection>
    );
};

export default WorkspaceSettings;
