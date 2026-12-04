// Display grouping for the record page: consecutive segments by one speaker read as one paragraph.
// Stored segments are not changed; `indices` maps a paragraph back to its segments.

export interface TranscriptGroup {
    speaker: string;
    /** The time of the first segment in the paragraph. */
    timestamp: number;
    text: string;
    /** Positions of the segments in the source list. */
    indices: number[];
}

export function groupTranscriptBySpeaker(
    segments: ReadonlyArray<{ speaker: string; text: string; timestamp: number }>,
): TranscriptGroup[] {
    const groups: TranscriptGroup[] = [];
    segments.forEach((segment, index) => {
        const last = groups[groups.length - 1];
        if (last && last.speaker === segment.speaker) {
            last.text += ` ${segment.text}`;
            last.indices.push(index);
        } else {
            groups.push({ speaker: segment.speaker, timestamp: segment.timestamp, text: segment.text, indices: [index] });
        }
    });
    return groups;
}
