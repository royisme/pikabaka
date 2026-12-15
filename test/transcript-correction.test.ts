import t from 'tap';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { mockRequire } from '../node_modules/@tapjs/mock/dist/esm/mock-require.js';
import {
  buildCorrectionUser,
  correctLine,
  correctTurn,
  resetCorrectionBreaker,
  resolveCorrectionTarget,
  CORRECTION_SYSTEM_PROMPT,
  type CorrectionComplete,
} from '../electron/lib/transcript-correction';
import { CircuitBreaker } from '../electron/lib/circuit-breaker';
import { upsertTranscriptSegment, type TranscriptSegment } from '../src/lib/transcriptSegments';
import TranscriptNotes from '../src/components/ui/RollingTranscript';

const quiet = () => {
  const warn = console.warn;
  console.warn = () => {};
  return () => { console.warn = warn; };
};
const line = { speaker: 'them' as const, text: 'Nous avons un 突然 pour demain matin' };
const earlier = [{ speaker: 'user' as const, text: 'Invented earlier question about the schedule.' }];
const answer = (text: string): CorrectionComplete => async () => JSON.stringify({ text });
const fixed = 'Nous avons un rendez-vous pour demain matin';

t.test('correctLine keeps unchanged text and returns a changed line', async (t) => {
  t.equal(await correctLine({ line, earlier, complete: answer(line.text) }), line.text);
  t.equal(await correctLine({ line, earlier, complete: answer(fixed) }), fixed);
  t.equal(await correctLine({ line, earlier, complete: async () => '```json\n{"text": "' + fixed + '"}\n```' }), fixed);
});

t.test('correctLine keeps the original on bad JSON, a missing field, or a runaway answer', async (t) => {
  t.teardown(quiet());
  t.equal(await correctLine({ line, earlier, complete: async () => 'not json at all' }), line.text);
  t.equal(await correctLine({ line, earlier, complete: async () => '{"text": ' }), line.text);
  t.equal(await correctLine({ line, earlier, complete: async () => '{"other": "x"}' }), line.text);
  t.equal(await correctLine({ line, earlier, complete: answer('') }), line.text);
  t.equal(await correctLine({ line, earlier, complete: answer('x'.repeat(line.text.length * 2 + 21)) }), line.text, 'more than 2x plus 20 is invalid');
  t.not(await correctLine({ line, earlier, complete: answer('x'.repeat(line.text.length * 2 + 20)) }), line.text, 'the limit itself is allowed');
  t.equal(await correctLine({ line, earlier, complete: answer('x'.repeat(Math.floor(line.text.length * 0.7) - 1)) }), line.text, 'an answer much shorter than the line dropped words');
});

t.test('correctLine keeps the original on a failed request or a timeout, and logs only a class', async (t) => {
  const logged: unknown[][] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => { logged.push(args); };
  t.teardown(() => { console.warn = warn; });
  t.equal(await correctLine({ line, earlier, complete: async () => { throw Object.assign(new Error(`Invented provider echo: ${line.text}`), { status: 401 }); } }), line.text);
  t.equal(await correctLine({ line, earlier, timeoutMs: 20, complete: () => new Promise<string>(() => {}) }), line.text, 'a request that never answers');
  t.equal(await correctLine({ line, earlier, timeoutMs: 20, complete: (_s, _u, signal) => new Promise<string>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))) }), line.text);
  t.same(logged.map((args) => args[1]), ['auth', 'timeout', 'timeout']);
  t.notOk(JSON.stringify(logged).includes('Nous avons'), 'the text is never logged');
});

t.test('correctLine skips lines shorter than two characters without a request', async (t) => {
  let calls = 0;
  const complete: CorrectionComplete = async () => { calls += 1; return '{"text": "ab"}'; };
  t.equal(await correctLine({ line: { speaker: 'user', text: ' a ' }, earlier: [], complete }), ' a ');
  t.equal(calls, 0);
});

t.test('the request carries the system prompt, the scenario, at most 6 earlier lines and the line', async (t) => {
  const seen: Array<[string, string]> = [];
  const many = Array.from({ length: 9 }, (_, i) => ({ speaker: i % 2 ? 'user' as const : 'them' as const, text: `Invented line ${i}` }));
  await correctLine({ line, earlier: many, scenario: ' Invented sales call in French ', complete: async (system, user) => { seen.push([system, user]); return '{"text": "x"}'; } });
  t.equal(seen[0][0], CORRECTION_SYSTEM_PROMPT);
  t.match(seen[0][1], /^Scenario: Invented sales call in French\n\nEarlier lines:\n/);
  t.notMatch(seen[0][1], /Invented line 2\b/);
  t.match(seen[0][1], /You: Invented line 3\nThem: Invented line 4/);
  t.match(seen[0][1], /\n\nLINE \(Them\): Nous avons un 突然 pour demain matin$/);
  t.match(buildCorrectionUser(undefined, [], { speaker: 'user', text: 'Hello' }), /^Scenario: none\n\nEarlier lines:\n\n\nLINE \(You\): Hello$/);
});

