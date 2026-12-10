import React from 'react';
import { Settings } from 'lucide-react';
import type { Meeting } from '../Launcher';
import TopSearchPill from '../TopSearchPill';
import WindowControls from '../WindowControls';
import { isMac } from '../../utils/platformUtils';

interface LauncherHeaderProps {
    meetings: Meeting[];
    selectedMeeting: Meeting | null;
    onOpenSettings: () => void;
    isMeetingActive: boolean;
    onStartPika: () => void;
    query: string;
    onQueryChange: (query: string) => void;
    onAsk: (query: string) => void;
    onOpenMeetingId: (meetingId: string) => void;
}

const LauncherHeader: React.FC<LauncherHeaderProps> = ({
    meetings,
    selectedMeeting,
    onOpenSettings,
    isMeetingActive,
    onStartPika,
    query,
    onQueryChange,
    onAsk,
    onOpenMeetingId,
}) => (
    <header className="drag-region relative z-sticky flex h-10 w-full shrink-0 select-none items-center justify-between border-b border-border-subtle bg-bg-secondary pl-0">
        {/* The traffic lights sit here on macOS; page navigation lives in the page. */}
        <div className={isMac ? 'w-20 shrink-0' : ''} />

        <TopSearchPill meetings={meetings} query={query} onQueryChange={onQueryChange} filtersList={!selectedMeeting} onAsk={onAsk} onOpenMeeting={onOpenMeetingId} />

        <div className={`no-drag flex shrink-0 items-center gap-2 ${isMac ? 'mr-1' : ''}`}>
            <button
                onClick={onStartPika}
                aria-keyshortcuts="Meta+1"
                className={`flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-on-primary ${isMeetingActive ? 'bg-secondary' : 'bg-primary'}`}
            >
                {isMeetingActive && <span className="h-2 w-2 rounded-full bg-on-primary" />}
                {isMeetingActive ? 'Meeting ongoing' : 'Start Pika'}
            </button>
            <button onClick={onOpenSettings} className="p-2 text-text-secondary transition-colors hover:text-text-primary" aria-label="Open settings">
                <Settings size={18} />
            </button>
            {!isMac && <WindowControls />}
        </div>
    </header>
);

export default LauncherHeader;
