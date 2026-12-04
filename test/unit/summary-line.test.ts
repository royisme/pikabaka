import t from 'tap';
import { summaryLine } from '../../src/lib/summaryLine';

t.test('the first prose line, without the heading above it', t => {
    t.equal(summaryLine('# Overview\n\nThe lecture covered hash tables.\n- collisions and chaining'), 'The lecture covered hash tables.');
    t.end();
});

t.test('headings, empty lines and rules are skipped; list markers, bold and code are stripped', t => {
    t.equal(summaryLine('## Plan\n\n---\n1. **Read** chapter `11` before Thursday.\n- Do exercises'), 'Read chapter 11 before Thursday.');
    t.equal(summaryLine('* Bring the printed map'), 'Bring the printed map');
    t.equal(summaryLine('   \n### Notes\n2) Call the supplier'), 'Call the supplier');
    t.end();
});

t.test('no prose line means no text, nothing is invented', t => {
    t.equal(summaryLine('# Only a heading\n\n---\n- \n'), '');
    t.equal(summaryLine(''), '');
    t.equal(summaryLine(undefined), '');
    t.end();
});
