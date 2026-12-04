import t from 'tap';
import * as ReactQuery from '@tanstack/react-query';
import { modelUsesHost } from '../helpers/modelUsesHost';


const own = { connectionId: 'invented-gateway', model: 'invented-model' };
const other = { connectionId: 'invented-other', model: 'invented-other-model' };

t.test('Also used by names the other jobs that resolve to the same saved connection and model', async t => {
    // Summaries and the agent have no connection of their own, so they inherit quick answers.
    const inheriting = { chat: own, summary: { connectionId: '', model: '' }, agent: { connectionId: '', model: '' } };
    const expected: Record<'chat' | 'summary' | 'agent', string | null> = {
        chat: 'Also used by: Summaries, Agent',
        summary: 'Also used by: Quick answers, Agent',
        agent: 'Also used by: Quick answers, Summaries',
    };
    for (const job of ['chat', 'summary', 'agent'] as const) {
        const host = modelUsesHost(job, inheriting);
        t.teardown(host.unmount);
        t.ok(host.html().includes(expected[job]!), `${job}: names the inheriting jobs`);
    }

    // An explicit identical choice counts; a different one does not.
    const explicit = { chat: own, summary: { ...own }, agent: other };
    for (const [job, line] of [['chat', 'Also used by: Summaries'], ['summary', 'Also used by: Quick answers'], ['agent', null]] as const) {
        const host = modelUsesHost(job, explicit);
        t.teardown(host.unmount);
        if (line) t.ok(host.html().includes(line), `${job}: only the shared job is named`);
        else t.notMatch(host.html(), 'Also used by', 'a job with a model of its own names nobody');
    }

    // Quick answers unset: nobody inherits it, so no row claims a companion.
    for (const job of ['chat', 'summary', 'agent'] as const) {
        const host = modelUsesHost(job, { chat: { connectionId: '', model: '' }, summary: own, agent: other });
        t.teardown(host.unmount);
        t.notMatch(host.html(), 'Also used by', `${job}: an unset quick answers row shares nothing`);
    }
});

t.test('cards without a model of their own run on the agent row', async t => {
    const uses = { chat: own, agent: other, card: { connectionId: '', model: '' } };
    const agent = modelUsesHost('agent', uses);
    t.teardown(agent.unmount);
    t.ok(agent.html().includes('Also used by: Cards'));
    const card = modelUsesHost('card', uses);
    t.teardown(card.unmount);
    t.ok(card.html().includes('Also used by: Agent'));
    t.match(card.html(), 'Same as agent');
});

t.test('a job alone shows no Also used by line', async t => {
    for (const job of ['chat', 'summary', 'agent'] as const) {
        const host = modelUsesHost(job, { chat: own, summary: other, agent: { connectionId: 'invented-other', model: 'invented-agent-model' } });
        t.teardown(host.unmount);
        t.notMatch(host.html(), 'Also used by', `${job}: no shared connection and model`);
    }
});

t.test('Test runs on one click and shows the real timing', async t => {
    const host = modelUsesHost('summary');
    t.teardown(host.unmount);
    t.notMatch(host.html(), 'Answered:', 'nothing to show before a test');
    host.click('Test');
    await host.settle();
    const html = host.html().replaceAll('<!-- -->', '');
    t.match(html, 'Answered: Invented reply');
    t.match(html, 'Ready');
    t.match(html, 'First token: 0.0 s. Total: 0.0 s.');
});

t.test('a failed Test shows the real error under the row', async t => {
    const host = modelUsesHost('summary', {}, {
        modelTest: async () => ({ success: false, error: 'Invented test refusal' }),
    });
    t.teardown(host.unmount);
    host.click('Test');
    await host.settle();
    t.match(host.html(), 'Not working');
    t.match(host.html(), 'Invented test refusal');
});

// The summary row starts on a saved choice of its own; each test below drives the picker's callbacks as the field would.
const chosen = { connectionId: 'invented-gateway', model: 'invented-model' };
function savingHost(job: 'summary' | 'agent' = 'summary', saved: { connectionId: string; model: string; supportsImages?: boolean } = chosen, result: { success: boolean; error?: string } = { success: true }) {
    const calls: unknown[] = [];
    const set = async (use: unknown) => { calls.push(use); return result; };
    const host = modelUsesHost(job, { [job]: saved }, { summaryModelSet: set, agentModelSet: set });
    const picker = () => host.component('ConnectionModelPicker').props as {
        model: string;
        onChange: (next: { connectionId: string; model: string }) => void;
        onModelSelect: (next: { connectionId: string; model: string }) => void;
        onModelBlur: (next: { connectionId: string; model: string }) => void;
    };
    return { host, calls, picker };
}

t.test('choosing "Same as" saves at once', async t => {
    const { host, calls, picker } = savingHost();
    t.teardown(host.unmount);
    picker().onChange({ connectionId: '', model: '' });
    await host.settle();
    t.same(calls, [{ connectionId: '', model: '' }]);
});