t.test('correctTurn drops a result whose revision is no longer the latest, and an unchanged one', async (t) => {
  t.equal(await correctTurn({ line, earlier, complete: answer(fixed), isLatest: () => true, targetKey: 'invented-model' }), fixed);
  t.equal(await correctTurn({ line, earlier, complete: answer(fixed), isLatest: () => false, targetKey: 'invented-model' }), null, 'stale');
  t.equal(await correctTurn({ line, earlier, complete: answer(line.text), isLatest: () => true, targetKey: 'invented-model' }), null, 'unchanged');
  let latest = 1;
  const reopened = await correctTurn({ line, earlier, complete: async () => { latest = 2; return JSON.stringify({ text: fixed }); }, isLatest: () => latest === 1, targetKey: 'invented-model' });
  t.equal(reopened, null, 'the segment was reopened while the model worked');
});

t.test('resolveCorrectionTarget does nothing when the setting is off, has no model, or the connection is not ready', async (t) => {
  const cm = (over: Partial<{ enabled: boolean; model: string; connection: object | undefined; ready: boolean }> = {}) => {
    const o = { enabled: true, model: 'invented-model', connection: { type: 'openai' }, ready: true, ...over };
    return {
      getTranscriptCorrectionEnabled: () => o.enabled,
      getTranscriptCorrectionProvider: () => 'invented-gateway',
      getTranscriptCorrectionModel: () => o.model,
      resolveConnection: () => o.connection,
      isConnectionReady: () => o.ready,
    };
  };
  t.same(resolveCorrectionTarget(cm()), { connection: { type: 'openai' }, model: 'invented-model', targetKey: 'invented-gateway\0invented-model' });
  t.equal(resolveCorrectionTarget(cm({ enabled: false })), undefined);
  t.equal(resolveCorrectionTarget(cm({ model: '  ' })), undefined);
  t.equal(resolveCorrectionTarget(cm({ connection: undefined })), undefined);
  t.equal(resolveCorrectionTarget(cm({ ready: false })), undefined);
});

t.test('a corrected revision replaces the row and carries the original; a later revision without one clears it', async (t) => {
  const first = upsertTranscriptSegment([], { final: true, text: line.text, segmentId: 'seg_a', speaker: 'them', revision: 1, translationState: 'pending' });
  t.equal(first[0].originalText, undefined);
  const corrected = upsertTranscriptSegment(first, { final: true, text: 'Fixed text', segmentId: 'seg_a', speaker: 'them', revision: 2, translationState: 'pending', originalText: line.text });
  t.equal(corrected.length, 1);
  t.same([corrected[0].sourceText, corrected[0].originalText, corrected[0].revision], ['Fixed text', line.text, 2]);
  const translated = upsertTranscriptSegment(corrected, { final: true, text: 'Fixed text', segmentId: 'seg_a', speaker: 'them', revision: 2, translationState: 'complete', translatedText: 'Texte', originalText: line.text });
  t.equal(translated[0].originalText, line.text);
  const reopened = upsertTranscriptSegment(translated, { final: true, text: 'Fixed text and more', segmentId: 'seg_a', speaker: 'them', revision: 3, translationState: 'pending' });
  t.equal(reopened[0].originalText, undefined);
});

t.test('the marker shows only on corrected rows, with the original as its tooltip', async (t) => {
  t.teardown(quiet());
  const row = (segmentId: string, originalText?: string): TranscriptSegment => ({
    segmentId, sourceText: `Invented ${segmentId}`, timestamp: 1, speakerLabel: 'Them', translationState: 'skipped', speaker: 'them', revision: 2, originalText,
  });
  const html = renderToStaticMarkup(React.createElement(TranscriptNotes, { segments: [row('plain'), row('fixed', 'Invented heard text')], displayMode: 'original' }));
  t.equal(html.split('data-corrected').length - 1, 1, 'exactly one marker');
  t.match(html, /title="Heard as: Invented heard text"/);
  t.ok(html.indexOf('Invented fixed') < html.indexOf('data-corrected'), 'the marker follows the text');
  t.ok(html.indexOf('Invented plain') < html.indexOf('Invented fixed'));
});

