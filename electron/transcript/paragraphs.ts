export interface ParagraphRow {
  segmentId: string;
  revision: number;
  text: string;
  /** When the row was first shown. */
  firstAt: number;
  /** When the row's text last changed. */
  changedAt: number;
  /** Set when the other speaker took a turn after this row, preventing a later merge across speakers. */
  sealedAfter?: boolean;
}

/** A paragraph is made when its oldest row is this old... */
export const PARAGRAPH_AFTER_MS = 60_000;
/** ...or when this many rows wait. */
export const PARAGRAPH_AFTER_ROWS = 10;
/** A row that changed more recently than this is still in play and is left for the next paragraph. */
export const PARAGRAPH_SETTLE_MS = 10_000;

/**
 * The rows of the other party that were shown sentence by sentence and have not been joined into a
 * paragraph yet. A minute after the first of them, the settled ones are translated again as one
 * paragraph, which has the context that a sentence translated alone lacks.
 */
export class ParagraphQueue {
  private rows: ParagraphRow[] = [];

  /** Adds a row, or updates it when its text or revision changed. */
  note(segmentId: string, revision: number, text: string, now: number): void {
    const existing = this.rows.find((row) => row.segmentId === segmentId);
    if (!existing) {
      this.rows.push({ segmentId, revision, text, firstAt: now, changedAt: now });
      return;
    }
    if (existing.text !== text || existing.revision !== revision) {
      existing.text = text;
      existing.revision = revision;
      existing.changedAt = now;
    }
  }

  /** Marks a speaker boundary so queued rows before it never merge with rows after it. */
  sealGroup(): void {
    if (this.rows.length > 0) {
      this.rows[this.rows.length - 1].sealedAfter = true;
    }
  }

  private hasBoundaryAfter(index: number): boolean {
    if (index >= this.rows.length - 1) return false;
    return Boolean(this.rows[index].sealedAfter);
  }

  /** The rows to join now (oldest first), or null when it is not time. They leave the queue. */
  takeDue(now: number): ParagraphRow[] | null {
    while (this.rows.length > 0) {
      const settled: ParagraphRow[] = [];
      for (let i = 0; i < this.rows.length; i++) {
        const row = this.rows[i];
        if (now - row.changedAt < PARAGRAPH_SETTLE_MS) break;
        if (i > 0 && this.hasBoundaryAfter(i - 1)) break;
        settled.push(row);
      }
      if (settled.length === 0) return null;
      if (settled.length === 1) {
        if (this.hasBoundaryAfter(0)) {
          this.rows.shift();
          continue;
        }
        return null;
      }
      const isDue = now - settled[0].firstAt >= PARAGRAPH_AFTER_MS || settled.length >= PARAGRAPH_AFTER_ROWS;
      if (!isDue) return null;
      this.rows = this.rows.slice(settled.length);
      return settled;
    }
    return null;
  }

  size(): number {
    return this.rows.length;
  }

  clear(): void {
    this.rows = [];
  }
}
