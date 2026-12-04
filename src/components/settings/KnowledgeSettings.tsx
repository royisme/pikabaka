import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import NotesSettings from './NotesSettings';
import ImportedDocuments from './ImportedDocuments';
import AnswerSourcesSettings from './AnswerSourcesSettings';
import SearchIndexSettings from './SearchIndexSettings';
import { blockClass, primaryButton, secondaryButton } from './buttonStyles';
import { SettingsRow, SettingsSection, StatusWord } from './controls';

const errorText = (error: unknown) => String(error instanceof Error ? error.message : error);

const KnowledgeSettings: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const [page, setPage] = useState('Sources');
    const [editingNotes, setEditingNotes] = useState(false);
    const queryClient = useQueryClient();
    const meetings = useQuery({ queryKey: ['recent-meetings'], queryFn: () => window.electronAPI.getRecentMeetings() });
    const notes = useQuery({ queryKey: ['profile-notes'], queryFn: () => window.electronAPI.profileGetNotes() });
    const profileStatus = useQuery({ queryKey: ['profile', 'status'], queryFn: () => window.electronAPI.profileGetStatus(), staleTime: 30_000 });
    const notesIndex = profileStatus.data?.notesIndex;
    const removeNotes = useMutation({ mutationFn: async () => {
            const result = await window.electronAPI.profileSetNotes('');
            if (!result.success) throw new Error(result.error || 'Could not remove notes');
        }, onSuccess: async () => {
                await Promise.all([
                    queryClient.invalidateQueries({ queryKey: ['profile-notes'] }),
                    queryClient.invalidateQueries({ queryKey: ['profile', 'status'] }),
                ]);
                setEditingNotes(false);
            } });

    return (
        <div className="space-y-5 pb-10">
            <p className="px-1 text-xs text-text-secondary">Everything Pika can search for you: the meetings it records, and the materials you add.</p>
            <div role="group" aria-label="Knowledge pages" className="inline-flex flex-wrap gap-1 rounded-lg border border-outline-variant p-1">
                {['Sources', 'Index'].map((label) => (
                    <button
                        key={label}
                        type="button"
                        aria-pressed={page === label}
                        onClick={() => setPage(label)}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium ${page === label ? 'bg-bg-item-active text-text-primary' : 'text-text-secondary hover:bg-bg-input'}`}
                    >
                        {label}
                    </button>
                ))}
            </div>

            {page === 'Sources' && (
                <section className="space-y-5" aria-label="Sources">
                    <SettingsSection title="Recorded meetings">
                        <SettingsRow
                            label="Recorded meetings, automatic"
                            description={<>
                                Each recorded meeting is queued for indexing when it ends.
                                <span className="block text-[11px]" aria-live="polite">
                                    {meetings.error ? <><StatusWord status="Not working" /> {errorText(meetings.error)}</> : meetings.data ? `${meetings.data.length === 50 ? 'The latest ' : ''}${meetings.data.length} recorded meetings` : 'Loading meeting history…'}
                                </span>
                            </>}
                        >
                            <button type="button" onClick={onClose} className={secondaryButton}>Open meeting history</button>
                        </SettingsRow>
                    </SettingsSection>
                    <SettingsSection title="Notes">
                        <SettingsRow
                            label="Notes"
                            description={<>
                                <span className="block text-[11px]" aria-live="polite">
                                    {notes.error ? <><StatusWord status="Not working" /> {errorText(notes.error)}</> : notes.data !== undefined ? `${notes.data ? 'Saved' : 'Empty'} · ${notes.data.length} characters` : 'Loading notes…'}
                                </span>
                                {notes.data === '' && !editingNotes && <span className="block">Add a note for Pika to search.</span>}
                                {notes.data && (
                                    <span className="block text-text-primary break-words" aria-live="polite">
                                        {profileStatus.error ? <><StatusWord status="Not working" /> {errorText(profileStatus.error)}</>
                                            : profileStatus.isLoading ? 'Loading index status…'
                                            : notesIndex?.state === 'indexed' ? <><StatusWord status="Ready" /> Indexed</>
                                            : notesIndex?.state === 'not-indexed' ? <><StatusWord status="Not working" /> Not indexed</>
                                            : notesIndex?.state === 'needs-reindex' ? <span className="text-state-warning-strong">Needs re-index: the active embedding model differs</span>
                                            : 'Unknown: index provenance was not recorded'}
                                        {notesIndex?.provider && ` · ${notesIndex.provider} · ${notesIndex.dimensions} dimensions`}
                                        {notesIndex?.state === 'indexed' && notesIndex.indexedAt && <> · <time dateTime={notesIndex.indexedAt}>{new Date(notesIndex.indexedAt).toLocaleString()}</time></>}
                                        {notesIndex?.error && ` · ${notesIndex.error}`}
                                    </span>
                                )}
                            </>}
                        >
                            {notes.data && (
                                <>
                                    <button type="button" aria-expanded={editingNotes} onClick={() => setEditingNotes(!editingNotes)} className={secondaryButton}>Edit</button>
                                    <button
                                        type="button"
                                        disabled={removeNotes.isPending}
                                        onClick={() => {
                                            if (confirm('Remove your saved notes?')) removeNotes.mutate();
                                        }}
                                        className={secondaryButton}
                                    >
                                        {removeNotes.isPending ? 'Removing…' : 'Remove'}
                                    </button>
                                </>
                            )}
                            {notes.data === '' && !editingNotes && (
                                <button type="button" onClick={() => setEditingNotes(true)} className={primaryButton}>Write a note</button>
                            )}
                        </SettingsRow>
                        {removeNotes.error ? <p role="alert" className={`${blockClass} text-xs text-text-primary`}><StatusWord status="Not working" /> {errorText(removeNotes.error)}</p> : null}
                    </SettingsSection>
                    {editingNotes && <NotesSettings />}
                    <ImportedDocuments />
                    <AnswerSourcesSettings />
                </section>
            )}

            {page === 'Index' && <SearchIndexSettings />}
        </div>
    );
};

export default KnowledgeSettings;
