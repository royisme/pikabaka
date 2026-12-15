import t from 'tap';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { mockRequire } from '../../node_modules/@tapjs/mock/dist/esm/mock-require.js';
import { boundCardLines, resetCardBreaker, runAssist, runAssistWithFallback } from '../../electron/agent/assist';
import { boundContextSegments } from '../../electron/agent/context';
import { appendCardOutcome, appendGateDecision, gateLogFile, readGateDecisions } from '../../electron/agent/gateLog';
import type { GateDecision } from '../../electron/agent/gate';
import type { AgentModel } from '../../electron/agent/models';
import { CircuitBreaker } from '../../electron/lib/circuit-breaker';

interface Captured { systemPrompt?: string; content?: string; options?: { maxTokens?: number; reasoning?: string } }

function fakeModel(reply: { stopReason?: string; text?: string; errorMessage?: string; output?: number }, captured: Captured = {}): AgentModel {
    return {
        ref: { provider: 'invented', modelId: 'invented-model' },
        models: {
            getModel: () => ({ id: 'invented-model' }),
            completeSimple: async (_model: unknown, context: { systemPrompt: string; messages: { content: string }[] }, options: Captured['options']) => {
                captured.options = options;
                captured.systemPrompt = context.systemPrompt;
                captured.content = context.messages[0].content;
                return { stopReason: reply.stopReason ?? 'stop', errorMessage: reply.errorMessage, usage: reply.output === undefined ? undefined : { output: reply.output }, content: reply.text === undefined ? [] : [{ type: 'text', text: reply.text }] };
            },
        },
    } as unknown as AgentModel;
}

const input = {
    kind: 'answer_question' as const,
    lines: [
        { speaker: 'Them' as const, text: 'How would you ask   for the bill\nin this restaurant?' },
        { speaker: 'You' as const, text: 'Let me think.' },
    ],
    language: 'English',
    spokenLanguageKey: 'english-us',
    style: 'calm and polite',
    scenario: { brief: 'An invented weekly cooking class taught in Italian.', answerLanguage: 'Italian' },
};

t.test('the card prompt asks for the words to say, in the user\'s manner, without the interview block', async t => {
    const captured: Captured = {};
    const { text } = await runAssist(fakeModel({ text: 'Mi porta il conto, per favore?' }, captured), input, new AbortController().signal);
    t.equal(text, 'Mi porta il conto, per favore?');
    // A card is short: it asks for minimal thinking and leaves room for a host that thinks anyway.
    t.equal(captured.options?.reasoning, 'minimal');
    t.equal(captured.options?.maxTokens, 1024);
    t.match(captured.content, /asked how the user would say or ask something/);
    t.match(captured.content, /Say it the way this speaker would: calm and polite\./);
    t.match(captured.content, /An invented weekly cooking class taught in Italian\./);
    t.match(captured.content, /Them: How would you ask for the bill in this restaurant\?\nYou: Let me think\./);
    t.notMatch(captured.content, /STAR|S ·|SPOKEN ANSWER/);
    t.notMatch(captured.systemPrompt, /STAR|never invent facts/i);
    t.match(captured.systemPrompt, /exact words to say next/);
    t.match(captured.systemPrompt, /bracketed placeholder/);
});

t.test('an empty style falls back to the default manner', async t => {
    const captured: Captured = {};
    await runAssist(fakeModel({ text: 'Yes.' }, captured), { ...input, style: '   ' }, new AbortController().signal);
    t.match(captured.content, /Say it the way this speaker would: plain, direct and conversational\./);
});

t.test('SKIP, an empty reply and a kind without a goal give no card, and each says why', async t => {
    const signal = new AbortController().signal;
    t.match(await runAssist(fakeModel({ text: 'skip' }), input, signal), { text: undefined, skip: 'sentinel' });
    t.match(await runAssist(fakeModel({ text: 'SKIP. The question is not something I can answer.' }), input, signal), { text: undefined, skip: 'sentinel' });
    t.match(await runAssist(fakeModel({}), input, signal), { text: undefined, skip: 'empty', stop: 'stop' });
    t.match(await runAssist(fakeModel({ text: 'Anything.' }), { ...input, kind: 'nothing' }, signal), { text: undefined, skip: 'no_goal', stop: 'none' });
});

t.test('a sentence that only starts like the word skip is a card', async t => {
    const { text, skip } = await runAssist(fakeModel({ text: 'Skip the starter, thanks.' }), input, new AbortController().signal);
    t.equal(text, 'Skip the starter, thanks.');
    t.equal(skip, undefined);
});

