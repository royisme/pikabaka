import t from 'tap';
import type { AppState } from '../electron/main';
import {
  bufferFinalTranscriptChunk,
  clearPendingInterimTranscript,
  getLivePendingSegments,
  getTranscriptAssemblerThresholds,
  noteTranscriptActivity,
  resetBufferedTranscriptTurns,
  shouldReopenFlushedTurn,
  type BufferedTranscriptTurn,
  type FlushedTranscriptTurn,
} from '../electron/lib/transcript-assembler';
import { SessionTracker } from '../electron/core/SessionTracker';

type Recorded = { segmentId: string; revision: number; speaker: string; text: string; timestampMs: number };

function fakeAppState(buffers: { them: BufferedTranscriptTurn | null; user: BufferedTranscriptTurn | null }) {
  const recorded: Recorded[] = [];
  const state = {
    transcriptTurnBuffers: buffers,
    lastFlushedTranscriptTurns: { them: null as FlushedTranscriptTurn | null, user: null as FlushedTranscriptTurn | null },
    transcriptSegmentRevisions: new Map<string, number>(),
    recentTranslatedTurns: [] as unknown[],
    getRAGManager: () => null,
    recordTranscriptSegment: (segment: Recorded) => { recorded.push(segment); },
  };
  return { state, recorded };
}

function turn(overrides: Partial<BufferedTranscriptTurn>): BufferedTranscriptTurn {
  return {
    segmentId: 'seg_1', startedAt: 1000, lastUpdatedAt: 2000, confidence: 0.9,
    text: 'We can start with three sites', flushTimer: null, revision: 1, ...overrides,
  };
}

t.test('a reset writes every turn still being assembled to the record, then clears it', async (t) => {
  const { state, recorded } = fakeAppState({
    them: turn({ segmentId: 'seg_a', revision: 2, text: '  Pricing is   per site ', startedAt: 1500 }),
    user: turn({ segmentId: 'user_b', text: 'Three works for us' }),
  });
  resetBufferedTranscriptTurns(state as any);
  t.same(recorded, [
    { segmentId: 'seg_a', revision: 2, speaker: 'them', text: 'Pricing is per site', timestampMs: 1500 },
    { segmentId: 'user_b', revision: 1, speaker: 'user', text: 'Three works for us', timestampMs: 1000 },
  ]);
  t.equal(state.transcriptTurnBuffers.them, null);
  t.equal(state.transcriptTurnBuffers.user, null);
});

t.test('a reset with nothing pending, or only whitespace, writes nothing', async (t) => {
  const { state, recorded } = fakeAppState({ them: turn({ text: '   ' }), user: null });
  resetBufferedTranscriptTurns(state as any);
  t.same(recorded, []);
});

t.test('a reset records trailing unfinalized interim text with no buffer and clears it', async (t) => {
  const { state, recorded } = fakeAppState({ them: null, user: null });
  const appState = state as unknown as AppState;
  noteTranscriptActivity(appState, 'them', 1200, '  Invented first ');
  noteTranscriptActivity(appState, 'them', 1500, 'Invented first line so far');
  resetBufferedTranscriptTurns(appState);

  t.equal(recorded.length, 1);
  t.equal(recorded[0].speaker, 'them');
  t.equal(recorded[0].revision, 1);
  t.equal(recorded[0].text, 'Invented first line so far');
  t.equal(recorded[0].timestampMs, 1200);
  t.match(recorded[0].segmentId, /^seg_1200_/);

  resetBufferedTranscriptTurns(appState);
  t.equal(recorded.length, 1, 'second reset writes nothing after interim was cleared');
});

t.test('a reset merges buffered final text with trailing interim without duplicating overlap', async (t) => {
  const { state, recorded } = fakeAppState({
    them: turn({ segmentId: 'seg_buf', revision: 2, startedAt: 2000, text: 'Invented team agreed on three sites' }),
    user: null,
  });
  const appState = state as unknown as AppState;
  noteTranscriptActivity(appState, 'them', 2400, 'agreed on three sites by Friday');
  resetBufferedTranscriptTurns(appState);

  t.same(recorded, [
    {
      segmentId: 'seg_buf',
      revision: 2,
      speaker: 'them',
      text: 'Invented team agreed on three sites by Friday',
      timestampMs: 2000,
    },
  ]);
});

t.test('finalizing or explicitly clearing a speaker drops superseded interim before reset', async (t) => {
  const { state, recorded } = fakeAppState({ them: null, user: null });
  const appState = state as unknown as AppState;
  noteTranscriptActivity(appState, 'them', 3000, 'Invented draft line');
  bufferFinalTranscriptChunk(appState, 'them', 'Invented final line.', 3200, 0.95);
  noteTranscriptActivity(appState, 'user', 3300, 'Invented echo line');
  clearPendingInterimTranscript(appState, 'user');
  resetBufferedTranscriptTurns(appState);

  t.equal(recorded.length, 1, 'only the finalized turn is recorded, no duplicated interim');
  t.equal(recorded[0].speaker, 'them');
  t.equal(recorded[0].text, 'Invented final line.');
});