t.test('completeViaConnection sends lowest Gemini thinking level and falls back on 400', async (t) => {
  const seenConfigs: Array<{ thinkingConfig?: { thinkingLevel?: string } }> = [];
  const { LLMHelper } = mockRequire(path.resolve('electron/core/LLMHelper.ts'), {
    '@google/genai': {
      ThinkingLevel: { MINIMAL: 'MINIMAL', LOW: 'LOW' },
      GoogleGenAI: class {
        models = {
          generateContentStream: async (args: { config?: { thinkingConfig?: { thinkingLevel?: string } } }) => {
            seenConfigs.push(args.config ?? {});
            if (args.config?.thinkingConfig?.thinkingLevel === 'MINIMAL') {
              const err = Object.assign(new Error('Thinking level MINIMAL is not supported'), { status: 400 });
              throw err;
            }
            return (async function* () { yield { text: '{"text":"Invented fixed"}' }; })();
          },
        };
      },
    },
  }) as { LLMHelper: new () => { completeViaConnection: (c: unknown, model: string, sys: string, user: string, signal: AbortSignal) => Promise<string> } };

  const helper = new LLMHelper();
  const conn = { id: 'gemini', name: 'Gemini', type: 'gemini', baseUrl: '', apiKey: 'invented-key', headers: {} };
  const first = await helper.completeViaConnection(conn, 'gemini-3.8-flash-invented', 'sys', 'usr', new AbortController().signal);
  t.equal(first, '{"text":"Invented fixed"}');
  const second = await helper.completeViaConnection(conn, 'gemini-3.8-flash-invented', 'sys', 'usr', new AbortController().signal);
  t.equal(second, '{"text":"Invented fixed"}');
  t.same(seenConfigs.map(c => c.thinkingConfig?.thinkingLevel), ['MINIMAL', 'LOW', 'LOW'], 'caches 400 fallback to LOW on subsequent corrections');
});

t.test('completeViaConnection concurrent Gemini 400s do not skip past LOW', async (t) => {
  const seenLevels: Array<string | undefined> = [];
  const { LLMHelper } = mockRequire(path.resolve('electron/core/LLMHelper.ts'), {
    '@google/genai': {
      ThinkingLevel: { MINIMAL: 'MINIMAL', LOW: 'LOW' },
      GoogleGenAI: class {
        models = {
          generateContentStream: async (args: { config?: { thinkingConfig?: { thinkingLevel?: string } } }) => {
            const level = args.config?.thinkingConfig?.thinkingLevel;
            seenLevels.push(level);
            if (level === 'MINIMAL') {
              await new Promise(r => setTimeout(r, 15));
              throw Object.assign(new Error('Thinking level MINIMAL is not supported'), { status: 400 });
            }
            return (async function* () { yield { text: '{"text":"Invented concurrent"}' }; })();
          },
        };
      },
    },
  }) as { LLMHelper: new () => { completeViaConnection: (c: unknown, model: string, sys: string, user: string, signal: AbortSignal) => Promise<string> } };

  const helper = new LLMHelper();
  const conn = { id: 'gemini', name: 'Gemini', type: 'gemini', baseUrl: '', apiKey: 'invented-key', headers: {} };
  const [a, b] = await Promise.all([
    helper.completeViaConnection(conn, 'gemini-3.9-flash-invented', 'sys', 'u1', new AbortController().signal),
    helper.completeViaConnection(conn, 'gemini-3.9-flash-invented', 'sys', 'u2', new AbortController().signal),
  ]);
  t.equal(a, '{"text":"Invented concurrent"}');
  t.equal(b, '{"text":"Invented concurrent"}');
  t.same(seenLevels, ['MINIMAL', 'MINIMAL', 'LOW', 'LOW'], 'both fall back to LOW rather than advancing to undefined');
});

