import { app } from 'electron';
import { readFile } from 'node:fs/promises';
import { AppState } from '../main';
import { CredentialsManager } from '../services/CredentialsManager';
import { getAnswerSources, getScenario, MATERIALS_SEARCH_OFF, PAST_MEETING_SEARCH_OFF } from '../services/SettingsManager';
import { DatabaseManager } from '../db/DatabaseManager';
import { VectorStore } from '../rag/VectorStore';
import { MeetingAgent } from './MeetingAgent';
import { resolveAgentModel, createGateClassify } from './models';
import { Gate, type GateClassify, type GateDecision } from './gate';
import { boundCardLines, cardBreaker, runAssistWithFallback, type AssistCard, type AssistResult } from './assist';
import { randomUUID } from 'node:crypto';
import { ApprovalBroker } from './approval';
import { appendCardOutcome, appendGateDecision, type CardOutcome } from './gateLog';
import { reportAgentError } from './MeetingAgent';
import { classifyTranslationError } from '../transcript/translationError';
import { takeScreenshot } from '../lib/screenshot-capture';
import { getLivePendingSegments } from '../lib/transcript-assembler';

let instance: MeetingAgent | undefined;
const broker = new ApprovalBroker();

export function getApprovalBroker(): ApprovalBroker { return broker; }

export function getMeetingAgent(): MeetingAgent {
  if (instance) return instance;
  const state = AppState.getInstance();
  let vectorStore: VectorStore | undefined;
  instance = new MeetingAgent({
    userDataDir: app.getPath('userData'),
    local: {
      broker,
      getRoot: () => CredentialsManager.getInstance().getAgentWorkspaceRoot(),
      getStartTimeMs: meetingId => DatabaseManager.getInstance().getMeetingDetails(meetingId)?.startTimeMs ?? Date.now(),
      dataDir: app.getPath('userData'),
    },
    getModelConfigSource: () => ({ resolve: () => resolveAgentModel(CredentialsManager.getInstance()) }),
    recentSegments: (id, sinceMs) => {
      const saved = DatabaseManager.getInstance().getRecentSegments(id, sinceMs);
      if (id !== state.getCurrentMeetingId()) return saved;
      const byId = new Map(saved.map(segment => [segment.segmentId, segment]));
      for (const live of getLivePendingSegments(state)) {
        if (live.timestampMs >= sinceMs) byId.set(live.segmentId, live);
      }
      return [...byId.values()].sort((a, b) => a.timestampMs - b.timestampMs);
    },
    searchSegments: (id, query, limit) => DatabaseManager.getInstance().searchSegments(id, query, limit),
    searchMeetings: async query => {
      if (!getAnswerSources().meetings) return PAST_MEETING_SEARCH_OFF;
      const rag = state.getRAGManager();
      if (!rag?.isReady()) throw new Error('Meeting search unavailable');
      const manager = DatabaseManager.getInstance();
      const db = manager.getDb();
      if (!db) throw new Error('Database not initialized');
      vectorStore ??= new VectorStore(db, manager.getDbPath(), manager.getExtPath());
      const pipeline = rag.getEmbeddingPipeline();
      const embedding = await pipeline.getEmbeddingForQuery(query);
      const chunks = await vectorStore.searchSimilar(embedding, {
        limit: 16, minSimilarity: 0.25, providerName: pipeline.getActiveProviderName(),
      });
      return JSON.stringify(chunks.filter(chunk => chunk.meetingId !== state.getCurrentMeetingId() && chunk.meetingId !== 'live-meeting-current').slice(0, 8).map(chunk => ({
        meetingId: chunk.meetingId, text: chunk.text, startMs: chunk.startMs, endMs: chunk.endMs,
      })));
    },
    searchMaterials: async query => {
      if (!getAnswerSources().materials) return MATERIALS_SEARCH_OFF;
      const knowledge = state.getKnowledgeOrchestrator();
      if (!knowledge) throw new Error('Materials search unavailable');
      const passages = await knowledge.searchMaterials(query);
      return passages.length ? JSON.stringify(passages) : 'No notes or documents match that question.';
    },
    captureScreenshot: async () => ({
      data: (await readFile(await takeScreenshot(state, false))).toString('base64'), mimeType: 'image/png',
    }),
  });
  return instance;
}

let gate: Gate | undefined;
let classifier: GateClassify | undefined;
let classifierFor = '';

/** Builds the decision-model classifier for the current settings; the gate itself reads it synchronously. */
export async function refreshGate(): Promise<void> {
  const cm = CredentialsManager.getInstance();
  const signature = [cm.getAgentGateModel(), cm.getAgentGateBaseUrl(), cm.getAgentGateApiKey()].join('\n');
  if (signature === classifierFor) return;
  classifierFor = signature;
  classifier = await createGateClassify(cm).catch((error): undefined => { reportAgentError(error); return undefined; });
}