t.test('typing in the model field saves nothing; leaving the field saves what was typed', async t => {
    const { host, calls, picker } = savingHost();
    t.teardown(host.unmount);
    picker().onChange({ connectionId: chosen.connectionId, model: 'invented-mo' });
    picker().onChange({ connectionId: chosen.connectionId, model: 'invented-model-two' });
    await host.settle();
    t.same(calls, [], 'a half-typed id never reaches a running meeting');
    t.equal(picker().model, 'invented-model-two');
    picker().onModelBlur({ connectionId: chosen.connectionId, model: '  invented-model-two ' });
    await host.settle();
    t.same(calls, [{ connectionId: chosen.connectionId, model: 'invented-model-two' }], 'saved trimmed, once');
    t.notMatch(host.html(), 'Not saved yet');
});

t.test('a model picked from the list or entered with Enter saves', async t => {
    const { host, calls, picker } = savingHost();
    t.teardown(host.unmount);
    picker().onChange({ connectionId: chosen.connectionId, model: 'invented-picked' });
    picker().onModelSelect({ connectionId: chosen.connectionId, model: 'invented-picked' });
    await host.settle();
    t.same(calls, [{ connectionId: chosen.connectionId, model: 'invented-picked' }]);
});

t.test('leaving the field without a change, or with nothing in it, saves nothing', async t => {
    const { host, calls, picker } = savingHost();
    t.teardown(host.unmount);
    picker().onModelBlur(chosen);
    picker().onModelBlur({ connectionId: chosen.connectionId, model: '   ' });
    await host.settle();
    t.same(calls, []);
});

t.test('a new connection waits for a model before it saves, and says so', async t => {
    const { host, calls, picker } = savingHost();
    t.teardown(host.unmount);
    picker().onChange({ connectionId: 'invented-other', model: '' });
    await host.settle();
    t.same(calls, [], 'a connection with no model would break the job');
    t.match(host.html(), 'Not saved yet: choose a model to finish');
    picker().onModelBlur({ connectionId: 'invented-other', model: '' });
    t.same(calls, [], 'leaving the empty field changes nothing');
    picker().onChange({ connectionId: 'invented-other', model: 'invented-other-model' });
    picker().onModelSelect({ connectionId: 'invented-other', model: 'invented-other-model' });
    await host.settle();
    t.same(calls, [{ connectionId: 'invented-other', model: 'invented-other-model' }]);
    t.notMatch(host.html(), 'Not saved yet');
});

t.test('choosing the saved connection again drops the pending one and shows the saved model', async t => {
    const { host, calls, picker } = savingHost();
    t.teardown(host.unmount);
    picker().onChange({ connectionId: 'invented-other', model: '' });
    t.match(host.html(), 'Not saved yet');
    // The picker clears the model when the connection changes, so this is what choosing the original one sends.
    picker().onChange({ connectionId: chosen.connectionId, model: '' });
    await host.settle();
    t.notMatch(host.html(), 'Not saved yet');
    t.equal(picker().model, chosen.model, 'the saved model shows');
    t.same(calls, [], 'nothing was saved: the saved choice is unchanged');
});

t.test('committing B and then A before B returns still saves A', async t => {
    const calls: unknown[] = [];
    const replies: Array<() => void> = [];
    const set = (use: unknown) => { calls.push(use); return new Promise<{ success: boolean }>(resolve => replies.push(() => resolve({ success: true }))); };
    const host = modelUsesHost('summary', { summary: chosen }, { summaryModelSet: set });
    t.teardown(host.unmount);
    const picker = () => host.component('ConnectionModelPicker').props as { onModelSelect: (next: { connectionId: string; model: string }) => void };
    picker().onModelSelect({ connectionId: chosen.connectionId, model: 'invented-b' });
    picker().onModelSelect(chosen);
    await host.settle();
    t.same(calls, [{ connectionId: chosen.connectionId, model: 'invented-b' }, chosen], 'the second commit is not skipped as "unchanged"');
    replies.forEach(reply => reply());
    await host.settle();
    picker().onModelSelect(chosen);
    await host.settle();
    t.equal(calls.length, 2, 'once both replies are in, the saved value is the reference again');
});

t.test('a refused save keeps what was typed and shows the real error', async t => {
    const { host, calls, picker } = savingHost('summary', chosen, { success: false, error: 'Invented save refusal' });
    t.teardown(host.unmount);
    picker().onChange({ connectionId: chosen.connectionId, model: 'invented-typed' });
    picker().onModelSelect({ connectionId: chosen.connectionId, model: 'invented-typed' });
    await host.settle();
    t.equal(calls.length, 1);
    t.match(host.html(), 'Invented save refusal');
    t.equal(picker().model, 'invented-typed', 'the field is not reverted');
});

t.test('the agent image switch saves with the same connection and model', async t => {
    const { host, calls } = savingHost('agent', { ...chosen, supportsImages: false });
    t.teardown(host.unmount);
    const control = host.component('Switch').props as { label: string; checked: boolean; onChange: (next: boolean) => void };
    t.equal(control.label, 'This model reads images');
    t.equal(control.checked, false);
    control.onChange(true);
    await host.settle();
    t.same(calls, [{ ...chosen, supportsImages: true }]);
});

t.test('no row has a Save button', async t => {
    // Quick answers also holds the answer settings below its model line, which have their own Save.
    for (const job of ['summary', 'agent', 'card'] as const) {
        const host = modelUsesHost(job);
        t.teardown(host.unmount);
        t.notMatch(host.html(), /<button[^>]*>Save<\/button>/, `${job}: a change saves when it is made`);
    }
});
