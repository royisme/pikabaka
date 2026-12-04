import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Search, Sparkles, FileText } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useWindowEvent } from '../hooks/useWindowEvent';
import type { Meeting as DbMeeting } from '../../electron/db/types';

// ============================================
// Types
// ============================================

type PillState = 'idle' | 'focused' | 'typing' | 'results';

type Meeting = Pick<DbMeeting, 'id' | 'title' | 'date' | 'summary'>;

interface SearchResult {
    id: string;
    type: 'meeting';
    title: string;
    subtitle?: string;
    meetingId: string;
}

interface TopSearchPillProps {
    meetings: Meeting[];
    query: string;
    onQueryChange: (query: string) => void;
    // The list page: typing filters the list live, so the dropdown holds only the explicit ask row.
    filtersList: boolean;
    onAsk: (query: string) => void;
    onOpenMeeting: (meetingId: string) => void;
    onExpansionChange?: (isExpanded: boolean) => void;
}

// ============================================
// Fuzzy Search Helper
// ============================================

function fuzzyMatch(text: string, query: string): boolean {
    const normalizedText = text.toLowerCase();
    const normalizedQuery = query.toLowerCase();

    // Simple contains match for now
    if (normalizedText.includes(normalizedQuery)) return true;

    // Fuzzy character match
    // Fuzzy match removed for stricter accuracy
    // Only return true if exact substring match (already checked above)
    return false;
}

function searchMeetings(meetings: Meeting[], query: string): SearchResult[] {
    if (!query.trim()) return [];

    const results: SearchResult[] = [];
    const seen = new Set<string>();

    for (const meeting of meetings) {
        if (seen.has(meeting.id)) continue;

        // Match against title and summary
        const titleMatch = fuzzyMatch(meeting.title, query);
        const summaryMatch = meeting.summary && fuzzyMatch(meeting.summary, query);

        if (titleMatch || summaryMatch) {
            seen.add(meeting.id);
            results.push({
                id: meeting.id,
                type: 'meeting',
                title: meeting.title,
                subtitle: new Date(meeting.date).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric'
                }),
                meetingId: meeting.id
            });
        }

        if (results.length >= 5) break;
    }

    return results;
}

// ============================================
// Keys
// ============================================

export type PillKeyAction = 'close' | 'ask' | 'select' | 'next' | 'prev';

// Plain Enter keeps the list filter; only Cmd/Ctrl+Enter asks. Keys act only while the dropdown is open,
// except Escape, which also clears a filter left in the field.
export function pillKeyAction(
    e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey'>,
    o: { state: PillState; filtersList: boolean; hasQuery: boolean }
): PillKeyAction | null {
    if (e.key === 'Escape') return o.state !== 'idle' || (o.filtersList && o.hasQuery) ? 'close' : null;
    if (o.state !== 'results') return null;
    if (e.key === 'Enter') {
        if (e.metaKey || e.ctrlKey) return o.hasQuery ? 'ask' : null;
        return o.filtersList ? null : 'select';
    }
    if (e.key === 'ArrowDown') return 'next';
    if (e.key === 'ArrowUp') return 'prev';
    return null;
}

// ============================================
// Main Component
// ============================================