t.test('thinking in the reply text is never a card; a reply cut off while thinking is a cut', async t => {
    const signal = new AbortController().signal;
    t.match(await runAssist(fakeModel({ text: '<think>They want a number.</think>\nAbout 80 thousand.', output: 40 }), input, signal), { text: 'About 80 thousand.', tokens: 40 });
    t.match(await runAssist(fakeModel({ text: 'They want a number.\n</think>Around 80 thousand.' }), input, signal), { text: 'Around 80 thousand.' });
    t.match(await runAssist(fakeModel({ stopReason: 'length', text: '<think>They want a number and I should', output: 1024 }), input, signal), { text: undefined, skip: 'cut', stop: 'length', tokens: 1024 });
    t.match(await runAssist(fakeModel({ stopReason: 'length', text: 'About 80 thou' }), input, signal), { text: 'About 80 thou' });
});

t.test('an aborted request gives no card and a failed request throws', async t => {
    const signal = new AbortController().signal;
    t.match(await runAssist(fakeModel({ stopReason: 'aborted' }), input, signal), { text: undefined, skip: 'aborted' });
    await t.rejects(runAssist(fakeModel({ stopReason: 'error', errorMessage: 'HTTP 429 rate limit' }), input, signal), /429/);
});

const decision = (segmentId: string, time: number): GateDecision => ({
    time, meetingId: 'meeting-1', segmentId, revision: 1, model: 'invented-decision-model', threshold: 0.7, cooldownSeconds: 30,
    help: 0.9, kind: 'answer_question', kindProbability: 0.8, latencyMs: 120, outcome: 'shown',
});

t.test('a card outcome is one id-and-number line that decision readers skip', async t => {
    const dir = await mkdtemp(path.join(tmpdir(), 'pika-gate-'));
    t.teardown(() => rm(dir, { recursive: true, force: true }));
    await mkdir(path.join(dir, 'agent'));
    appendGateDecision(dir, decision('seg-a', 1));
    appendCardOutcome(dir, { card: true, time: 2, meetingId: 'meeting-1', segmentId: 'seg-a', outcome: 'drafted', cardLatencyMs: 840, stop: 'stop', tokens: 31 });
    appendGateDecision(dir, decision('seg-b', 3));
    appendCardOutcome(dir, { card: true, time: 4, meetingId: 'meeting-1', segmentId: 'seg-b', outcome: 'error:timeout', cardLatencyMs: 15_001 });

    const lines = (await readFile(gateLogFile(dir, 'meeting-1'), 'utf8')).trim().split('\n').map(line => JSON.parse(line) as Record<string, unknown>);
    t.equal(lines.length, 4);
    t.same(lines[1], { card: true, time: 2, meetingId: 'meeting-1', segmentId: 'seg-a', outcome: 'drafted', cardLatencyMs: 840, stop: 'stop', tokens: 31 });

    const decisions = await readGateDecisions(dir, 'meeting-1', 50);
    t.same(decisions.map(entry => entry.segmentId), ['seg-b', 'seg-a']);
    t.ok(decisions.every(entry => entry.outcome === 'shown'));
    // The limit counts decisions, not card lines.
    t.same((await readGateDecisions(dir, 'meeting-1', 1)).map(entry => entry.segmentId), ['seg-b']);
});

t.test('a host that refuses the minimal-reasoning request gets the card from the plain model', async t => {
    const signal = new AbortController().signal;
    const refused = fakeModel({ stopReason: 'error', errorMessage: '400 Unsupported parameter' });
    const result = await runAssistWithFallback(refused, async () => fakeModel({ text: 'Yes, at nine.' }), input, signal);
    t.equal(result.text, 'Yes, at nine.');
    t.equal(result.plain, true);

    const first = await runAssistWithFallback(fakeModel({ text: 'Yes.' }), async () => { throw new Error('not asked'); }, input, signal);
    t.equal(first.plain, undefined);

    // A wrong key or a rate limit fails the same way without reasoning: no second request.
    await t.rejects(runAssistWithFallback(fakeModel({ stopReason: 'error', errorMessage: '401 Unauthorized' }), async () => { throw new Error('not asked'); }, input, signal), /401/);
    await t.rejects(runAssistWithFallback(refused, async () => undefined, input, signal), /400/);
});