export function getGate(): Gate {
  if (gate) return gate;
  const cm = CredentialsManager.getInstance();
  const manager = () => DatabaseManager.getInstance();
  gate = new Gate({
    getClassifier: () => classifier,
    getSettings: () => ({
      mode: cm.getAgentGateMode(),
      threshold: cm.getAgentGateThreshold(),
      cooldownSeconds: cm.getAgentGateCooldownSeconds(),
      model: cm.getAgentGateModel(),
    }),
    now: () => Date.now(),
    getSegmentRevision: (meetingId, segmentId) => manager().getSegmentRevision(meetingId, segmentId),
    isMeetingActive: meetingId => AppState.getInstance().getCurrentMeetingId() === meetingId,
    getLines: meetingId => boundCardLines(
      manager().getRecentSegments(meetingId, Date.now() - 3 * 60_000)
        .map(segment => ({ speaker: segment.speaker === 'user' ? 'You' as const : 'Them' as const, text: segment.text })),
    ),
    getUserLanguage: () => cm.getSttLanguageUser(),
    getScenario: () => getScenario()?.brief?.trim() || undefined,
    log: decision => appendGateDecision(app.getPath('userData'), decision),
  });
  return gate;
}

const CARD_TIMEOUT_MS = 15_000;
let activeCard: { meetingId: string; controller: AbortController; reason?: 'superseded' | 'stopped' } | undefined;

export function cancelActiveCard(meetingId: string): void {
  if (!activeCard || activeCard.meetingId !== meetingId) return;
  activeCard.reason = 'stopped';
  activeCard.controller.abort();
  activeCard = undefined;
}

/** Drafts the card for a gate decision that passed (mode on); undefined when there is nothing to say. */
export async function draftCard(decision: GateDecision): Promise<AssistCard | undefined> {
  const state = AppState.getInstance();
  const cm = CredentialsManager.getInstance();
  if (!decision.kind || state.getCurrentMeetingId() !== decision.meetingId) return undefined;
  if (activeCard) {
    activeCard.reason = 'superseded';
    activeCard.controller.abort();
  }
  const card: NonNullable<typeof activeCard> = { meetingId: decision.meetingId, controller: new AbortController() };
  activeCard = card;
  const started = Date.now();
  const timeoutSignal = AbortSignal.timeout(CARD_TIMEOUT_MS);
  const signal = AbortSignal.any([timeoutSignal, card.controller.signal]);
  let targetKey = '';
  const record = (outcome: CardOutcome['outcome'], result?: AssistResult & { plain?: true }, status?: number) => {
    try {
      appendCardOutcome(app.getPath('userData'), { card: true, time: Date.now(), meetingId: decision.meetingId, segmentId: decision.segmentId, outcome, cardLatencyMs: Date.now() - started, stop: result?.stop, tokens: result?.tokens, plain: result?.plain, status });
    } catch { /* a full disk must not stop the card */ }
  };
  try {
    const resolved = await resolveAgentModel(cm, 'card', true);
    if (!resolved.ok) { record('error:no_model'); return undefined; }
    targetKey = `${resolved.model.ref.provider}\0${resolved.model.ref.modelId}`;
    if (!cardBreaker.allow(targetKey)) { record('skip:cooldown'); return undefined; }
    if (card.controller.signal.aborted || state.getCurrentMeetingId() !== decision.meetingId) {
      record(`skip:${card.reason ?? 'meeting_ended'}`);
      return undefined;
    }
    const lines = DatabaseManager.getInstance().getRecentSegments(decision.meetingId, Date.now() - 3 * 60_000)
      .map(segment => ({ speaker: segment.speaker === 'user' ? 'You' as const : 'Them' as const, text: segment.text }));
    const plainModel = async () => { const plain = await resolveAgentModel(cm, 'card'); return plain.ok ? plain.model : undefined; };
    const result = await runAssistWithFallback(resolved.model, plainModel, { kind: decision.kind, lines, language: cm.getAiResponseLanguage(), spokenLanguageKey: cm.getSttLanguageUser(), style: cm.getAnswerStyle(), scenario: getScenario() }, signal);
    if (card.controller.signal.aborted || state.getCurrentMeetingId() !== decision.meetingId) {
      record(`skip:${card.reason ?? 'meeting_ended'}`, result);
      return undefined;
    }
    if (!result.text) {
      if (timeoutSignal.aborted || result.skip === 'aborted') {
        cardBreaker.recordFailure(targetKey);
        record('timeout', result);
      } else {
        cardBreaker.recordSuccess(targetKey);
        record(`skip:${result.skip ?? 'empty'}`, result);
      }
      return undefined;
    }
    cardBreaker.recordSuccess(targetKey);
    record('drafted', result);
    return { id: randomUUID(), meetingId: decision.meetingId, segmentId: decision.segmentId, kind: decision.kind, text: result.text, time: Date.now() };
  } catch (error) {
    if (card.controller.signal.aborted || state.getCurrentMeetingId() !== decision.meetingId) {
      record(`skip:${card.reason ?? 'meeting_ended'}`);
      return undefined;
    }
    if (targetKey) cardBreaker.recordFailure(targetKey);
    // The HTTP status in the provider's message is a number, safe for the log; the message itself is not kept.
    const status = /\b[45]\d\d\b/.exec(error instanceof Error ? error.message : '')?.[0];
    record(timeoutSignal.aborted ? 'timeout' : `error:${classifyTranslationError(error)}`, undefined, status ? Number(status) : undefined);
    reportAgentError(error, decision.meetingId);
    return undefined;
  } finally {
    if (activeCard === card) activeCard = undefined;
  }
}
