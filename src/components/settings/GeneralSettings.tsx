import React, { useState, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMainEvent } from '../../hooks/useMainEvent';
import { useLocalStorageValue } from '../../hooks/useLocalStorageValue';
import { useResolvedTheme } from '../../hooks/useResolvedTheme';
import { UpdatesCard } from '../UpdatesCard';
import { primaryButton, selectClass } from './buttonStyles';
import { SettingsRow, SettingsSection, StatusWord, Switch } from './controls';
import {
    clampOverlayOpacity,
    OVERLAY_OPACITY_MIN,
    getDefaultOverlayOpacity,
} from '../../lib/overlayAppearance';

/**
 * The "General" pane: its state, effects and handlers run in the Settings window's own render
 * (the shell calls the hook unconditionally, in the same order every time); below only draws them.
 */

export function useGeneralSettings(isOpen: boolean) {
    const queryClient = useQueryClient();

    // General Settings (queries + main event subscriptions)
    const { data: isUndetectable = false } = useQuery<boolean>({ queryKey: ['undetectable'], queryFn: () => window.electronAPI?.getUndetectable?.() ?? Promise.resolve(false), enabled: isOpen && !!window.electronAPI?.getUndetectable });
    useMainEvent(window.electronAPI?.onUndetectableChanged, (newState: boolean) => {
        queryClient.setQueryData(['undetectable'], newState);
    });

    const { data: isMousePassthrough = false } = useQuery<boolean>({ queryKey: ['overlay-mouse-passthrough'], queryFn: () => window.electronAPI?.getOverlayMousePassthrough?.() ?? Promise.resolve(false), enabled: isOpen && !!window.electronAPI?.getOverlayMousePassthrough });
    useMainEvent(window.electronAPI?.onOverlayMousePassthroughChanged, (enabled: boolean) => {
        queryClient.setQueryData(['overlay-mouse-passthrough'], enabled);
    });

    const { data: openOnLogin = false } = useQuery<boolean>({ queryKey: ['settings', 'open-at-login'], queryFn: () => window.electronAPI?.getOpenAtLogin?.() ?? Promise.resolve(false), enabled: isOpen && !!window.electronAPI?.getOpenAtLogin });

    const { data: themeMode = 'system' } = useQuery<'system' | 'light' | 'dark'>({ queryKey: ['settings', 'theme-mode'], queryFn: async () => {
            const res = await window.electronAPI?.getThemeMode?.();
            return (res?.mode as 'system' | 'light' | 'dark') ?? 'system';
        }, enabled: isOpen && !!window.electronAPI?.getThemeMode });

    const { data: verboseLogging = false } = useQuery<boolean>({ queryKey: ['settings', 'verbose-logging'], queryFn: () => window.electronAPI?.getVerboseLogging?.() ?? Promise.resolve(false), enabled: isOpen && !!window.electronAPI?.getVerboseLogging });

    const { data: permissionStatus = null } = useQuery<{ microphone: string; screen: string } | null>({ queryKey: ['settings', 'permission-status'], queryFn: () => window.electronAPI?.getPermissionStatus?.() ?? Promise.resolve(null), enabled: isOpen && !!window.electronAPI?.getPermissionStatus });

    const [storedTranscript, setStoredTranscript] = useLocalStorageValue('pika_them_transcript');
    const showTranscript = storedTranscript !== 'false';

    // Overlay Opacity state
    const [overlayOpacity, setOverlayOpacity] = useState<number>(() => {
        const stored = localStorage.getItem('pika_overlay_opacity');
        const parsed = stored ? parseFloat(stored) : NaN;
        // Treat missing value or the old default (0.65) as "not user-set"
        const isUserSet = Number.isFinite(parsed) && parsed !== getDefaultOverlayOpacity();
        return isUserSet ? clampOverlayOpacity(parsed) : getDefaultOverlayOpacity();
    });

    // When the theme changes and the user hasn't saved a custom value, reset to theme-aware default
    const resolvedTheme = useResolvedTheme();
    const [prevTheme, setPrevTheme] = useState(resolvedTheme);
    if (resolvedTheme !== prevTheme) {
        setPrevTheme(resolvedTheme);
        const stored = localStorage.getItem('pika_overlay_opacity');
        const parsed = stored ? parseFloat(stored) : NaN;
        const isUserSet = Number.isFinite(parsed) && parsed !== getDefaultOverlayOpacity();
        if (!isUserSet) {
            const next = getDefaultOverlayOpacity();
            setOverlayOpacity(next);
        }
    }

    const handleOpacityChange = (val: number) => {
        setOverlayOpacity(val);
        // Keep the live meeting overlay in sync while the slider moves.
        window.electronAPI?.setOverlayOpacity?.(val);
    };

    useEffect(() => {
        // Debounce storage writes; handleOpacityChange sends live IPC updates.
        const timeoutId = setTimeout(() => {
            localStorage.setItem('pika_overlay_opacity', String(overlayOpacity));
        }, 150);
        return () => clearTimeout(timeoutId);
    }, [overlayOpacity]);

    // Theme Handlers
    const handleSetTheme = async (mode: 'system' | 'light' | 'dark') => {
        queryClient.setQueryData(['settings', 'theme-mode'], mode);
        if (window.electronAPI?.setThemeMode) {
            await window.electronAPI.setThemeMode(mode);
        }
    };

    return {
        isUndetectable,
        isMousePassthrough,
        openOnLogin,
        themeMode,
        verboseLogging,
        permissionStatus,
        queryClient,
        storedTranscript,
        setStoredTranscript,
        showTranscript,
        overlayOpacity,
        handleOpacityChange,
        handleSetTheme,
    };
}

