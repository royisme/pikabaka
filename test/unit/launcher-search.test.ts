import t from 'tap';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { pillKeyAction } from '../../src/components/TopSearchPill';
import { filterMeetings } from '../../src/components/launcher/MeetingHistorySection';
import { ResultsLine } from '../../src/components/launcher/SearchToolbar';
import type { Meeting } from '../../src/components/Launcher';

const meeting = (id: string, title: string, summary: string, said = ''): Meeting => ({
  id, title, date: 'Today', summary, duration: '10:00',
  transcript: said ? [{ speaker: 'them', text: said, timestamp: 1 }] : [],
}) as unknown as Meeting;

const meetings = [
  meeting('a', 'Harbor budget review', 'Costs for the quarter.'),
  meeting('b', 'Design sync', 'Icon set and spacing.', 'The budget needs a second look.'),
  meeting('c', 'Retro', 'What went well.'),
];

const key = (name: string, mods: { metaKey?: boolean; ctrlKey?: boolean } = {}) => ({ key: name, metaKey: false, ctrlKey: false, ...mods });
const list = { state: 'results' as const, filtersList: true, hasQuery: true };

t.test('typing in the top field filters the list by title, summary and transcript', (t) => {
  t.same(filterMeetings(meetings, 'all', 'budget').map(m => m.id), ['a', 'b'], 'title and transcript match');
  t.same(filterMeetings(meetings, 'all', 'icon set').map(m => m.id), ['b'], 'summary matches');
  t.same(filterMeetings(meetings, 'all', 'nothing here'), [], 'no match gives an empty list');
  t.end();
});

t.test('plain Enter on the list page keeps the filter and does not ask', (t) => {
  t.equal(pillKeyAction(key('Enter'), list), null);
  t.equal(pillKeyAction(key('Enter'), { ...list, state: 'focused' }), null);
  t.end();
});

t.test('Cmd+Enter asks, only while the dropdown is open and there is text', (t) => {
  t.equal(pillKeyAction(key('Enter', { metaKey: true }), list), 'ask');
  t.equal(pillKeyAction(key('Enter', { ctrlKey: true }), list), 'ask');
  t.equal(pillKeyAction(key('Enter', { metaKey: true }), { ...list, hasQuery: false }), null, 'no text');
  t.equal(pillKeyAction(key('Enter', { metaKey: true }), { ...list, state: 'idle' }), null, 'field not in use');
  t.end();
});

t.test('on a record page plain Enter still opens the selected row', (t) => {
  t.equal(pillKeyAction(key('Enter'), { ...list, filtersList: false }), 'select');
  t.end();
});

t.test('Escape clears a filter left in the field, and closes an open dropdown', (t) => {
  t.equal(pillKeyAction(key('Escape'), { state: 'idle', filtersList: true, hasQuery: true }), 'close');
  t.equal(pillKeyAction(key('Escape'), { state: 'idle', filtersList: true, hasQuery: false }), null);
  t.equal(pillKeyAction(key('Escape'), { state: 'idle', filtersList: false, hasQuery: true }), null);
  t.equal(pillKeyAction(key('Escape'), { state: 'focused', filtersList: false, hasQuery: false }), 'close');
  t.end();
});

t.test('the results line names the query and Clear restores the full list', (t) => {
  let cleared = 0;
  const element = ResultsLine({ query: 'budget', onClear: () => { cleared += 1; } }) as React.ReactElement<{ children: React.ReactNode }>;
  t.match(renderToStaticMarkup(element), /Results for &quot;budget&quot;/);
  const button = React.Children.toArray(element.props.children).find(
    (child): child is React.ReactElement<{ onClick: () => void }> => React.isValidElement(child) && child.type === 'button',
  );
  button?.props.onClick();
  t.equal(cleared, 1, 'Clear calls back');
  t.equal(ResultsLine({ query: '  ', onClear: () => {} }), null, 'no line without a filter');
  t.same(filterMeetings(meetings, 'all', '').map(m => m.id), ['a', 'b', 'c'], 'an empty filter lists every meeting');
  t.end();
});
