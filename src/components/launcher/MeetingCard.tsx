import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, FileAudio, FileText, MoreHorizontal, RefreshCw, Trash2 } from 'lucide-react';
import { summaryLine } from '../../lib/summaryLine';
import type { Meeting } from '../Launcher';

interface MeetingCardProps {
    meeting: Meeting;
    onOpen: (meeting: Meeting) => void;
    onExport: (meeting: Meeting) => void;
    onDelete: (meeting: Meeting) => void;
    activeMenuId: string | null;
    onMenuToggle: (meetingId: string | null) => void;
    menuEntered: boolean;
    onMenuEnteredChange: (entered: boolean) => void;
    style?: React.CSSProperties;
}

const formatTime = (dateStr: string) => {
    if (dateStr === 'Today') return 'Just now';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return dateStr;
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};

const formatDuration = (duration?: string) => {
    if (!duration) return '00:00';
    if (duration.includes(':')) return duration;
    const minutes = parseInt(duration.replace('min', '').trim(), 10) || 0;
    return `${minutes} min`;
};

const MeetingCard: React.FC<MeetingCardProps> = ({
    meeting,
    onOpen,
    onExport,
    onDelete,
    activeMenuId,
    onMenuToggle,
    menuEntered,
    onMenuEnteredChange,
    style,
}) => {
    const isProcessing = meeting.title === 'Processing...';
    const hasTranscript = Boolean(meeting.transcript?.length);
    const hasSummary = Boolean(meeting.summary?.trim());
    const isMenuOpen = activeMenuId === meeting.id;
    // The list payload keeps the placeholder in `summary`; the real text is the detailed overview.
    const line = summaryLine(meeting.detailedSummary?.overview);
    // The menu is placed under the button that opened it, in a portal: a 56px row must not clip it.
    const [menuAnchor, setMenuAnchor] = useState<DOMRect | null>(null);

    return (
        <div style={style} className="border-b border-border-muted">
            <article
                tabIndex={0}
                role="button"
                aria-label={`Open meeting ${meeting.title}`}
                onClick={() => onOpen(meeting)}
                onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onOpen(meeting);
                    }
                }}
                className="group flex h-full cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-bg-elevated focus:bg-bg-elevated"
            >
                <div className="min-w-0 flex-1">
                    <h4 className={`flex items-center gap-2 truncate text-[15px] font-semibold leading-5 ${isProcessing ? 'italic text-state-info' : 'text-text-primary'}`}>
                        {isProcessing && <RefreshCw size={13} className="shrink-0 animate-spin" />}
                        {meeting.title || 'Untitled meeting'}
                    </h4>
                    <p className="mt-0.5 truncate text-[13px] leading-5 text-text-secondary">
                        <span className="tabular-nums text-text-tertiary">{formatTime(meeting.date)} · {formatDuration(meeting.duration)}</span>
                        {line && <span className="ml-2">{line}</span>}
                    </p>
                </div>

                <div className={`flex shrink-0 items-center gap-1 transition-opacity ${isMenuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'}`}>
                    <span title={hasTranscript ? 'Transcript ready' : 'Transcript unavailable'} className={hasTranscript ? 'text-state-success' : 'text-text-tertiary'}>
                        <FileText size={14} />
                    </span>
                    <span title={hasSummary ? 'AI summary ready' : 'Recording or summary pending'} className={hasSummary ? 'text-accent-primary' : 'text-text-tertiary'}>
                        <FileAudio size={14} />
                    </span>
                    <button
                        type="button"
                        className="rounded-md p-1 text-text-tertiary hover:bg-bg-input hover:text-text-primary"
                        aria-label={`Open actions for ${meeting.title}`}
                        aria-expanded={isMenuOpen}
                        onClick={(event) => {
                            event.stopPropagation();
                            setMenuAnchor(event.currentTarget.getBoundingClientRect());
                            onMenuToggle(isMenuOpen ? null : meeting.id);
                        }}
                    >
                        <MoreHorizontal size={16} />
                    </button>
                </div>
            </article>

            {isMenuOpen && menuAnchor && createPortal(
                <div
                    style={{ position: 'fixed', top: menuAnchor.bottom + 4, right: window.innerWidth - menuAnchor.right }}
                    className="z-dropdown w-32 rounded-lg border border-border-muted bg-bg-elevated p-1 shadow-xl"
                    onClick={(event) => event.stopPropagation()}
                    onMouseEnter={() => onMenuEnteredChange(true)}
                    onMouseLeave={() => {
                        if (menuEntered) onMenuToggle(null);
                    }}
                >
                    <button
                        type="button"
                        className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-xs text-text-primary transition-colors hover:bg-bg-input"
                        onClick={() => onExport(meeting)}
                    >
                        <Download size={13} />
                        Export
                    </button>
                    <button
                        type="button"
                        className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-xs text-state-danger transition-colors hover:bg-state-danger-soft"
                        onClick={() => onDelete(meeting)}
                    >
                        <Trash2 size={13} />
                        Delete
                    </button>
                </div>,
                document.body,
            )}
        </div>
    );
};

export default MeetingCard;
