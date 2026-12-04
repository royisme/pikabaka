// The first line of a meeting overview that reads as prose, for the list row. Markdown structure
// (headings, list markers, bold, code) is dropped; an overview without a prose line yields ''.
export function summaryLine(overview?: string): string {
    for (const raw of (overview ?? '').split('\n')) {
        const trimmed = raw.trim();
        if (!trimmed || /^#{1,6}(\s|$)/.test(trimmed)) continue;
        const line = trimmed.replace(/^(?:[-*+]+|\d+[.)])\s*/, '').replace(/[*`]/g, '').trim();
        if (line) return line;
    }
    return '';
}
