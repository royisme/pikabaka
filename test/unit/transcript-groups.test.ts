import t from 'tap';
import { groupTranscriptBySpeaker } from '../../src/lib/transcriptGroups';

const line = (speaker: string, text: string, timestamp: number) => ({ speaker, text, timestamp });

t.test('consecutive segments by one speaker become one paragraph with the first time', t => {
    const groups = groupTranscriptBySpeaker([
        line('them', 'The cost depends on the load factor.', 1000),
        line('them', 'Items divided by slots.', 4000),
        line('user', 'What happens on a collision?', 9000),
        line('them', 'Resize at a threshold.', 12000),
        line('them', 'Say 0.75.', 15000),
        line('user', 'Got it.', 18000),
        line('user', 'Thanks.', 21000),
    ]);
    t.same(groups.map(g => [g.speaker, g.timestamp, g.text]), [
        ['them', 1000, 'The cost depends on the load factor. Items divided by slots.'],
        ['user', 9000, 'What happens on a collision?'],
        ['them', 12000, 'Resize at a threshold. Say 0.75.'],
        ['user', 18000, 'Got it. Thanks.'],
    ]);
    t.same(groups.map(g => g.indices), [[0, 1], [2], [3, 4], [5, 6]], 'every segment is still reachable for its translation');
    t.end();
});

t.test('the same speaker after another speaker starts a new paragraph', t => {
    const groups = groupTranscriptBySpeaker([line('user', 'First.', 1), line('them', 'Second.', 2), line('user', 'Third.', 3)]);
    t.equal(groups.length, 3);
    t.end();
});

t.test('no segments, no paragraphs', t => {
    t.same(groupTranscriptBySpeaker([]), []);
    t.end();
});