t.test('translateTranscriptText concurrent Gemini 400s on a one-setting model retry without thinking', async (t) => {
  const budgets: Array<number | undefined> = [];
  const { LLMHelper } = mockRequire(path.resolve('electron/core/LLMHelper.ts'), {
    '@google/genai': {
      ThinkingLevel: { MINIMAL: 'MINIMAL', LOW: 'LOW' },
      GoogleGenAI: class {
        models = {
          generateContent: async (args: { config?: { thinkingConfig?: { thinkingBudget?: number } } }) => {
            const budget = args.config?.thinkingConfig?.thinkingBudget;
            budgets.push(budget);
            if (budget === 0) {
              await new Promise(r => setTimeout(r, 15));
              throw Object.assign(new Error('Thinking budget 0 is not supported'), { status: 400 });
            }
            return { text: 'Invented translation' };
          },
        };
      },
    },
  }) as { LLMHelper: new () => { translateTranscriptText: (request: unknown) => Promise<string> } };

  const helper = new LLMHelper();
  const request = {
    provider: 'connection',
    model: 'gemini-2.5-flash-invented-400',
    prompt: 'Translate to English',
    sourceText: 'Invented source text',
    connection: { type: 'gemini', baseUrl: '', apiKey: 'invented-key', headers: {} },
  };
  const [a, b] = await Promise.all([
    helper.translateTranscriptText(request),
    helper.translateTranscriptText({ ...request, sourceText: 'Invented other source text' }),
  ]);
  t.equal(a, 'Invented translation');
  t.equal(b, 'Invented translation');
  t.same(budgets, [0, 0, undefined, undefined], 'both requests retried without the refused setting');
});

t.test('completeViaConnection OpenAI path disables retries and throws on aborted stream', async (t) => {
  const seenOptions: Array<{ maxRetries?: number; signal?: AbortSignal }> = [];
  let shouldAbort = false;
  const { LLMHelper } = mockRequire(path.resolve('electron/core/LLMHelper.ts'), {
    openai: class {
      chat = {
        completions: {
          create: async (_body: unknown, opts: { maxRetries?: number; signal?: AbortSignal }) => {
            seenOptions.push(opts);
            if (!shouldAbort) {
              return (async function* () { yield { choices: [{ delta: { content: '{"text":"Invented openai"}' } }] }; })();
            }
            return (async function* () {
              yield { choices: [{ delta: { content: '{"text":"partial' } }] };
              // Simulate OpenAI SDK returning cleanly after abort instead of throwing.
              await new Promise(r => setTimeout(r, 10));
            })();
          },
        },
      };
    },
  }) as { LLMHelper: new () => { completeViaConnection: (c: unknown, model: string, sys: string, user: string, signal: AbortSignal) => Promise<string> } };

  const helper = new LLMHelper();
  const conn = { id: 'openai', name: 'OpenAI', type: 'openai', baseUrl: 'https://example.invalid/v1', apiKey: 'invented-key', headers: {} };
  t.equal(await helper.completeViaConnection(conn, 'invented-openai-model', 'sys', 'usr', new AbortController().signal), '{"text":"Invented openai"}');
  t.equal(seenOptions[0].maxRetries, 0);

  shouldAbort = true;
  const ac = new AbortController();
  const promise = helper.completeViaConnection(conn, 'invented-openai-model', 'sys', 'usr', ac.signal);
  setTimeout(() => ac.abort(), 2);
  await t.rejects(promise, /abort/i);
});