t.test('trailing interim reopens a recent non-sentence flushed turn on reset and skips duplicate upsert', async (t) => {
  const { state, recorded } = fakeAppState({ them: null, user: null });
  const appState = state as unknown as AppState;
  state.lastFlushedTranscriptTurns.them = {
    segmentId: 'seg_flushed',
    text: 'Invented rollout starts',
    startedAt: 4000,
    lastUpdatedAt: 4500,
    flushedAt: 4500,
    confidence: 0.9,
    revision: 1,
    endedSentence: false,
    ragFed: false,
    sealTimer: null,
  };
  noteTranscriptActivity(appState, 'them', 5000, 'Invented rollout starts next Tuesday');
  resetBufferedTranscriptTurns(appState);

  t.same(recorded, [
    {
      segmentId: 'seg_flushed',
      revision: 2,
      speaker: 'them',
      text: 'Invented rollout starts next Tuesday',
      timestampMs: 4000,
    },
  ]);

  const { state: stateDup, recorded: recordedDup } = fakeAppState({ them: null, user: null });
  const appStateDup = stateDup as unknown as AppState;
  stateDup.lastFlushedTranscriptTurns.them = {
    segmentId: 'seg_flushed_dup',
    text: 'Invented rollout starts',
    startedAt: 6000,
    lastUpdatedAt: 6500,
    flushedAt: 6500,
    confidence: 0.9,
    revision: 1,
    endedSentence: false,
    ragFed: false,
    sealTimer: null,
  };
  noteTranscriptActivity(appStateDup, 'them', 7000, '  Invented   rollout starts ');
  resetBufferedTranscriptTurns(appStateDup);
  t.same(recordedDup, [], 'skips duplicate upsert when interim adds no new words');
});

t.test('getLivePendingSegments exposes unfinalized buffer and interim turns for the meeting agent', async (t) => {
  const { state } = fakeAppState({
    them: {
      segmentId: 'seg_live_them',
      text: 'Invented clause one',
      startedAt: 2000,
      lastUpdatedAt: 2100,
      confidence: 0.9,
      flushTimer: null,
      revision: 1,
    },
    user: null,
  });
  const appState = state as unknown as AppState;
  noteTranscriptActivity(appState, 'them', 2200, 'Invented clause one and live tail');
  noteTranscriptActivity(appState, 'user', 1500, 'Invented user question');

  t.same(getLivePendingSegments(appState), [
    {
      segmentId: 'live-user',
      revision: null,
      speaker: 'user',
      text: 'Invented user question',
      timestampMs: 1500,
    },
    {
      segmentId: 'seg_live_them',
      revision: null,
      speaker: 'them',
      text: 'Invented clause one and live tail',
      timestampMs: 2000,
    },
  ]);
});

t.test('SessionTracker includes live unfinalized interim lines in context and last-them turn until finalized', async (t) => {
  const tracker = new SessionTracker();
  const now = Date.now();
  tracker.handleTranscript({ speaker: 'them', text: 'Invented live question in progress', timestamp: now, final: false });
  tracker.handleTranscript({ speaker: 'user', text: 'Invented partial reply', timestamp: now + 10, final: false });

  t.equal(tracker.getLastThemTurn(), 'Invented live question in progress');
  t.match(tracker.getFormattedContext(120), /\[THEM\]: Invented live question in progress/);
  t.match(tracker.getFormattedContext(120), /\[ME\]: Invented partial reply/);

  tracker.handleTranscript({ speaker: 'them', text: 'Invented final question.', timestamp: now + 20, final: true });
  t.equal(tracker.getLastThemTurn(), 'Invented final question.');
  const ctx = tracker.getFormattedContext(120);
  t.notMatch(ctx, /Invented live question in progress/, 'superseded interim is replaced once finalized');
  t.match(ctx, /\[THEM\]: Invented final question\./);
});

t.test('sentence_bias thresholds block reopening across >3.2s silence or unbounded turn durations', async (t) => {
  const thresholds = getTranscriptAssemblerThresholds({ transcriptAssemblerProfile: 'sentence_bias' } as AppState);
  t.equal(
    shouldReopenFlushedTurn({ endedSentence: false, lastUpdatedAt: 10_000, startedAt: 9_000 }, 13_300, thresholds),
    false,
    '3.3s gap exceeds sentence_bias reopenWindowMs',
  );
  t.equal(
    shouldReopenFlushedTurn({ endedSentence: false, lastUpdatedAt: 34_000, startedAt: 5_000 }, 35_000, thresholds),
    false,
    'turn older than maxTurnDurationMs does not reopen',
  );
});

t.test('flushInterimTranscript clears a trailing user interim even when no them interim is pending', async (t) => {
  const tracker = new SessionTracker();
  const base = Date.now() - 30_000;
  tracker.handleTranscript({ speaker: 'user', text: 'Invented trailing user draft', timestamp: base, final: false });
  tracker.flushInterimTranscript();
  t.notMatch(tracker.getFormattedContext(120), /Invented trailing user draft/);
});
