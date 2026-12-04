import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { List } from 'react-window';
import type { Meeting } from '../Launcher';
import MeetingCard from './MeetingCard';

export type BucketLabel = 'Today' | 'Yesterday' | 'This Week' | 'This Month' | 'Earlier';

interface MeetingBucketProps {
    label: BucketLabel;
    meetings: Meeting[];
    defaultExpanded: boolean;
    virtualized?: boolean;
    onOpenMeeting: (meeting: Meeting) => void;
    onExportMeeting: (meeting: Meeting) => void;
    onDeleteMeeting: (meeting: Meeting) => void;
    activeMenuId: string | null;
    onMenuToggle: (meetingId: string | null) => void;
    menuEntered: boolean;
    onMenuEnteredChange: (entered: boolean) => void;
}

interface VirtualRowProps {
    meetings: Meeting[];
    onOpenMeeting: (meeting: Meeting) => void;
    onExportMeeting: (meeting: Meeting) => void;
    onDeleteMeeting: (meeting: Meeting) => void;
    activeMenuId: string | null;
    onMenuToggle: (meetingId: string | null) => void;
    menuEntered: boolean;
    onMenuEnteredChange: (entered: boolean) => void;
}

const ROW_HEIGHT = 56;
const MAX_VIRTUAL_HEIGHT = 280;

const VirtualMeetingRow = ({
    index,
    style,
    meetings,
    onOpenMeeting,
    onExportMeeting,
    onDeleteMeeting,
    activeMenuId,
    onMenuToggle,
    menuEntered,
    onMenuEnteredChange,
}: VirtualRowProps & { index: number; style: React.CSSProperties; ariaAttributes?: unknown }): React.ReactElement | null => (
    <MeetingCard
        meeting={meetings[index]}
        style={style}
        onOpen={onOpenMeeting}
        onExport={onExportMeeting}
        onDelete={onDeleteMeeting}
        activeMenuId={activeMenuId}
        onMenuToggle={onMenuToggle}
        menuEntered={menuEntered}
        onMenuEnteredChange={onMenuEnteredChange}
    />
);

const MeetingBucket: React.FC<MeetingBucketProps> = ({
    label,
    meetings,
    defaultExpanded,
    virtualized = false,
    onOpenMeeting,
    onExportMeeting,
    onDeleteMeeting,
    activeMenuId,
    onMenuToggle,
    menuEntered,
    onMenuEnteredChange,
}) => {
    const [isExpanded, setIsExpanded] = useState(defaultExpanded);

    if (meetings.length === 0) return null;

    const listHeight = Math.min(meetings.length * ROW_HEIGHT, MAX_VIRTUAL_HEIGHT);

    return (
        <section>
            <button
                type="button"
                onClick={() => setIsExpanded((value) => !value)}
                className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs font-semibold text-text-tertiary hover:text-text-secondary"
                aria-expanded={isExpanded}
            >
                <span>{label}</span>
                <span>{meetings.length}</span>
                <ChevronDown size={12} className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
            </button>

            <AnimatePresence initial={false}>
                {isExpanded && (
                    <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.18, ease: 'easeOut' }}
                        className="overflow-hidden"
                    >
                        {virtualized ? (
                            <List<VirtualRowProps>
                                className="custom-scrollbar"
                                rowComponent={VirtualMeetingRow}
                                rowCount={meetings.length}
                                rowHeight={ROW_HEIGHT}
                                rowProps={{
                                    meetings,
                                    onOpenMeeting,
                                    onExportMeeting,
                                    onDeleteMeeting,
                                    activeMenuId,
                                    onMenuToggle,
                                    menuEntered,
                                    onMenuEnteredChange,
                                }}
                                overscanCount={3}
                                style={{ height: listHeight }}
                            />
                        ) : (
                            meetings.map((meeting) => (
                                <MeetingCard
                                    key={meeting.id}
                                    meeting={meeting}
                                    onOpen={onOpenMeeting}
                                    onExport={onExportMeeting}
                                    onDelete={onDeleteMeeting}
                                    activeMenuId={activeMenuId}
                                    onMenuToggle={onMenuToggle}
                                    menuEntered={menuEntered}
                                    onMenuEnteredChange={onMenuEnteredChange}
                                />
                            ))
                        )}
                    </motion.div>
                )}
            </AnimatePresence>
        </section>
    );
};

export default MeetingBucket;
