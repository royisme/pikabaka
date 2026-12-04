import t from 'tap';
import { Gate, type GateDecision } from '../../electron/agent/gate';

// A decision that passed starts the cooldown; a card that never reached the screen gives it back.
function makeGate() {
    let clock = 1_000_000;
    const decisions: GateDecision[] = [];
    let wake: (() => void) | undefined;
    const gate = new Gate({
        getClassifier: () => async () => ({ help: 0.9, kind: 'answer_question', kindProbability: 0.9 }),
        getSettings: () => ({ mode: 'on', threshold: 0.5, cooldownSeconds: 60, model: 'invented' }),
        now: () => clock,
        getSegmentRevision: () => 1,
        isMeetingActive: () => true,
        getLines: () => [{ speaker: 'Them', text: 'An invented question?' }],
        getUserLanguage: () => 'english-us',
        getScenario: () => undefined,
        log: decision => { decisions.push(decision); wake?.(); },
    });
    const next = async (advanceMs: number) => {
        clock += advanceMs;
        const seen = decisions.length;
        const done = new Promise<void>(resolve => { wake = resolve; });
        gate.onSegment({ meetingId: 'm1', segmentId: `s${seen}`, revision: 1 });
        await done;
        return decisions[decisions.length - 1];
    };
    return { gate, next };
}

t.test('without a failed card the cooldown holds', async t => {
    const { next } = makeGate();
    t.equal((await next(0)).outcome, 'shown');
    t.equal((await next(10_000)).outcome, 'cooldown');
});

t.test('a failed card gives the cooldown back', async t => {
    const { gate, next } = makeGate();
    const shown = await next(0);
    gate.cardFailed(shown.time);
    t.equal((await next(10_000)).outcome, 'shown');
});

t.test('a failed card gives back only the cooldown it started', async t => {
    const { gate, next } = makeGate();
    const first = await next(0);
    t.equal((await next(61_000)).outcome, 'shown');
    gate.cardFailed(first.time);
    t.equal((await next(1_000)).outcome, 'cooldown');
});
