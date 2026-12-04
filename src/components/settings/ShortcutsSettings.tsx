import { useState } from 'react';
import { ChevronRight, RotateCcw } from 'lucide-react';
import { useShortcuts } from '../../hooks/useShortcuts';
import { KeyRecorder } from '../ui/KeyRecorder';
import { secondaryButton } from './buttonStyles';
import { SettingsSection } from './controls';

/**
 * The "Shortcuts" tab: its state and handlers run in the settings overlay's own render
 * (the shell calls the hook unconditionally, in the same order every time); below only draws them.
 */

export function useShortcutsSettings() {
    const [showMoreShortcuts, setShowMoreShortcuts] = useState<boolean>(false);
    const { shortcuts, updateShortcut, resetShortcuts } = useShortcuts();

    return { shortcuts, updateShortcut, resetShortcuts, showMoreShortcuts, setShowMoreShortcuts };
}

export function renderShortcutsSettings(state: ReturnType<typeof useShortcutsSettings>) {
    const { shortcuts, updateShortcut, resetShortcuts, showMoreShortcuts, setShowMoreShortcuts } = state;

    // The grid keeps a recorder's message (which spans both columns) under its row.
    const rows = (items: ReadonlyArray<{ id: Parameters<typeof updateShortcut>[0]; label: string }>) => items.map((item) => (
        <div key={item.id} className="grid min-h-11 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-3.5 py-1.5">
            <span className="text-[13px] font-medium text-text-primary">{item.label}</span>
            <KeyRecorder
                actionId={item.id}
                label={item.label}
                currentKeys={shortcuts[item.id]}
                onSave={(keys) => updateShortcut(item.id, keys)}
            />
        </div>
    ));

    return (
        <div className="space-y-5 animated fadeIn select-text pb-4">
            <div className="flex items-center justify-between gap-4">
                <p className="text-xs text-text-secondary">Customize how you trigger Pika.</p>
                <button
                    onClick={resetShortcuts}
                    className={`${secondaryButton} flex items-center gap-2 whitespace-nowrap`}
                >
                    <RotateCcw size={13} strokeWidth={2.5} />
                    Restore defaults
                </button>
            </div>

            <SettingsSection title="Shortcuts">
                {rows([
                    { id: 'toggleVisibility', label: 'Show or hide Pika' },
                    { id: 'toggleMousePassthrough', label: 'Toggle click-through' },
                    { id: 'reply', label: 'Reply' },
                    { id: 'selectiveScreenshot', label: 'Capture Selected Area' },
                    { id: 'toggleTranslation', label: 'Turn translation on or off' },
                    { id: 'resetCancel', label: 'Stop generation' },
                ])}
            </SettingsSection>

            <SettingsSection>
                <button
                    type="button"
                    aria-expanded={showMoreShortcuts}
                    onClick={() => setShowMoreShortcuts(!showMoreShortcuts)}
                    className="flex min-h-11 w-full items-center justify-between px-3.5 text-left text-[13px] font-medium text-text-primary"
                >
                    <span className="flex items-center gap-2">
                        <ChevronRight size={15} className={`transition-transform ${showMoreShortcuts ? 'rotate-90' : ''}`} />
                        More shortcuts
                    </span>
                    <span className="text-[11px] text-text-secondary">5</span>
                </button>
                {showMoreShortcuts && rows([
                    { id: 'toggleOriginal', label: 'Show or hide the original text' },
                    { id: 'moveWindowUp', label: 'Move window up' },
                    { id: 'moveWindowDown', label: 'Move window down' },
                    { id: 'moveWindowLeft', label: 'Move window left' },
                    { id: 'moveWindowRight', label: 'Move window right' },
                ])}
            </SettingsSection>
        </div>
    );
}