t.test('boundCardLines and boundContextSegments cap line count and oversized segments', async t => {
    const many = Array.from({ length: 10 }, (_, idx) => ({ speaker: 'Them' as const, text: `Line ${idx}` }));
    const bounded = boundCardLines(many);
    t.same(bounded.map(l => l.text), ['Line 4', 'Line 5', 'Line 6', 'Line 7', 'Line 8', 'Line 9']);

    const longTail = `${'a'.repeat(700)} newest ending`;
    const [trimmed] = boundCardLines([{ speaker: 'Them', text: longTail }]);
    t.equal(trimmed.text.length, 500);
    t.ok(trimmed.text.startsWith('…'));
    t.ok(trimmed.text.endsWith('newest ending'));

    const segs = Array.from({ length: 50 }, (_, idx) => ({
        segmentId: `seg-${idx}`, revision: 1, speaker: 'them', text: `Invented segment ${idx} ${'x'.repeat(300)}`, timestampMs: 1000 + idx,
    }));
    const ctx = boundContextSegments(segs, 40, 2000);
    t.ok(ctx.length > 0 && ctx.length <= 40);
    t.ok(ctx.join('\n').length <= 2000);
    t.match(ctx[ctx.length - 1], /Invented segment 49/);
});

t.test('Card circuit breaker opens after consecutive failures, doubles cooldown, and resets on success or target change', async t => {
    let clock = 100_000;
    const breaker = new CircuitBreaker({ failureThreshold: 2, baseCooldownMs: 30_000, maxCooldownMs: 300_000 }, () => clock);
    const targetA = 'openai\0invented-card-a';
    const targetB = 'openai\0invented-card-b';

    t.equal(breaker.allow(targetA), true);
    t.equal(breaker.recordFailure(targetA), 0, 'single failure stays closed');
    t.equal(breaker.allow(targetA), true);

    t.equal(breaker.recordFailure(targetA), 30_000, 'second failure opens for 30s');
    t.equal(breaker.allow(targetA), false);

    t.equal(breaker.allow(targetB), true, 'changing model target resets immediately');
    t.equal(breaker.allow(targetA), true, 'switching back after reset starts clean');

    breaker.recordFailure(targetA);
    breaker.recordFailure(targetA);
    t.equal(breaker.allow(targetA), false);
    clock += 29_999;
    t.equal(breaker.allow(targetA), false);
    clock += 1;
    t.equal(breaker.allow(targetA), true, 'half-open after 30s');

    t.equal(breaker.recordFailure(targetA), 60_000, 'failed probe doubles cooldown');
    t.equal(breaker.allow(targetA), false);

    clock += 60_000;
    t.equal(breaker.allow(targetA), true);
    breaker.recordSuccess(targetA);
    t.equal(breaker.recordFailure(targetA), 0, 'success cleared consecutive failures');
});

type CompleteReply = (signal?: AbortSignal) => Promise<{ stopReason?: string; content?: Array<{ type: 'text'; text: string }> }>;
const file = (name: string) => path.resolve(`electron/${name}.ts`);

function setupDraft(t: { teardown: (fn: () => void) => void }) {
    const meetingId = 'meeting-1';
    const outcomes: Array<Record<string, unknown>> = [];
    const calls: Array<{ signal?: AbortSignal }> = [];
    const replyQueue: CompleteReply[] = [];
    const defaultReply: CompleteReply = async () => ({ stopReason: 'stop', content: [{ type: 'text', text: 'Invented card answer.' }] });
    const agentModel = {
        ref: { provider: 'invented-provider', modelId: 'invented-card-model' },
        models: {
            getModel: () => ({ id: 'invented-card-model' }),
            completeSimple: async (_catalog: unknown, _context: unknown, options: { signal?: AbortSignal }) => {
                calls.push({ signal: options.signal });
                return (replyQueue.shift() ?? defaultReply)(options.signal);
            },
        },
    };
    const state = { getCurrentMeetingId: () => meetingId };
    const credentials = {
        getAiResponseLanguage: () => 'English',
        getSttLanguageUser: () => 'english-us',
        getAnswerStyle: () => 'calm and polite',
    };
    const mod = mockRequire(file('agent/instance'), {
        electron: { app: { getPath: () => '/tmp/pika-invented' } },
        [file('main')]: { AppState: { getInstance: () => state } },
        [file('services/CredentialsManager')]: { CredentialsManager: { getInstance: () => credentials } },
        [file('services/SettingsManager')]: {
            getAnswerSources: () => ({ meetings: false, materials: false }),
            getScenario: () => undefined, MATERIALS_SEARCH_OFF: '', PAST_MEETING_SEARCH_OFF: '',
        },
        [file('db/DatabaseManager')]: { DatabaseManager: { getInstance: () => ({ getRecentSegments: () => [{ speaker: 'them', text: 'Invented question?' }] }) } },
        [file('rag/VectorStore')]: { VectorStore: class {} },
        [file('agent/MeetingAgent')]: { MeetingAgent: class {}, reportAgentError: () => {} },
        [file('agent/models')]: { resolveAgentModel: async () => ({ ok: true, model: agentModel }), createGateClassify: async () => undefined },
        [file('agent/gateLog')]: { appendCardOutcome: (_dir: string, entry: Record<string, unknown>) => { outcomes.push(entry); }, appendGateDecision: () => {} },
        [file('lib/screenshot-capture')]: { takeScreenshot: async () => '' },
        [file('lib/transcript-assembler')]: { getLivePendingSegments: () => [] },
    }) as unknown as typeof import('../../electron/agent/instance');
    resetCardBreaker();
    t.teardown(() => {
        mod.cancelActiveCard('meeting-1');
        resetCardBreaker();
    });
    return {
        ...mod, outcomes, calls,
        queueReply: (reply: CompleteReply) => { replyQueue.push(reply); },
    };
}

