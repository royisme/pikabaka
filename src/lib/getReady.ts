/**
 * Get Ready: where each thing a meeting needs stands, from what the app already knows. A row shows a status word
 * only for a state that was read; one that was not read yet says so and shows no word.
 */

export type ReadyStatus = 'Ready' | 'Not allowed' | 'Not set up' | 'Not working';

export type ReadyInput = {
    permissions?: { microphone: string; screen: string };
    /** `configured`: the chosen speech service has its key or file; `anyConfigured`: at least one service has. */
    speech?: { configured: boolean; anyConfigured: boolean };
    /** The last error a speech service reported in this app run; empty when none. */
    speechError?: string | null;
    answers?: { connectionId: string; model: string };
};

export type ReadyRow = {
    key: 'microphone' | 'screen' | 'speech' | 'answers';
    label: string;
    /** Why a meeting needs it. */
    why: string;
    status?: ReadyStatus;
    /** What is known in words when it is not a plain status: a real error, or that nothing was read. */
    detail?: string;
    /** The one button: allow a permission, or open a settings pane. */
    action?: { label: string; permission: 'microphone' | 'screen' } | { label: string; section: 'audio' | 'providers' | 'models' };
};

const NOT_READ = 'Not checked yet.';

function permissionRow(key: 'microphone' | 'screen', label: string, why: string, state?: string): ReadyRow {
    if (state === undefined) return { key, label, why, detail: NOT_READ };
    if (state === 'unknown') return { key, label, why, detail: 'The system did not report this permission.' };
    if (state === 'granted') return { key, label, why, status: 'Ready' };
    return { key, label, why, status: 'Not allowed', action: { label: 'Allow…', permission: key } };
}

export function getReadyRows({ permissions, speech, speechError, answers }: ReadyInput): ReadyRow[] {
    const speechBase = { key: 'speech', label: 'Speech recognition', why: 'Turns the call into text. Needs one speech service and its key.' } as const;
    const speechRow: ReadyRow = !speech ? { ...speechBase, detail: NOT_READ }
        : !speech.configured ? { ...speechBase, status: 'Not set up', action: speech.anyConfigured ? { label: 'Open Audio', section: 'audio' } : { label: 'Open Connections', section: 'providers' } }
        : speechError ? { ...speechBase, status: 'Not working', detail: speechError, action: { label: 'Open Audio', section: 'audio' } }
        : { ...speechBase, status: 'Ready' };
    const answersBase = { key: 'answers', label: 'Answers', why: 'Writes the answers you read in the overlay. Needs a quick answers model.' } as const;
    const answersRow: ReadyRow = !answers ? { ...answersBase, detail: NOT_READ }
        : !answers.connectionId || !answers.model.trim() ? { ...answersBase, status: 'Not set up', action: { label: 'Open Models', section: 'models' } }
        : { ...answersBase, status: 'Ready' };
    return [
        permissionRow('microphone', 'Microphone', 'Hears what you say.', permissions?.microphone),
        permissionRow('screen', 'Screen recording', 'Lets Pika capture screenshots of your screen.', permissions?.screen),
        speechRow,
        answersRow,
    ];
}

/** The launcher's one quiet line: how many rows are known not to be ready; null when none is. */
export function getReadyLine(rows: ReadyRow[]): string | null {
    const count = rows.filter((row) => row.status && row.status !== 'Ready').length;
    return count === 0 ? null : `${count} ${count === 1 ? 'thing' : 'things'} to set up before a meeting`;
}
