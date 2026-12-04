import React from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DocumentIndexState, ImportedDocument } from '../../../electron/knowledge/types';
import { blockClass, primaryButton, secondaryButton } from './buttonStyles';
import { SettingsRow, SettingsSection, StatusWord } from './controls';

const KIND_LABEL: Record<ImportedDocument['kind'], string> = { txt: 'Text', md: 'Markdown', docx: 'Word document' };

const importedDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** The state in words, from the reply. A failure shows only the first line of the real error. */
function stateWords(doc: ImportedDocument): React.ReactNode {
    const reason = doc.error?.split('\n')[0] ?? '';
    const words: Record<DocumentIndexState, React.ReactNode> = {
        indexing: `Indexing ${doc.passages} passages`,
        indexed: <><StatusWord status="Ready" /> Indexed · {doc.provider} · {doc.dimensions} dimensions · {doc.indexedAt ? new Date(doc.indexedAt).toLocaleString() : ''}</>,
        'needs-reindex': <span className="text-state-warning-strong">Needs re-index: the search model changed. Not searched until re-indexed.</span>,
        failed: doc.provider ? <><StatusWord status="Not working" /> Re-index failed: {reason}. Still searched with the index from {doc.indexedAt ? new Date(doc.indexedAt).toLocaleString() : ''}.</> : <><StatusWord status="Not working" /> Not indexed: {reason}</>,
        'not-indexed': <span className="text-state-warning-strong">Not indexed: indexing stopped before it finished.</span>,
    };
    return words[doc.state];
}

/**
 * The Documents block under Notes on the Sources page. The main process opens the import dialog, so this
 * component never sends a path; the list refetches every 2 s only while a row is indexing.
 */
const ImportedDocuments: React.FC = () => {
    const queryClient = useQueryClient();
    const documents = useQuery({ queryKey: ['knowledge-documents'], queryFn: async () => {
        const result = await window.electronAPI.knowledgeListDocuments();
        if (!result.success) throw new Error(result.error);
        return result.documents;
    }, refetchInterval: (query) => query.state.data?.some(doc => doc.state === 'indexing') ? 2000 : false });
    const sources = useQuery({ queryKey: ['answer-sources'], queryFn: () => window.electronAPI.getAnswerSources() });
    const refetch = () => queryClient.invalidateQueries({ queryKey: ['knowledge-documents'] });
    const importDocument = useMutation({ mutationFn: async () => {
        const result = await window.electronAPI.knowledgeImportDocument();
        if ('cancelled' in result) return result;
        if (!result.success) throw new Error(result.error);
        await refetch();
        return result;
    } });
    const remove = useMutation({ mutationFn: async (id: number) => {
        const result = await window.electronAPI.knowledgeRemoveDocument(id);
        if (!result.success) throw new Error(result.error || 'Could not remove the document');
        await refetch();
    } });
    const reindex = useMutation({ mutationFn: async (id: number) => {
        const result = await window.electronAPI.knowledgeReindexDocument(id);
        if (!result.success) throw new Error(result.error || 'Could not re-index the document');
        await refetch();
    } });
    const rows = documents.data;
    const message = (error: unknown) => error instanceof Error ? error.message : error ? String(error) : '';
    const queryError = message(documents.error);
    const docx = globalThis.window?.electronAPI?.platform === 'darwin';
    return (
        <SettingsSection title="Documents">
            <div className={blockClass}>
                <button type="button" disabled={importDocument.isPending} onClick={() => { importDocument.reset(); importDocument.mutate(); }} className={primaryButton}>
                    {importDocument.isPending ? 'Importing…' : 'Import a document'}
                </button>
                {message(importDocument.error) ? <p role="alert" className="text-xs text-text-primary"><StatusWord status="Not working" /> {message(importDocument.error)}</p> : null}
                {rows && rows.length > 0 && sources.data?.materials === false && (
                    <p className="text-xs text-text-secondary">Not used when answering: Materials is off under Use when answering.</p>
                )}
                {queryError ? <p role="alert" className="text-xs text-text-primary"><StatusWord status="Not working" /> {queryError}</p>
                    : documents.isLoading ? <p className="text-xs text-text-secondary">Loading documents…</p>
                    : rows && rows.length === 0 ? <p className="text-xs text-text-secondary">No documents yet. Import a .txt{docx ? ', .md or .docx' : ' or .md'} file for Pika to search.</p>
                    : null}
            </div>
            {rows?.map(doc => (
                <SettingsRow
                    key={doc.id}
                    label={doc.name}
                    description={<>
                        <span className="block text-[11px]">{KIND_LABEL[doc.kind]} · {importedDate(doc.importedAt)} · {doc.passages} passages</span>
                        <span className="block text-text-primary break-words">{stateWords(doc)}</span>
                    </>}
                >
                    {(doc.state === 'needs-reindex' || doc.state === 'failed' || doc.state === 'not-indexed') && (
                        <button type="button" disabled={reindex.isPending} onClick={() => { reindex.reset(); reindex.mutate(doc.id); }} className={secondaryButton}>
                            {reindex.isPending ? 'Re-indexing…' : 'Re-index'}
                        </button>
                    )}
                    <button
                        type="button"
                        disabled={remove.isPending}
                        onClick={() => { if (confirm(`Remove ${doc.name}?`)) { remove.reset(); remove.mutate(doc.id); } }}
                        className={secondaryButton}
                    >
                        {remove.isPending ? 'Removing…' : 'Remove'}
                    </button>
                </SettingsRow>
            ))}
            {message(remove.error) || message(reindex.error) ? <p role="alert" className={`${blockClass} text-xs text-text-primary`}><StatusWord status="Not working" /> {message(remove.error) || message(reindex.error)}</p> : null}
        </SettingsSection>
    );
};

export default ImportedDocuments;
