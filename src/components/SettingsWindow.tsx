import React, { useEffect, useState } from 'react';
import { BookOpen, FlaskConical, Keyboard, Languages, Mic, Plug, Settings } from 'lucide-react';
import { useMainEvent } from '../hooks/useMainEvent';
import { AIProvidersSettings } from './settings/AIProvidersSettings';
import KnowledgeSettings from './settings/KnowledgeSettings';
import ProviderSetupSettings from './settings/ProviderSetupSettings';
import { ProviderNavigation } from './settings/ConnectionModelPicker';
import { useGeneralSettings, renderGeneralSettings } from './settings/GeneralSettings';
import { useAudioSettings, renderAudioSettings, renderTranslationSettings } from './settings/AudioSettings';
import { useShortcutsSettings, renderShortcutsSettings } from './settings/ShortcutsSettings';

// The toolbar panes, in order. Opening the window on a section names a pane by its id.
const PANES = [
    { id: 'general', label: 'General', Icon: Settings },
    { id: 'audio', label: 'Audio', Icon: Mic },
    { id: 'translation', label: 'Translation', Icon: Languages },
    { id: 'models', label: 'Models', Icon: FlaskConical },
    { id: 'providers', label: 'Connections', Icon: Plug },
    { id: 'shortcuts', label: 'Shortcuts', Icon: Keyboard },
    { id: 'knowledge', label: 'Knowledge', Icon: BookOpen },
] as const;

type Target = { pane: string; detail?: string };

/** 'audio:interpreting' opens Audio at that section, 'providers:<id>' opens that connection's editor; an unknown pane opens General. */
function parseSection(section: string): Target {
    const [pane, ...rest] = section.split(':');
    return { pane: PANES.some((candidate) => candidate.id === pane) ? pane : 'general', detail: rest.join(':') || undefined };
}

const SettingsWindow: React.FC<{ initialSection: string }> = ({ initialSection }) => {
    const [target, setTarget] = useState(() => parseSection(initialSection));
    const activeTab = target.pane;
    const providerEditorId = activeTab === 'providers' ? target.detail : undefined;
    const showProviders = (id?: string) => setTarget({ pane: 'providers', detail: id });

    // A later "Fix audio" or deep link reaches the open window as an event.
    useMainEvent(window.electronAPI?.onOpenSettingsSection, ({ section }) => setTarget(parseSection(section)));

    // The window title follows the pane. `audio:interpreting` lands on the section with that id.
    useEffect(() => {
        document.title = PANES.find((pane) => pane.id === activeTab)?.label ?? 'Settings';
        if (activeTab === 'audio' && target.detail) requestAnimationFrame(() => document.getElementById(`${target.detail}-settings`)?.scrollIntoView({ block: 'start' }));
    }, [target, activeTab]);

    // Each pane owns its own state and handlers; they run here, unconditionally, so the pane a visit
    // starts on does not change what is held or when it loads. The window exists only while it is open.
    const general = useGeneralSettings(true);
    const audio = useAudioSettings({ isOpen: true, isActive: activeTab === 'audio' });
    const shortcuts = useShortcutsSettings();

    return (
        <ProviderNavigation.Provider value={{ editorId: providerEditorId, open: showProviders }}>
            <div className="flex h-full min-h-0 w-full flex-col bg-bg-main">
                <nav className="flex shrink-0 justify-center gap-1 border-b border-outline-variant bg-bg-sidebar px-3 py-2" aria-label="Settings panes">
                    {PANES.map(({ id, label, Icon }) => (
                        <button
                            key={id}
                            type="button"
                            onClick={() => setTarget({ pane: id })}
                            aria-current={activeTab === id ? 'page' : undefined}
                            className={`flex w-[84px] flex-col items-center gap-1 rounded-lg py-1.5 text-[11px] font-medium transition-colors ${activeTab === id ? 'bg-bg-item-active text-text-primary' : 'text-text-secondary hover:text-text-primary hover:bg-bg-item-active/50'}`}
                        >
                            <Icon size={20} className="shrink-0" />
                            {label}
                        </button>
                    ))}
                </nav>
                <div className="flex-1 overflow-y-auto p-8">
                    {activeTab === 'general' && renderGeneralSettings(general)}
                    {activeTab === 'audio' && renderAudioSettings(audio, () => showProviders())}
                    {activeTab === 'translation' && renderTranslationSettings(audio)}
                    {activeTab === 'models' && <AIProvidersSettings onOpenProviders={() => showProviders()} />}
                    {activeTab === 'providers' && <ProviderSetupSettings key={providerEditorId ?? 'list'} onOpenModels={() => setTarget({ pane: 'models' })} />}
                    {activeTab === 'shortcuts' && renderShortcutsSettings(shortcuts)}
                    {activeTab === 'knowledge' && (
                        <KnowledgeSettings onClose={() => { void window.electronAPI.showLauncherAlongside(); window.close(); }} />
                    )}
                </div>
            </div>
        </ProviderNavigation.Provider>
    );
};

export default SettingsWindow;
