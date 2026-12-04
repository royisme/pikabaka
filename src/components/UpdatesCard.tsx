import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import packageJson from '../../package.json';
import { useMainEvent } from '../hooks/useMainEvent';
import { describeUpdateError } from '../lib/updateError';
import { primaryButton, secondaryButton } from './settings/buttonStyles';
import { SettingsRow, SettingsSection, Switch } from './settings/controls';

const SUPPORT_URL = 'https://buymeacoffee.com/royisme';

type UpdateStatus =
    | { kind: 'idle' | 'checking' | 'uptodate' }
    | { kind: 'downloading'; version: string; percent?: number }
    | { kind: 'ready'; version: string }
    | { kind: 'error'; message: string };

function relativeTime(timestamp: number, now: number): string {
    const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
    if (seconds < 10) return 'just now';
    if (seconds < 60) return `${seconds} sec ago`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)} hr ago`;
    const days = Math.floor(seconds / 86400);
    return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

export const UpdatesCard: React.FC = () => {
    const [eventStatus, setEventStatus] = useState<UpdateStatus | null>(null);
    const [checkedAt, setCheckedAt] = useState<number | null>(null);
    const [autoCheckDraft, setAutoCheckDraft] = useState<boolean>();
    const [now, setNow] = useState(Date.now);
    const { data, error } = useQuery({ queryKey: ['update-state'], queryFn: () => window.electronAPI.getUpdateState(), gcTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false });

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), 30000);
        return () => clearInterval(timer);
    }, []);

    useMainEvent<void>(window.electronAPI.onUpdateChecking, () => setEventStatus({ kind: 'checking' }));
    useMainEvent(window.electronAPI.onUpdateAvailable, (info: { version: string }) => {
        setEventStatus({ kind: 'downloading', version: info.version });
        setCheckedAt(Date.now());
        setNow(Date.now());
    });
    useMainEvent(window.electronAPI.onDownloadProgress, (progress: { percent: number }) => {
        if (status.kind === 'downloading') {
            setEventStatus({ ...status, percent: progress.percent });
        }
    });
    useMainEvent(window.electronAPI.onUpdateDownloaded, (info: { version: string }) => {
        setEventStatus({ kind: 'ready', version: info.version });
    });
    useMainEvent(window.electronAPI.onUpdateNotAvailable, () => {
        setEventStatus({ kind: 'uptodate' });
        setCheckedAt(Date.now());
        setNow(Date.now());
    });
    useMainEvent(window.electronAPI.onUpdateError, (message: string) => {
        setEventStatus({ kind: 'error', message });
    });

    const status: UpdateStatus = eventStatus ?? (error
        ? { kind: 'error', message: error instanceof Error ? error.message : String(error) }
        : data?.downloadedVersion ? { kind: 'ready', version: data.downloadedVersion }
        : data?.availableVersion ? { kind: 'downloading', version: data.availableVersion }
        : data?.checking ? { kind: 'checking' }
        : data?.lastCheckedAt ? { kind: 'uptodate' }
        : { kind: 'idle' });
    const autoCheck = autoCheckDraft ?? data?.autoCheck ?? true;
    const lastCheckedAt = checkedAt ?? data?.lastCheckedAt;
    const busy = status.kind === 'checking' || status.kind === 'downloading';
    const ready = status.kind === 'ready';
    const statusText = status.kind === 'checking' ? 'Checking for updates'
        : status.kind === 'uptodate' ? 'Up to date'
        : status.kind === 'downloading' ? `Downloading version ${status.version}${status.percent === undefined ? '' : ` · ${Math.round(status.percent)}%`}`
        : status.kind === 'ready' ? `Version ${status.version} is ready to install`
        : status.kind === 'error' ? describeUpdateError(status.message).summary
        : 'Not checked yet';
    const errorDetail = status.kind === 'error' ? describeUpdateError(status.message).detail : null;
    const actionLabel = ready ? 'Restart & Install' : status.kind === 'checking' ? 'Checking…' : status.kind === 'downloading' ? 'Downloading…' : 'Check for Updates';

    const showError = (error: unknown) => {
        setEventStatus({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    };

    const handleAction = async () => {
        try {
            if (ready) {
                await window.electronAPI.restartAndInstall();
            } else {
                setEventStatus({ kind: 'checking' });
                await window.electronAPI.checkForUpdates();
            }
        } catch (error) {
            showError(error);
        }
    };

    const toggleAutoCheck = async () => {
        const next = !autoCheck;
        setAutoCheckDraft(next);
        try {
            await window.electronAPI.setAutoCheckUpdates(next);
        } catch (error) {
            showError(error);
        }
    };

    return (
        <SettingsSection>
            <SettingsRow
                label={`Pika v${packageJson.version}`}
                description={
                    <div role="status" className="space-y-0.5">
                        <p className={status.kind === 'error' ? 'text-text-primary' : undefined}>{status.kind === 'error' && <span aria-hidden="true">✕ </span>}{statusText}</p>
                        {errorDetail && (
                            <p className="text-[11px] text-text-tertiary truncate" title={status.kind === 'error' ? status.message : undefined}>{errorDetail}</p>
                        )}
                        <p className="text-[11px] text-text-tertiary">Last checked: {lastCheckedAt == null ? 'Never' : relativeTime(lastCheckedAt, now)}</p>
                    </div>
                }
            >
                <button
                    type="button"
                    onClick={handleAction}
                    disabled={busy}
                    className={ready ? primaryButton : secondaryButton}
                >
                    {actionLabel}
                </button>
                <button type="button" onClick={() => void window.electronAPI.openExternal(SUPPORT_URL)} className="rounded text-xs text-text-secondary hover:text-text-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-primary">
                    Support Pika
                </button>
            </SettingsRow>
            <SettingsRow label="Automatically check for updates">
                <Switch label="Automatically check for updates" checked={autoCheck} onChange={toggleAutoCheck} />
            </SettingsRow>
        </SettingsSection>
    );
};
