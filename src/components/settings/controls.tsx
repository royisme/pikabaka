import React from 'react';

/**
 * The small control set of the settings panes: a section of rows, a row, a switch and a status word.
 * Buttons, the select and the text field are the class strings in `buttonStyles.ts`. Every control is
 * stateless: what it shows comes from its props and every change goes out through a callback.
 */

/** A small heading over a group of rows set apart by hairlines. The title is optional for a group that needs none. */
export const SettingsSection: React.FC<{ title?: string; children: React.ReactNode }> = ({ title, children }) => (
    <section className="space-y-1.5">
        {title && <h3 className="px-1 text-xs font-semibold text-text-secondary">{title}</h3>}
        <div className="divide-y divide-outline-variant rounded-lg border border-outline-variant bg-bg-card">{children}</div>
    </section>
);

/** A label with an optional description under it, and the control at the right. */
export const SettingsRow: React.FC<{ label: string; description?: React.ReactNode; children?: React.ReactNode }> = ({ label, description, children }) => (
    <div className="flex min-h-11 items-center justify-between gap-4 px-3.5 py-1.5">
        <div className="min-w-0">
            <div className="break-words text-[13px] font-medium text-text-primary">{label}</div>
            {description && <div className="mt-0.5 text-xs leading-snug text-text-secondary">{description}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
);

/** The one on/off control. The label is its accessible name; the row's visible label says the same. */
export const Switch: React.FC<{ checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }> = ({ checked, onChange, label, disabled }) => (
    <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors disabled:opacity-50 ${checked ? 'bg-primary' : 'bg-bg-toggle-switch'}`}
    >
        <span className={`absolute left-0.5 top-0.5 h-[18px] w-[18px] rounded-full bg-on-primary shadow-sm transition-transform ${checked ? 'translate-x-4' : ''}`} />
    </button>
);

const statusTone = {
    'Ready': 'text-state-success-strong',
    'Not allowed': 'text-state-warning-strong',
    'Not set up': 'text-state-warning-strong',
    'Not working': 'text-state-danger-strong',
} as const;

/** One of four fixed words for where a thing stands; the dot repeats it, the words carry the meaning. */
export const StatusWord: React.FC<{ status: keyof typeof statusTone }> = ({ status }) => (
    <span className={`inline-flex items-center gap-1.5 text-[13px] font-medium ${statusTone[status]}`}>
        <span aria-hidden="true" className="h-2 w-2 rounded-full bg-current" />
        {status}
    </span>
);