t.test('correction circuit breaker opens after 3 failures, cools down with single probe, and resets on target change', async (t) => {
  t.teardown(quiet());
  t.teardown(() => resetCorrectionBreaker());
  let clock = 100_000;
  const breaker = new CircuitBreaker({ failureThreshold: 3, baseCooldownMs: 30_000, maxCooldownMs: 300_000, probeGating: true }, () => clock);
  let provider = 'invented-gateway';
  let model = 'invented-broken-model';
  const cm = {
    getTranscriptCorrectionEnabled: () => true,
    getTranscriptCorrectionProvider: () => provider,
    getTranscriptCorrectionModel: () => model,
    resolveConnection: () => ({ type: 'openai' }),
    isConnectionReady: () => true,
  };

  let calls = 0;
  const fail = async () => { calls += 1; throw Object.assign(new Error('timed out'), { name: 'TimeoutError' }); };
  for (let i = 0; i < 3; i += 1) {
    const target = resolveCorrectionTarget(cm, breaker);
    t.ok(target);
    await correctTurn({ line, earlier, complete: fail, isLatest: () => true, breaker, targetKey: target!.targetKey });
  }
  t.equal(calls, 3);
  t.equal(resolveCorrectionTarget(cm, breaker), undefined, 'breaker opens after 3 consecutive failures');

  // Target change resets immediately without waiting for cooldown.
  model = 'invented-healthy-model';
  t.ok(resolveCorrectionTarget(cm, breaker), 'changing model resets breaker');

  // Back on a broken target, probe after 30s allows one call at a time and doubles cooldown on failure.
  provider = 'invented-gateway-2';
  for (let i = 0; i < 3; i += 1) {
    const target = resolveCorrectionTarget(cm, breaker);
    t.ok(target);
    await correctTurn({ line, earlier, complete: fail, isLatest: () => true, breaker, targetKey: target!.targetKey });
  }
  t.equal(resolveCorrectionTarget(cm, breaker), undefined);
  clock += 30_000;

  let releaseProbe!: () => void;
  const probeTarget = resolveCorrectionTarget(cm, breaker);
  t.ok(probeTarget);
  const probeDone = correctTurn({
    line,
    earlier,
    complete: () => new Promise<string>((_, reject) => { releaseProbe = () => reject(new Error('network down')); }),
    isLatest: () => true,
    breaker,
    targetKey: probeTarget!.targetKey,
  });
  t.equal(resolveCorrectionTarget(cm, breaker), undefined, 'while probe is in flight, concurrent turns are skipped');
  releaseProbe();
  await probeDone;
  clock += 59_999;
  t.equal(resolveCorrectionTarget(cm, breaker), undefined, 'failed probe doubled cooldown to 60s');
  clock += 1;
  const afterSixty = resolveCorrectionTarget(cm, breaker);
  t.ok(afterSixty, 'probe allowed after 60s');
  // A 1-char turn skips complete() and must not close an open breaker without probing.
  t.equal(await correctTurn({ line: { speaker: 'them', text: 'a' }, earlier, complete: answer(fixed), isLatest: () => true, breaker, targetKey: afterSixty.targetKey }), null);
  t.equal(breaker.recordFailure(afterSixty.targetKey), 120_000, '1-char turn did not reset failure count');
  clock += 120_000;
  const afterOneTwenty = resolveCorrectionTarget(cm, breaker);
  t.ok(afterOneTwenty, 'probe allowed after 120s');
  await correctTurn({ line, earlier, complete: answer(fixed), isLatest: () => true, breaker, targetKey: afterOneTwenty.targetKey });
  t.ok(resolveCorrectionTarget(cm, breaker), 'successful probe resets breaker');
});

t.test('bad JSON does not trip the module-level correction circuit breaker', async (t) => {
  t.teardown(quiet());
  t.teardown(() => resetCorrectionBreaker());
  const cm = {
    getTranscriptCorrectionEnabled: () => true,
    getTranscriptCorrectionProvider: () => 'invented-gateway',
    getTranscriptCorrectionModel: () => 'invented-model',
    resolveConnection: () => ({ type: 'openai' }),
    isConnectionReady: () => true,
  };
  for (let i = 0; i < 4; i += 1) {
    const target = resolveCorrectionTarget(cm);
    t.ok(target);
    await correctTurn({ line, earlier, complete: async () => 'not-json', isLatest: () => true, targetKey: target!.targetKey });
  }
  t.ok(resolveCorrectionTarget(cm), 'non-transport JSON parse failure keeps breaker closed');
});

t.test('resolveCorrectionTarget returns the targetKey correctTurn feeds the breaker', async (t) => {
  t.teardown(quiet());
  const clock = 50_000;
  const breaker = new CircuitBreaker({ failureThreshold: 1, baseCooldownMs: 30_000, maxCooldownMs: 300_000, probeGating: true }, () => clock);
  const cm = {
    getTranscriptCorrectionEnabled: () => true,
    getTranscriptCorrectionProvider: () => 'invented-gateway',
    getTranscriptCorrectionModel: () => 'invented-model',
    resolveConnection: () => ({ type: 'openai' }),
    isConnectionReady: () => true,
  };
  const target = resolveCorrectionTarget(cm, breaker);
  t.equal(target?.targetKey, 'invented-gateway\0invented-model');
  await correctTurn({
    line, earlier, isLatest: () => true, breaker, targetKey: target!.targetKey,
    complete: async () => { throw new Error('network down'); },
  });
  t.equal(resolveCorrectionTarget(cm, breaker), undefined, 'the returned targetKey opened the breaker');
});

t.test('concurrent failures on an already-open breaker keep the 30s cooldown', async (t) => {
  let clock = 100_000;
  const breaker = new CircuitBreaker({ failureThreshold: 3, baseCooldownMs: 30_000, maxCooldownMs: 300_000, probeGating: true }, () => clock);
  const key = 'invented-provider\0invented-model';
  for (let i = 0; i < 6; i += 1) t.equal(breaker.allow(key), true, 'all six requests passed before any failed');
  t.same(Array.from({ length: 6 }, () => breaker.recordFailure(key)), [0, 0, 30_000, 0, 0, 0]);
  clock += 29_999;
  t.equal(breaker.allow(key), false);
  clock += 1;
  t.equal(breaker.allow(key), true, 'the cooldown stayed 30s, not 240s');
});