const TopSearchPill: React.FC<TopSearchPillProps> = ({
    meetings,
    query,
    onQueryChange,
    filtersList,
    onAsk,
    onOpenMeeting,
    onExpansionChange
}) => {
    const [state, setState] = useState<PillState>('idle');
    const [selectedIndex, setSelectedIndex] = useState(-1);

    const inputRef = useRef<HTMLInputElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    // Compute results
    const sessionResults = useMemo(() => {
        if (filtersList || state !== 'results' || !query.trim()) return [];
        return searchMeetings(meetings, query);
    }, [meetings, query, state, filtersList]);

    // Total selectable items: the ask row + sessions
    const totalItems = 1 + sessionResults.length;

    // State transitions
    const open = useCallback(() => {
        setState(query.trim() ? 'results' : 'focused');
        onExpansionChange?.(true);
        setTimeout(() => inputRef.current?.focus(), 50);
    }, [onExpansionChange, query]);

    // clear: drop the text too. A list filter survives a plain blur (click outside).
    const close = useCallback((clear: boolean) => {
        setState('idle');
        onExpansionChange?.(false);
        if (clear) {
            // Delay clearing query to allow exit animation to complete
            setTimeout(() => {
                onQueryChange('');
                setSelectedIndex(-1);
            }, 150);
        }
        inputRef.current?.blur();
    }, [onExpansionChange, onQueryChange]);

    const handleInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
        const value = e.target.value;
        onQueryChange(value);
        setSelectedIndex(-1);

        if (value.trim()) {
            setState('results');
        } else {
            setState('focused');
        }
    }, [onQueryChange]);

    const handleSelect = useCallback((index: number) => {
        if (index === 0) {
            // AI Query
            onAsk(query);
            close(true);
        } else {
            // Session result
            const result = sessionResults[index - 1];
            if (result) {
                onOpenMeeting(result.meetingId);
                close(true);
            }
        }
    }, [query, sessionResults, onAsk, onOpenMeeting, close]);

    // Keyboard handling
    useWindowEvent('keydown', (e: KeyboardEvent) => {
        // ⌘K to open
        if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
            e.preventDefault();
            if (state === 'idle') {
                open();
            } else {
                close(!filtersList);
            }
            return;
        }

        const action = pillKeyAction(e, { state, filtersList, hasQuery: !!query.trim() });
        if (!action) return;
        e.preventDefault();
        if (action === 'close') close(true);
        else if (action === 'ask') handleSelect(0);
        else if (action === 'select') handleSelect(selectedIndex);
        else if (action === 'next') setSelectedIndex(prev => Math.min(prev + 1, totalItems - 1));
        else setSelectedIndex(prev => Math.max(prev - 1, -1));
    });

    // Click outside to close
    useEffect(() => {
        if (state === 'idle') return;

        const handleClickOutside = (e: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
                close(!filtersList);
            }
        };

        // Delay to prevent immediate close on open click
        const timer = setTimeout(() => {
            document.addEventListener('mousedown', handleClickOutside);
        }, 100);

        return () => {
            clearTimeout(timer);
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [state, close, filtersList]);

    const isExpanded = state !== 'idle';
    const showResults = state === 'results' && query.trim();

    return (
        <>
            {/* Backdrop blur overlay */}
            {createPortal(
                <AnimatePresence>
                    {isExpanded && !filtersList && (
                        <motion.div
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.15 }}
                            className="fixed inset-0 bg-black/30 backdrop-blur-[8px] z-dropdown"
                            onClick={() => close(true)}
                        />
                    )}
                </AnimatePresence>,
                document.body
            )}

            {/* Search Pill Container */}
            <div
                ref={containerRef}
                className="absolute left-1/2 -translate-x-1/2 top-[7px] no-drag z-40"
            >
                <div className="relative">
                    <motion.div
                        initial={false}
                        animate={{
                            width: isExpanded ? 480 : 340,
                        }}
                        transition={{
                            type: "spring",
                            stiffness: 150,
                            damping: 25
                        }}
                        className="relative transform-gpu"
                    >
                        {/* Main Pill */}
                        <div className="relative">
                            <div
                                className={`
                                    relative overflow-hidden
                                    bg-bg-elevated/90
                                    backdrop-blur-xl backdrop-saturate-150
                                    rounded-lg
                                    shadow-sm
                                `}
                            >
                                {/* Input Row */}
                                <div
                                    className="relative flex items-center"
                                    onClick={() => state === 'idle' && open()}
                                >
                                    <div className="absolute left-3 flex items-center pointer-events-none">
                                        <Search size={14} className="text-text-tertiary" />
                                    </div>
                                    <input
                                        ref={inputRef}
                                        type="text"
                                        value={query}
                                        onChange={handleInputChange}
                                        onFocus={() => state === 'idle' && open()}
                                        className={`
                                        w-full bg-transparent
                                        pl-9 pr-4 py-1
                                        font-sans
                                        text-[13px] text-text-primary
                                        placeholder:text-text-tertiary
                                        focus:outline-none
                                        ${state === 'idle' ? 'cursor-default' : 'cursor-text'}
                                    `}
                                        placeholder="Search meetings"
                                    />
                                </div>

                                {/* Results Panel */}
                                <AnimatePresence>
                                    {showResults && (
                                        <motion.div
                                            initial={{ height: 0, opacity: 0 }}
                                            animate={{ height: 'auto', opacity: 1 }}
                                            exit={{ height: 0, opacity: 0 }}
                                            transition={{
                                                type: "spring",
                                                stiffness: 150,
                                                damping: 25,
                                                opacity: { duration: 0.3 }
                                            }}
                                            className="overflow-hidden"
                                        >
                                            <div className="w-[480px]">
                                                <div className="border-t border-border-muted py-2">
                                                    {/* Ask Section */}
                                                    <div className="px-3 py-1">
                                                        {/* AI Query Option */}
                                                        <motion.button
                                                            initial={{ opacity: 0, scale: 0.95 }}
                                                            animate={{ opacity: 1, scale: 1 }}
                                                            transition={{ duration: 0.2 }}
                                                            className={`
                                                            w-full flex items-center gap-3 px-2 py-1.5 rounded-lg text-left
                                                            transition-colors duration-100
                                                            ${selectedIndex === 0
                                                                    ? 'bg-bg-item-active'
                                                                    : 'hover:bg-bg-item-hover'
                                                                }
                                                        `}
                                                            onClick={() => handleSelect(0)}
                                                            onMouseEnter={() => setSelectedIndex(0)}
                                                        >
                                                            <div className="w-6 h-6 rounded-md bg-gradient-to-br from-purple-500 to-pink-500 flex items-center justify-center shrink-0">
                                                                <Sparkles size={12} className="text-white" />
                                                            </div>
                                                            <span className="min-w-0 flex-1 truncate text-[13px] text-text-primary">
                                                                Ask Pika: {query}
                                                            </span>
                                                            <span className="shrink-0 text-[11px] text-text-tertiary">⌘↵</span>
                                                        </motion.button>
                                                    </div>

                                                    {/* Sessions Section */}
                                                    {sessionResults.length > 0 && (
                                                        <div className="px-3 py-1 mt-1">
                                                            <div className="text-[11px] font-semibold text-text-tertiary uppercase tracking-wider mb-1">
                                                                Sessions
                                                            </div>

                                                            <AnimatePresence initial={false} mode="popLayout">
                                                                {sessionResults.map((result, index) => (
                                                                    <motion.button
                                                                        layout="position"
                                                                        key={result.id}
                                                                        initial={{ opacity: 0, height: 0 }}
                                                                        animate={{ opacity: 1, height: 'auto' }}
                                                                        exit={{ opacity: 0, height: 0 }}
                                                                        transition={{ duration: 0.2 }}
                                                                        className={`
                                                                        w-full flex items-center gap-3 px-2 py-1.5 rounded-lg text-left
                                                                        transition-colors duration-100
                                                                        ${selectedIndex === index + 1
                                                                                ? 'bg-bg-item-active'
                                                                                : 'hover:bg-bg-item-hover'
                                                                            }
                                                                    `}
                                                                        onClick={() => handleSelect(index + 1)}
                                                                        onMouseEnter={() => setSelectedIndex(index + 1)}
                                                                    >
                                                                        <div className="w-6 h-6 rounded-md bg-bg-item-surface flex items-center justify-center shrink-0">
                                                                            <FileText size={12} className="text-text-secondary" />
                                                                        </div>
                                                                        <div className="flex-1 min-w-0">
                                                                            <div className="text-[13px] text-text-primary truncate">
                                                                                {result.title}
                                                                            </div>
                                                                            {result.subtitle && (
                                                                                <div className="text-[11px] text-text-tertiary">
                                                                                    {result.subtitle}
                                                                                </div>
                                                                            )}
                                                                        </div>
                                                                    </motion.button>
                                                                ))}
                                                            </AnimatePresence>
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        </motion.div>
                                    )}
                                </AnimatePresence>
                            </div>
                        </div>
                    </motion.div>
                </div >
            </div >
        </>
    );
};

export default TopSearchPill;
