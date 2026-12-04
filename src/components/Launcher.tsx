import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle, DownloadCloud } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import MeetingDetails from './MeetingDetails';
import GlobalChatOverlay from './GlobalChatOverlay';
import LauncherHeader from './launcher/LauncherHeader';
import { GetReadyLine } from './settings/GetReady';
import MeetingHistorySection from './launcher/MeetingHistorySection';
import { TimeFilters, ResultsLine, type TimeFilter } from './launcher/SearchToolbar';
import { generateMeetingPDF } from '../utils/pdfGenerator';
import { useShortcuts } from '../hooks/useShortcuts';
import { useMainEvent } from '../hooks/useMainEvent';
import { useWindowEvent } from '../hooks/useWindowEvent';
import type { Meeting } from '../../electron/db/types';
export type { Meeting };
interface LauncherProps {
    onStartMeeting: () => void;
    onOpenSettings: (tab?: string) => void;
    onPageChange?: (isMain: boolean) => void;
    ollamaPullStatus?: 'idle' | 'downloading' | 'complete' | 'failed';
    ollamaPullPercent?: number;
    ollamaPullMessage?: string;
}
const Launcher: React.FC<LauncherProps> = ({
    onStartMeeting,
    onOpenSettings,
    onPageChange,
    ollamaPullStatus = 'idle',
    ollamaPullPercent = 0,
    ollamaPullMessage = '',
}) => {
    const queryClient = useQueryClient();
    const { data: meetings = [], refetch: refetchMeetings } = useQuery<Meeting[]>({ queryKey: ['recent-meetings'], queryFn: () => window.electronAPI?.getRecentMeetings?.() ?? [] });
    const { data: undetectable = false } = useQuery<boolean>({ queryKey: ['undetectable'], queryFn: async () => (await window.electronAPI?.getUndetectable?.()) ?? false });

    const { data: isMeetingActive = false } = useQuery<boolean>({ queryKey: ['meeting-active'], queryFn: async () => (await window.electronAPI?.getMeetingActive?.()) ?? false });

    const [selectedMeeting, setSelectedMeeting] = useState<Meeting | null>(null);
    const [forwardMeeting, setForwardMeeting] = useState<Meeting | null>(null);
    // The top field filters the list on the list page; on a record page it has its own text, so the filter survives a visit.
    const [query, setQuery] = useState('');
    const [detailQuery, setDetailQuery] = useState('');
    const [filter, setFilter] = useState<TimeFilter>('all');
    const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
    const [menuEntered, setMenuEntered] = useState(false);
    const [isGlobalChatOpen, setIsGlobalChatOpen] = useState(false);
    const [submittedGlobalQuery, setSubmittedGlobalQuery] = useState('');
    const { isShortcutPressed } = useShortcuts();

    const updateSelectedMeeting = (meeting: Meeting | null) => {
        setSelectedMeeting(meeting);
        onPageChange?.(!meeting && !isGlobalChatOpen);
    };

    const updateGlobalChatOpen = (open: boolean) => {
        setIsGlobalChatOpen(open);
        onPageChange?.(!selectedMeeting && !open);
    };

    const handleMenuToggle = (id: string | null) => {
        setActiveMenuId(id);
        setMenuEntered(false);
    };

    // External seed trigger on mount
    useEffect(() => {
        window.electronAPI?.seedDemo?.().catch(err => console.error('Failed to seed demo:', err));
    }, []);

    // Main process event subscriptions
    useMainEvent(window.electronAPI?.onUndetectableChanged, (val) => {
        queryClient.setQueryData(['undetectable'], val);
    });
    useMainEvent(window.electronAPI?.onMeetingStateChanged, ({ isActive }) => {
        queryClient.setQueryData(['meeting-active'], isActive);
    });
    // onMeetingsUpdated takes a 0-arg callback, so useMainEvent type does not fit; kept as effect
    useEffect(() => window.electronAPI?.onMeetingsUpdated?.(() => {
        void refetchMeetings();
    }), [refetchMeetings]);

    // Window shortcuts
    useWindowEvent('keydown', (e: KeyboardEvent) => {
        if (isShortcutPressed(e, 'toggleVisibility')) {
            e.preventDefault();
            window.electronAPI.toggleWindow();
        } else if (isShortcutPressed(e, 'moveWindowUp')) {
            e.preventDefault();
            window.electronAPI.moveWindowUp?.();
        } else if (isShortcutPressed(e, 'moveWindowDown')) {
            e.preventDefault();
            window.electronAPI.moveWindowDown?.();
        } else if (isShortcutPressed(e, 'moveWindowLeft')) {
            e.preventDefault();
            window.electronAPI.moveWindowLeft?.();
        } else if (isShortcutPressed(e, 'moveWindowRight')) {
            e.preventDefault();
            window.electronAPI.moveWindowRight?.();
        }
    });

    // Close menu on click outside
    useWindowEvent('click', () => {
        handleMenuToggle(null);
    });
    if (!window.electronAPI) {
        return <div className="p-10 text-white">Error: Electron API not initialized. Check preload script.</div>;
    }
    const handleOpenMeeting = async (meeting: Meeting) => {
        setForwardMeeting(null);
        console.log('[Launcher] Opening meeting:', meeting.id);
        try {
            const fullMeeting = await window.electronAPI?.getMeetingDetails?.(meeting.id);
            if (fullMeeting) {
                updateSelectedMeeting(fullMeeting);
                return;
            }
        } catch (err) {
            console.error('[Launcher] Failed to fetch meeting details:', err);
        }
        updateSelectedMeeting(meeting);
    };
    const handleExportMeeting = async (meeting: Meeting) => {
        handleMenuToggle(null);
        try {
            const fullMeeting = await window.electronAPI?.getMeetingDetails?.(meeting.id);
            generateMeetingPDF(fullMeeting || meeting);
        } catch (e) {
            console.error('Failed to fetch details for PDF', e);
            generateMeetingPDF(meeting);
        }
    };
    const handleDeleteMeeting = async (meeting: Meeting) => {
        const success = await window.electronAPI?.deleteMeeting?.(meeting.id);
        if (success) {
            queryClient.setQueryData<Meeting[]>(['recent-meetings'], (prev = []) => prev.filter(item => item.id !== meeting.id));
        }
        handleMenuToggle(null);
    };
    const handleBack = () => {
        setForwardMeeting(selectedMeeting);
        updateSelectedMeeting(null);
        // A title renamed on the record page is not broadcast; pick it up on the way back.
        void refetchMeetings();
    };
    const handleForward = () => {
        if (forwardMeeting) {
            updateSelectedMeeting(forwardMeeting);
            setForwardMeeting(null);
        }
    };
    return (
        <div className="flex h-full w-full flex-col overflow-hidden bg-bg-primary font-sans text-text-primary selection:bg-accent-secondary/30">
            <LauncherHeader
                meetings={meetings}
                selectedMeeting={selectedMeeting}
                forwardMeeting={forwardMeeting}
                onBack={handleBack}
                onForward={handleForward}
                onOpenSettings={() => onOpenSettings()}
                isMeetingActive={isMeetingActive}
                onStartPika={() => {
                    if (isMeetingActive) {
                        window.electronAPI?.setWindowMode?.('overlay', true);
                    } else {
                        onStartMeeting();
                    }
                }}
                query={selectedMeeting ? detailQuery : query}
                onQueryChange={selectedMeeting ? setDetailQuery : setQuery}
                onAsk={(text) => {
                    setSubmittedGlobalQuery(text);
                    updateGlobalChatOpen(true);
                }}
                onOpenMeetingId={(meetingId) => {
                    const meeting = meetings.find(m => m.id === meetingId);
                    if (meeting) {
                        handleOpenMeeting(meeting);
                    }
                }}
            />
            <div className="relative flex flex-1 flex-col overflow-hidden">
                {undetectable && <div className="pointer-events-none absolute inset-1 z-modal rounded-2xl border-2 border-dashed border-border-muted" />}
                <AnimatePresence mode="wait">
                    {selectedMeeting ? (
                        <motion.div key="details" className="flex-1 overflow-hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                            <MeetingDetails meeting={selectedMeeting} onBack={handleBack} onOpenSettings={onOpenSettings} />
                        </motion.div>
                    ) : (
                        <motion.div key="launcher" className="flex flex-1 flex-col overflow-hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.15 }}>
                            <section className="shrink-0 px-8 pb-2 pt-5">
                                <div className="mx-auto max-w-4xl">
                                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                        <h1 className="font-sans text-2xl font-bold text-text-primary">My Pika</h1>
                                        <TimeFilters filter={filter} onFilterChange={setFilter} className="ml-auto" />
                                    </div>
                                    <GetReadyLine onOpen={() => onOpenSettings('general')} />
                                    <ResultsLine query={query} onClear={() => setQuery('')} />
                                    <AnimatePresence>
                                        {ollamaPullStatus !== 'idle' && (
                                            <motion.div initial={{ opacity: 0, scale: 0.95, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.95, y: 8 }} className="mx-auto mt-3 flex w-fit items-center gap-2 rounded-full border border-border-subtle bg-bg-elevated/80 px-4 py-2 shadow-sm backdrop-blur-xl">
                                                {ollamaPullStatus === 'downloading' ? <DownloadCloud size={14} className="shrink-0 animate-pulse text-state-info" /> : ollamaPullStatus === 'complete' ? <CheckCircle size={14} className="shrink-0 text-state-success" /> : <AlertCircle size={14} className="shrink-0 text-state-danger" />}
                                                <div className="flex flex-col">
                                                    <span className="whitespace-nowrap text-xs font-medium text-text-secondary">{ollamaPullStatus === 'downloading' ? `Setting up AI memory... ${ollamaPullPercent}%` : ollamaPullMessage}</span>
                                                    {ollamaPullStatus === 'downloading' && <div className="mt-1 h-1 overflow-hidden rounded-full bg-bg-input"><div className="h-full rounded-full bg-state-info transition-all duration-300" style={{ width: `${ollamaPullPercent}%` }} /></div>}
                                                </div>
                                            </motion.div>
                                        )}
                                    </AnimatePresence>
                                </div>
                            </section>
                            <main className="custom-scrollbar flex-1 overflow-y-auto bg-bg-primary">
                                <section className="px-8 pb-8">
                                    <div className="mx-auto max-w-4xl">
                                        <MeetingHistorySection meetings={meetings} query={query} filter={filter} onOpenMeeting={handleOpenMeeting} onExportMeeting={handleExportMeeting} onDeleteMeeting={handleDeleteMeeting} onStartMeeting={onStartMeeting} activeMenuId={activeMenuId} onMenuToggle={handleMenuToggle} menuEntered={menuEntered} onMenuEnteredChange={setMenuEntered} />
                                    </div>
                                </section>
                            </main>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>
            <GlobalChatOverlay isOpen={isGlobalChatOpen} onClose={() => { updateGlobalChatOpen(false); setSubmittedGlobalQuery(''); }} initialQuery={submittedGlobalQuery} />
        </div>
    );
};
export default Launcher;
