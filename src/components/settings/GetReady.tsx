import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getReadyLine, getReadyRows } from '../../lib/getReady';
import { primaryButton, secondaryButton } from './buttonStyles';
import { SettingsRow, SettingsSection, StatusWord } from './controls';
import { speechServices } from './SpeechProvidersSettings';

/** Reads the four rows from what the app already knows: permissions, saved speech and model choices, the last speech error. */
function useGetReadyRows() {
    // The query keys are the ones the Audio and Models panes use, so a change there is picked up here.
    const { data: permissions } = useQuery({ queryKey: ['settings', 'permission-status'], queryFn: () => window.electronAPI.getPermissionStatus() });
    const { data: credentials } = useQuery({ queryKey: ['speech-credentials'], queryFn: () => window.electronAPI.getStoredCredentials() });
    const { data: audioStatus } = useQuery({ queryKey: ['get-ready', 'speech-error'], queryFn: () => window.electronAPI.getNativeAudioStatus() });
    const { data: answers } = useQuery({ queryKey: ['chat-model'], queryFn: () => window.electronAPI.chatModelGet() });
    return getReadyRows({
        permissions,
        speech: credentials && {
            configured: !!speechServices.find((service) => service.id === credentials.sttProvider)?.configured(credentials),
            anyConfigured: speechServices.some((service) => service.configured(credentials)),
        },
        speechError: audioStatus?.lastSpeechError,
        answers,
    });
}

/** The General pane's "Get Ready" section: one row per thing a meeting needs, with its status and at most one button. */
export const GetReady: React.FC = () => {
    const rows = useGetReadyRows();
    return (
        <SettingsSection title="Get Ready">
            {rows.map(({ key, label, why, status, detail, action }) => (
                <SettingsRow
                    key={key}
                    label={label}
                    description={<>{why}{detail && <span className="mt-0.5 block break-words text-text-primary [overflow-wrap:anywhere]">{detail}</span>}</>}
                >
                    {status && <StatusWord status={status} />}
                    {action && (
                        <button
                            type="button"
                            aria-label={'permission' in action ? `Allow ${label}` : action.label}
                            onClick={() => { void ('permission' in action ? window.electronAPI.openPrivacySettings(action.permission) : window.electronAPI.openSettingsSection(action.section)); }}
                            className={'permission' in action ? primaryButton : secondaryButton}
                        >
                            {action.label}
                        </button>
                    )}
                </SettingsRow>
            ))}
        </SettingsSection>
    );
};

/** The launcher's quiet line under the title: how many things are left to set up, and the way to the General pane. Nothing when all are ready. */
export const GetReadyLine: React.FC<{ onOpen: () => void }> = ({ onOpen }) => {
    const line = getReadyLine(useGetReadyRows());
    if (!line) return null;
    return (
        <p className="mt-1 flex flex-wrap items-center gap-x-3 text-xs text-text-secondary">
            {line}
            <button type="button" onClick={onOpen} className="text-xs text-primary hover:underline">Get Ready…</button>
        </p>
    );
};