export function renderGeneralSettings(state: ReturnType<typeof useGeneralSettings>) {
    const {
        isUndetectable,
        isMousePassthrough,
        openOnLogin,
        themeMode,
        verboseLogging,
        permissionStatus,
        queryClient,
        setStoredTranscript,
        showTranscript,
        overlayOpacity,
        handleOpacityChange,
        handleSetTheme,
    } = state;

    return (
        <div className="space-y-5 animated fadeIn pb-10">
            {permissionStatus && (
                <SettingsSection title="Ready for a meeting">
                    {([
                        { key: 'microphone' as const, label: 'Microphone', description: 'Hears what you say.' },
                        { key: 'screen' as const, label: 'Screen recording', description: 'Lets Pika capture screenshots of your screen.' },
                    ]).map(({ key, label, description }) => {
                        const granted = permissionStatus[key] === 'granted';
                        return (
                            <SettingsRow key={key} label={label} description={description}>
                                <StatusWord status={granted ? 'Ready' : 'Not allowed'} />
                                {!granted && (
                                    <button type="button" aria-label={`Allow ${label}`} onClick={() => window.electronAPI?.openPrivacySettings(key)} className={primaryButton}>
                                        Allow…
                                    </button>
                                )}
                            </SettingsRow>
                        );
                    })}
                </SettingsSection>
            )}

            <SettingsSection title="Overlay">
                <SettingsRow
                    label="Hide from screen share"
                    description="Asks macOS and Windows to keep Pika's windows out of screen sharing and recording. Not guaranteed: macOS apps that record with ScreenCaptureKit can still capture them. Not supported on Linux."
                >
                    <Switch
                        label="Hide from screen share"
                        checked={isUndetectable}
                        onChange={(next) => {
                            queryClient.setQueryData(['undetectable'], next);
                            window.electronAPI?.setUndetectable(next);
                        }}
                    />
                </SettingsRow>
                <SettingsRow label="Click-through" description="Overlay stays visible but lets all mouse clicks pass through to the app beneath.">
                    <Switch
                        label="Click-through"
                        checked={isMousePassthrough}
                        onChange={(next) => {
                            queryClient.setQueryData(['overlay-mouse-passthrough'], next);
                            window.electronAPI?.setOverlayMousePassthrough(next);
                        }}
                    />
                </SettingsRow>
                <SettingsRow label="Overlay opacity" description={<span id="overlay-opacity-description">Lowering this makes the panel only slightly more transparent; an opacity floor keeps text behind it hidden.</span>}>
                    <input
                        id="overlay-opacity"
                        aria-label="Overlay opacity"
                        aria-describedby="overlay-opacity-description"
                        type="range"
                        min={OVERLAY_OPACITY_MIN}
                        max={1.0}
                        step={0.01}
                        value={overlayOpacity}
                        onChange={(e) => handleOpacityChange(parseFloat(e.target.value))}
                        className="w-40 h-1.5 rounded-full appearance-none bg-border-muted accent-accent-primary"
                        style={{ WebkitAppearance: 'none' } as React.CSSProperties}
                    />
                    <span className="w-10 text-right text-xs font-medium text-text-primary tabular-nums">{Math.round(overlayOpacity * 100)}%</span>
                </SettingsRow>
                <SettingsRow label="Live transcript" description="Show the live transcript for both the other party and you.">
                    <Switch label="Live transcript" checked={showTranscript} onChange={(next) => setStoredTranscript(next ? 'true' : 'false')} />
                </SettingsRow>
                <SettingsRow label="Theme" description="How Pika looks on your device.">
                    <select
                        aria-label="Theme"
                        value={themeMode}
                        onChange={(e) => handleSetTheme(e.target.value as 'system' | 'light' | 'dark')}
                        className={selectClass}
                    >
                        <option value="system">System</option>
                        <option value="light">Light</option>
                        <option value="dark">Dark</option>
                    </select>
                </SettingsRow>
            </SettingsSection>

            <SettingsSection title="Startup">
                <SettingsRow label="Open Pika when you log in">
                    <Switch
                        label="Open Pika when you log in"
                        checked={openOnLogin}
                        onChange={(next) => {
                            queryClient.setQueryData(['settings', 'open-at-login'], next);
                            window.electronAPI?.setOpenAtLogin(next);
                        }}
                    />
                </SettingsRow>
                <SettingsRow label="Verbose debug logging" description="Print detailed audio, STT, and pipeline diagnostics to the terminal.">
                    <Switch
                        label="Verbose debug logging"
                        checked={verboseLogging}
                        onChange={(next) => {
                            queryClient.setQueryData(['settings', 'verbose-logging'], next);
                            window.electronAPI?.setVerboseLogging?.(next);
                        }}
                    />
                </SettingsRow>
            </SettingsSection>

            <UpdatesCard />
        </div>
    );
}
