import React, { useState, useMemo, useRef, useEffect } from 'react';
import { ArrowLeft, ArrowUp, Copy, Check, Languages, Loader2 } from 'lucide-react';
import { motion } from 'framer-motion';
import MeetingChatOverlay from './MeetingChatOverlay';
import EditableTextBlock from './EditableTextBlock';
import pikaLogo from '../../assets/icon.png';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { vscDarkPlus } from 'react-syntax-highlighter/dist/esm/styles/prism';
import type { Meeting } from '../../electron/db/types';
import { groupTranscriptBySpeaker } from '../lib/transcriptGroups';

const TABS = ['summary', 'transcript', 'usage'] as const;

const formatTime = (ms: number) => {
    const date = new Date(ms);
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }).toLowerCase();
};

const cleanMarkdown = (content: string) => {
    if (!content) return '';
    // Ensure code blocks are on new lines to fix rendering issues
    return content.replace(/([^\n])```/g, '$1\n\n```');
};


interface MeetingDetailsProps {
    meeting: Meeting;
    onBack: () => void;
    onOpenSettings: () => void;
}

const MeetingDetails: React.FC<MeetingDetailsProps> = ({ meeting: initialMeeting, onBack }) => {
    // We need local state for the meeting object to reflect optimistic updates
    const [meeting, setMeeting] = useState<Meeting>(initialMeeting);
    const [activeTab, setActiveTab] = useState<(typeof TABS)[number]>('summary');
    const [query, setQuery] = useState('');
    const [isCopied, setIsCopied] = useState(false);
    const [isChatOpen, setIsChatOpen] = useState(false);
    const [chatQueryCounter, setChatQueryCounter] = useState(0);
    const [initialChatQuery, setInitialChatQuery] = useState('');
    const [translations, setTranslations] = useState<Record<number, { text: string; state: 'pending' | 'complete' | 'error' }>>({});
    const [isTranslatingAll, setIsTranslatingAll] = useState(false);
    const translateAbortRef = useRef(false);

    const filteredTranscript = useMemo(() =>
        meeting.transcript?.filter(entry =>
            !['system', 'ai', 'assistant', 'model'].includes(entry.speaker?.toLowerCase())
        ) || [],
        [meeting.transcript]
    );

    // Display grouping only: stored segments stay as they are and translation state stays per segment.
    const transcriptGroups = useMemo(() => groupTranscriptBySpeaker(filteredTranscript), [filteredTranscript]);

    const allTranslated = filteredTranscript.length > 0 &&
        filteredTranscript.every((_, i) => translations[i]?.state === 'complete');

    useEffect(() => {
        return () => { translateAbortRef.current = true; };
    }, []);

    const handleTranslateEntry = async (index: number, entry: { speaker: string; text: string; timestamp: number }) => {
        setTranslations(prev => ({ ...prev, [index]: { text: '', state: 'pending' } }));
        try {
            const result = await window.electronAPI?.translateTranscriptSegment({
                segmentId: `dashboard_${meeting.id}_${index}`,
                text: entry.text,
                speaker: entry.speaker === 'user' ? 'user' : 'them',
                speakerLabel: entry.speaker === 'user' ? 'Me' : 'Them',
                timestamp: entry.timestamp,
            });
            if (result?.success && result?.translatedText) {
                setTranslations(prev => ({ ...prev, [index]: { text: result.translatedText ?? '', state: 'complete' } }));
            } else {
                setTranslations(prev => ({ ...prev, [index]: { text: '', state: 'error' } }));
            }
        } catch {
            setTranslations(prev => ({ ...prev, [index]: { text: '', state: 'error' } }));
        }
    };

    const handleTranslateAll = async () => {
        translateAbortRef.current = false;
        setIsTranslatingAll(true);
        for (let i = 0; i < filteredTranscript.length; i++) {
            if (translateAbortRef.current) break;
            // Use functional check to avoid stale closure
            const shouldSkip = await new Promise<boolean>(resolve => {
                setTranslations(prev => {
                    resolve(prev[i]?.state === 'complete');
                    return prev;
                });
            });
            if (!shouldSkip) {
                await handleTranslateEntry(i, filteredTranscript[i]);
            }
        }
        setIsTranslatingAll(false);
    };

    // A paragraph is translated segment by segment; done segments are kept unless all are done (then it is a retranslate).
    const handleTranslateGroup = async (indices: number[]) => {
        const missing = indices.filter((i) => translations[i]?.state !== 'complete');
        for (const i of missing.length ? missing : indices) {
            await handleTranslateEntry(i, filteredTranscript[i]);
        }
    };

    const handleSubmitQuestion = () => {
        if (query.trim()) {
            setInitialChatQuery(query.trim());
            setChatQueryCounter(c => c + 1);
            setIsChatOpen(true);
            setQuery('');
        }
    };

    const handleInputKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter' && query.trim()) {
            e.preventDefault();
            handleSubmitQuestion();
        }
    };

    const handleCopy = async () => {
        let textToCopy = '';

        if (activeTab === 'summary' && meeting.detailedSummary) {
            textToCopy = `
Meeting: ${meeting.title}
Date: ${new Date(meeting.date).toLocaleDateString()}

OVERVIEW:
${meeting.detailedSummary.overview || ''}

ACTION ITEMS:
${meeting.detailedSummary.actionItems?.map(item => `- ${item}`).join('\n') || 'None'}

KEY POINTS:
${meeting.detailedSummary.keyPoints?.map(item => `- ${item}`).join('\n') || 'None'}
            `.trim();
        } else if (activeTab === 'transcript' && meeting.transcript) {
            textToCopy = meeting.transcript.map(t => `[${formatTime(t.timestamp)}] ${t.speaker === 'user' ? 'Me' : 'Them'}: ${t.text}`).join('\n');
        } else if (activeTab === 'usage' && meeting.usage) {
            textToCopy = meeting.usage.map(u => `Q: ${u.question || ''}\nA: ${u.answer || ''}`).join('\n\n');
        }

        if (!textToCopy) return;

        try {
            await navigator.clipboard.writeText(textToCopy);
            setIsCopied(true);
            setTimeout(() => setIsCopied(false), 2000);
        } catch (err) {
            console.error('Failed to copy content:', err);
        }
    };

    // UPDATE HANDLERS
    const handleTitleSave = async (newTitle: string) => {
        setMeeting(prev => ({ ...prev, title: newTitle }));
        if (window.electronAPI?.updateMeetingTitle) {
            await window.electronAPI.updateMeetingTitle(meeting.id, newTitle);
        }
    };

    const handleActionItemSave = async (index: number, newVal: string) => {
        const newItems = [...(meeting.detailedSummary?.actionItems || [])];
        if (!newVal.trim()) {
            // Optional: Remove empty items? For now just keep empty or update
        }
        newItems[index] = newVal;

        setMeeting(prev => ({
            ...prev,
            detailedSummary: {
                ...prev.detailedSummary!,
                actionItems: newItems
            }
        }));

        if (window.electronAPI?.updateMeetingSummary) {
            await window.electronAPI.updateMeetingSummary(meeting.id, { actionItems: newItems });
        }
    };

    const handleKeyPointSave = async (index: number, newVal: string) => {
        const newItems = [...(meeting.detailedSummary?.keyPoints || [])];
        newItems[index] = newVal;

        setMeeting(prev => ({
            ...prev,
            detailedSummary: {
                ...prev.detailedSummary!,
                keyPoints: newItems
            }
        }));

        if (window.electronAPI?.updateMeetingSummary) {
            await window.electronAPI.updateMeetingSummary(meeting.id, { keyPoints: newItems });
        }
    };


    return (
        <div className="h-full w-full flex flex-col bg-bg-primary text-text-secondary font-sans overflow-hidden">
            {/* Main Content */}
            <main className="flex-1 overflow-y-auto custom-scrollbar">
                <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: 0.1, duration: 0.3 }}
                    className="max-w-4xl mx-auto px-8 py-8"
                >
                    <button onClick={onBack} aria-label="Back to My Pika" className="-ml-1 mb-3 flex items-center gap-1 rounded-md px-1 py-0.5 text-[13px] text-text-tertiary transition-colors hover:text-text-primary">
                        <ArrowLeft size={14} aria-hidden="true" />
                        My Pika
                    </button>
                    {/* Date line and title */}
                    <div className="mb-5">
                        <div className="text-[13px] text-text-tertiary">
                            {[
                                new Date(meeting.date).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' }),
                                meeting.startTimeMs ? formatTime(meeting.startTimeMs) : '',
                                meeting.duration === '0:00' ? '' : meeting.duration,
                            ].filter(Boolean).join(' · ')}
                        </div>
                        <EditableTextBlock
                            initialValue={meeting.title}
                            onSave={handleTitleSave}
                            tagName="h1"
                            className="-ml-2 rounded-md px-2 py-1 font-sans text-[26px] font-bold text-text-primary transition-colors"
                            multiline={false}
                        />
                    </div>

                    {/* Views: plain text tabs, the selected one underlined; the actions sit on the same line */}
                    <div className="mb-7 flex items-center justify-between border-b border-border-muted">
                        <div className="flex items-center gap-5">
                            {TABS.map((tab) => (
                                <button
                                    key={tab}
                                    onClick={() => setActiveTab(tab)}
                                    aria-pressed={activeTab === tab}
                                    className={`-mb-px border-b-2 pb-2 text-[13px] transition-colors ${
                                        activeTab === tab ? 'border-primary font-semibold text-text-primary' : 'border-transparent text-text-tertiary hover:text-text-primary'
                                    }`}
                                >
                                    {tab.charAt(0).toUpperCase() + tab.slice(1)}
                                </button>
                            ))}
                        </div>

                        <div className="flex items-center gap-4 pb-2">
                            {activeTab === 'transcript' && (
                                <button
                                    onClick={handleTranslateAll}
                                    disabled={isTranslatingAll || allTranslated}
                                    className="flex items-center gap-1.5 text-[13px] text-text-tertiary transition-colors hover:text-text-primary disabled:opacity-50"
                                >
                                    {isTranslatingAll ? <Loader2 size={14} className="animate-spin" /> : <Languages size={14} />}
                                    {isTranslatingAll ? 'Translating...' : allTranslated ? 'All translated' : 'Translate all'}
                                </button>
                            )}
                            <button
                                onClick={handleCopy}
                                className="flex items-center gap-1.5 text-[13px] text-text-tertiary transition-colors hover:text-text-primary"
                            >
                                {isCopied ? <Check size={14} className="text-state-success" /> : <Copy size={14} />}
                                {isCopied ? 'Copied' : 'Copy'}
                            </button>
                        </div>
                    </div>

                    {/* Tab Content */}
                    <div className="space-y-8">
                        {/* Using standard divs for content, framer motion for layout */}
                        {activeTab === 'summary' && (
                            <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                                {/* Overview - Rendered as Markdown */}
                                <div className="mb-8 max-w-none">
                                    <ReactMarkdown
                                        remarkPlugins={[remarkGfm]}
                                        components={{
                                            h1: ({ node, ...props }) => <h1 className="font-sans text-base font-semibold text-text-primary mt-4 mb-2" {...props} />,
                                            h2: ({ node, ...props }) => <h2 className="font-sans text-base font-semibold text-text-primary mt-4 mb-2" {...props} />,
                                            h3: ({ node, ...props }) => <h3 className="font-sans text-base font-semibold text-text-primary mt-3 mb-1" {...props} />,
                                            p: ({ node, ...props }) => <p className="text-[15px] text-text-primary leading-relaxed mb-2" {...props} />,
                                            ul: ({ node, ...props }) => <ul className="list-disc ml-5 mb-2 space-y-1" {...props} />,
                                            ol: ({ node, ...props }) => <ol className="list-decimal ml-5 mb-2 space-y-1" {...props} />,
                                            li: ({ node, ...props }) => <li className="text-[15px] leading-relaxed text-text-primary" {...props} />,
                                            strong: ({ node, ...props }) => <strong className="font-semibold text-text-primary" {...props} />,
                                            a: ({ node, ...props }) => <a className="text-primary hover:underline" {...props} />,
                                        }}
                                    >
                                        {meeting.detailedSummary?.overview || ''}
                                    </ReactMarkdown>
                                </div>


                                {/* Action Items - Only show if there are items */}
                                {meeting.detailedSummary?.actionItems && meeting.detailedSummary.actionItems.length > 0 && (
                                    <section className="mb-8">
                                        <EditableTextBlock
                                            initialValue={meeting.detailedSummary?.actionItemsTitle || 'Action Items'}
                                            onSave={(val) => {
                                                setMeeting(prev => ({
                                                    ...prev,
                                                    detailedSummary: { ...prev.detailedSummary!, actionItemsTitle: val }
                                                }));
                                                window.electronAPI?.updateMeetingSummary(meeting.id, { actionItemsTitle: val });
                                            }}
                                            tagName="h2"
                                            className="-ml-2 rounded-sm px-2 py-0.5 font-sans text-base font-semibold text-text-primary transition-colors"
                                            multiline={false}
                                        />
                                        <ul className="space-y-2">
                                            {meeting.detailedSummary.actionItems.map((item, i) => (
                                                <li key={i} className="flex items-start gap-3">
                                                    <div className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-text-tertiary" />
                                                    <div className="flex-1">
                                                        <EditableTextBlock
                                                            initialValue={item}
                                                            onSave={(val) => handleActionItemSave(i, val)}
                                                            tagName="p"
                                                            className="-ml-2 rounded-sm px-2 text-[15px] leading-relaxed text-text-primary transition-colors"
                                                            placeholder="Type an action item..."
                                                            onEnter={() => {
                                                                const newItems = [...(meeting.detailedSummary?.actionItems || [])];
                                                                newItems.splice(i + 1, 0, "");
                                                                setMeeting(prev => ({
                                                                    ...prev,
                                                                    detailedSummary: { ...prev.detailedSummary!, actionItems: newItems }
                                                                }));
                                                            }}
                                                        />
                                                    </div>
                                                </li>
                                            ))}
                                        </ul>
                                    </section>
                                )}

                                {/* Key Points - Only show if there are items */}
                                {meeting.detailedSummary?.keyPoints && meeting.detailedSummary.keyPoints.length > 0 && (
                                    <section>
                                        <EditableTextBlock
                                            initialValue={meeting.detailedSummary?.keyPointsTitle || 'Key Points'}
                                            onSave={(val) => {
                                                setMeeting(prev => ({
                                                    ...prev,
                                                    detailedSummary: { ...prev.detailedSummary!, keyPointsTitle: val }
                                                }));
                                                window.electronAPI?.updateMeetingSummary(meeting.id, { keyPointsTitle: val });
                                            }}
                                            tagName="h2"
                                            className="-ml-2 rounded-sm px-2 py-0.5 font-sans text-base font-semibold text-text-primary transition-colors"
                                            multiline={false}
                                        />
                                        <ul className="space-y-2">
                                            {meeting.detailedSummary.keyPoints.map((item, i) => (
                                                <li key={i} className="flex items-start gap-3">
                                                    <div className="mt-2.5 h-1.5 w-1.5 shrink-0 rounded-full bg-text-tertiary" />
                                                    <div className="flex-1">
                                                        <EditableTextBlock
                                                            initialValue={item}
                                                            onSave={(val) => handleKeyPointSave(i, val)}
                                                            tagName="p"
                                                            className="-ml-2 rounded-sm px-2 text-[15px] leading-relaxed text-text-primary transition-colors"
                                                            placeholder="Type a key point..."
                                                            onEnter={() => {
                                                                const newItems = [...(meeting.detailedSummary?.keyPoints || [])];
                                                                newItems.splice(i + 1, 0, "");
                                                                setMeeting(prev => ({
                                                                    ...prev,
                                                                    detailedSummary: { ...prev.detailedSummary!, keyPoints: newItems }
                                                                }));
                                                            }}
                                                        />
                                                    </div>
                                                </li>
                                            ))}
                                        </ul>
                                    </section>
                                )}
                            </motion.div>
                        )}

                        {activeTab === 'transcript' && (
                            <motion.section initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                                {filteredTranscript.length === 0 ? (
                                    <p className="text-text-tertiary">No transcript available.</p>
                                ) : (
                                    <div className="space-y-5">
                                        {transcriptGroups.map((group) => {
                                            const isPending = group.indices.some((i) => translations[i]?.state === 'pending');
                                            const hasError = group.indices.some((i) => translations[i]?.state === 'error');
                                            // Finished segments show even while others are pending or failed.
                                            const finished = group.indices.map((i) => translations[i]).filter((t) => t?.state === 'complete' && t.text);
                                            const translated = finished.length === group.indices.length;
                                            return (
                                                <div key={group.indices[0]} className="group">
                                                    <div className="mb-1 flex items-center justify-between">
                                                        <div className="flex items-baseline gap-2">
                                                            <span className="text-xs font-semibold text-text-primary">
                                                                {group.speaker === 'user' ? 'Me' : 'Them'}
                                                            </span>
                                                            {group.timestamp > 0 && <span className="text-xs tabular-nums text-text-tertiary">{formatTime(group.timestamp)}</span>}
                                                        </div>
                                                        <button
                                                            onClick={() => handleTranslateGroup(group.indices)}
                                                            disabled={isPending}
                                                            className="flex items-center gap-1 text-xs text-text-tertiary opacity-0 transition-opacity hover:text-text-secondary focus:opacity-100 group-hover:opacity-100 disabled:opacity-50"
                                                        >
                                                            {isPending ? <Loader2 size={12} className="animate-spin" /> : <Languages size={12} />}
                                                            {isPending ? 'Translating...' : translated ? 'Retranslate' : 'Translate'}
                                                        </button>
                                                    </div>
                                                    <p className="select-text cursor-text text-[15px] leading-relaxed text-text-primary">{group.text}</p>
                                                    {hasError && <p className="mt-1 text-xs text-state-danger">Translation failed</p>}
                                                    {finished.length > 0 && (
                                                        <p className="mt-1 select-text cursor-text text-[13px] leading-relaxed text-text-tertiary">
                                                            {finished.map((t) => t.text).join(' ')}
                                                        </p>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </motion.section>
                        )}

                        {activeTab === 'usage' && (
                            <motion.section initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="space-y-8 pb-10">
                                {meeting.usage?.map((interaction, i) => (
                                    <div key={i} className="space-y-4">
                                        {/* User Question */}
                                        {interaction.question && (
                                            <div className="flex justify-end">
                                                <div className="bg-accent-primary text-on-primary px-5 py-2.5 rounded-2xl rounded-tr-sm max-w-[80%] text-[15px] leading-relaxed shadow-sm">
                                                    {interaction.question}
                                                </div>
                                            </div>
                                        )}

                                        {/* AI Answer */}
                                        {interaction.answer && (
                                            <div className="flex items-start gap-4">
                                                <div className="mt-1 w-6 h-6 rounded-full bg-bg-input flex items-center justify-center border border-border-subtle shrink-0">
                                                    <img src={pikaLogo} alt="AI" className="w-4 h-4 opacity-50 object-contain drop-shadow-sm" />
                                                </div>
                                                <div>
                                                    <div className="text-[11px] text-text-tertiary mb-1.5 font-medium">{formatTime(interaction.timestamp)}</div>
                                                    <div className="text-text-secondary text-[15px] leading-relaxed max-w-none">
                                                        <ReactMarkdown
                                                            remarkPlugins={[remarkGfm]}
                                                            components={{
                                                                h1: ({ node, ...props }) => <p className="text-[15px] text-text-secondary font-normal leading-relaxed mb-2 whitespace-pre-wrap" {...props} />,
                                                                h2: ({ node, ...props }) => <p className="text-[15px] text-text-secondary font-normal leading-relaxed mb-2 whitespace-pre-wrap" {...props} />,
                                                                h3: ({ node, ...props }) => <p className="text-[15px] text-text-secondary font-normal leading-relaxed mb-2 whitespace-pre-wrap" {...props} />,
                                                                p: ({ node, ...props }) => <p className="text-[15px] text-text-secondary font-normal leading-relaxed mb-2 whitespace-pre-wrap" {...props} />,
                                                                ul: ({ node, ...props }) => <ul className="list-disc ml-4 mb-2 space-y-1" {...props} />,
                                                                ol: ({ node, ...props }) => <ol className="list-decimal ml-4 mb-2 space-y-1" {...props} />,
                                                                li: ({ node, ...props }) => <li className="text-[15px] text-text-secondary font-normal" {...props} />,
                                                                strong: ({ node, ...props }) => <span className="font-normal text-text-secondary" {...props} />,
                                                                a: ({ node, ...props }) => <a className="text-primary hover:underline" {...props} />,
                                                                pre: ({ children }) => <div className="not-prose mb-4">{children}</div>,
                                                                code: ({ className, children }) => {
                                                                    const match = /language-(\w+)/.exec(className || '');
                                                                    const lang = match ? match[1] : '';

                                                                    return (
                                                                        <div className="my-3 rounded-xl overflow-hidden border border-white/[0.08] shadow-lg bg-zinc-800/60 backdrop-blur-md">
                                                                            <div className="bg-white/[0.04] px-3 py-1.5 border-b border-white/[0.08]">
                                                                                <span className="text-[11px] uppercase tracking-widest font-semibold text-white/40 font-mono">
                                                                                    {lang || 'CODE'}
                                                                                </span>
                                                                            </div>
                                                                            <div className="bg-transparent">
                                                                                <SyntaxHighlighter
                                                                                    language={lang || 'text'}
                                                                                    style={vscDarkPlus}
                                                                                    customStyle={{
                                                                                        margin: 0,
                                                                                        borderRadius: 0,
                                                                                        fontSize: '13px',
                                                                                        lineHeight: '1.6',
                                                                                        background: 'transparent',
                                                                                        padding: '16px',
                                                                                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
                                                                                    }}
                                                                                    wrapLongLines={true}
                                                                                    showLineNumbers={true}
                                                                                    lineNumberStyle={{ minWidth: '2.5em', paddingRight: '1.2em', color: 'rgba(255,255,255,0.2)', textAlign: 'right', fontSize: '11px' }}
                                                                                >
                                                                                    {String(children).replace(/\n$/, '')}
                                                                                </SyntaxHighlighter>
                                                                            </div>
                                                                        </div>
                                                                    );
                                                                }
                                                            }}
                                                        >
                                                            {cleanMarkdown(interaction.answer || '')}
                                                        </ReactMarkdown>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ))}
                                {!meeting.usage?.length && <p className="text-text-tertiary">No usage history.</p>}
                            </motion.section>
                        )}
                    </div>
                </motion.div>
            </main>

            {/* Docked ask bar: the page scrolls above it, so it never covers the text */}
            <div className="shrink-0 border-t border-border-muted px-8 py-3">
                <div className="relative mx-auto w-full max-w-4xl">
                    <input
                        type="text"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        onKeyDown={handleInputKeyDown}
                        placeholder="Ask about this meeting..."
                        aria-label="Ask about this meeting"
                        className="h-10 w-full rounded-lg border border-border-subtle bg-bg-input pl-4 pr-12 font-sans text-sm text-text-primary placeholder:text-text-tertiary focus:border-accent-primary/50 focus:outline-none focus:ring-2 focus:ring-accent-primary/20"
                    />
                    <button
                        onClick={handleSubmitQuestion}
                        aria-label="Send question"
                        className={`absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-1.5 transition-colors ${query.trim() ? 'bg-text-primary text-bg-primary' : 'bg-bg-item-active text-text-primary hover:bg-accent-muted'}`}
                    >
                        <ArrowUp size={16} className="transform rotate-45" />
                    </button>
                </div>
            </div>

            {/* Chat Overlay */}
            <MeetingChatOverlay
                isOpen={isChatOpen}
                onClose={() => {
                    setIsChatOpen(false);
                    setQuery('');
                }}
                meetingContext={{
                    id: meeting.id,  // Required for RAG queries
                    title: meeting.title,
                    summary: meeting.detailedSummary?.overview,
                    keyPoints: meeting.detailedSummary?.keyPoints,
                    actionItems: meeting.detailedSummary?.actionItems,
                    transcript: meeting.transcript
                }}
                initialQuery={initialChatQuery}
                initialQueryKey={chatQueryCounter}
            />
        </div>
    );
};

export default MeetingDetails;