t.test('draftCard supersedes an in-flight card and keeps only the newest', async t => {
    const f = setupDraft(t);
    let releaseFirst!: (reply: { stopReason?: string; content?: Array<{ type: 'text'; text: string }> }) => void;
    f.queueReply(() => new Promise(resolve => { releaseFirst = resolve; }));
    const first = f.draftCard(decision('seg-1', 1));
    await new Promise(resolve => setImmediate(resolve));
    t.equal(f.calls.length, 1);

    const secondCard = await f.draftCard(decision('seg-2', 2));
    t.equal(secondCard?.segmentId, 'seg-2');
    t.equal(secondCard?.text, 'Invented card answer.');

    releaseFirst({ stopReason: 'stop', content: [{ type: 'text', text: 'Invented old card' }] });
    t.equal(await first, undefined, 'the superseded card is dropped');
    t.same(f.outcomes.map(entry => [entry.segmentId, entry.outcome]), [['seg-2', 'drafted'], ['seg-1', 'skip:superseded']]);
});

t.test('cancelActiveCard drops a card in flight for the stopped meeting', async t => {
    const f = setupDraft(t);
    let release!: (reply: { stopReason?: string; content?: Array<{ type: 'text'; text: string }> }) => void;
    f.queueReply(() => new Promise(resolve => { release = resolve; }));
    const pending = f.draftCard(decision('seg-1', 1));
    await new Promise(resolve => setImmediate(resolve));
    t.equal(f.calls.length, 1);

    f.cancelActiveCard('meeting-2');
    t.equal(await Promise.race([pending, new Promise(resolve => setImmediate(resolve)).then(() => 'pending')]), 'pending', 'another meeting does not cancel it');
    f.cancelActiveCard('meeting-1');
    release({ stopReason: 'stop', content: [{ type: 'text', text: 'Invented late card' }] });
    t.equal(await pending, undefined);
    t.same(f.outcomes.map(entry => [entry.segmentId, entry.outcome]), [['seg-1', 'skip:stopped']]);
});

t.test('draftCard timeouts count toward the breaker and skip:cooldown is logged', async t => {
    const f = setupDraft(t);
    const originalTimeout = AbortSignal.timeout;
    t.teardown(() => { AbortSignal.timeout = originalTimeout; });
    AbortSignal.timeout = () => {
        const controller = new AbortController();
        setTimeout(() => controller.abort(), 5);
        return controller.signal;
    };
    const waitForAbort: CompleteReply = signal => new Promise(resolve => {
        signal?.addEventListener('abort', () => resolve({ stopReason: 'aborted', content: [] }), { once: true });
    });
    f.queueReply(waitForAbort);
    f.queueReply(waitForAbort);

    t.equal(await f.draftCard(decision('seg-1', 1)), undefined);
    t.equal(await f.draftCard(decision('seg-2', 2)), undefined);
    t.equal(f.calls.length, 2);
    t.equal(await f.draftCard(decision('seg-3', 3)), undefined);
    t.equal(f.calls.length, 2, 'the open breaker skipped the model');
    t.same(f.outcomes.map(entry => [entry.segmentId, entry.outcome]), [['seg-1', 'timeout'], ['seg-2', 'timeout'], ['seg-3', 'skip:cooldown']]);
});
