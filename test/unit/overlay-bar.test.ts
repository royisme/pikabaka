import t from 'tap';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import OverlayTopBar, { languageMenuItems } from '../../src/components/meeting/OverlayTopBar';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SplitterShell from '../../src/components/meeting/SplitterShell';
import { getOverlayAppearance } from '../../src/lib/overlayAppearance';
import type { PopoverMenuItem } from '../../src/components/ui/PopoverMenu';

const noop = () => {};
const options = [
  { value: 'french', label: 'French' },
  { value: 'chinese', label: 'Chinese (Simplified)' },
  { value: 'english-us', label: 'English (US)' },
];

type Calls = string[];
const menu = (calls: Calls, displayMode: 'original' | 'translated' | 'both' = 'translated') =>
  languageMenuItems({
    languageOptions: options, theirLanguage: 'french', myLanguage: 'english-us', targetLanguage: 'chinese', displayMode, toggleOriginalKeys: [],
    onChangeSpokenLanguage: (speaker, key) => calls.push(`spoken:${speaker}:${key}`),
    onChangeTargetLanguage: (value) => calls.push(`target:${value}`),
    onToggleOriginal: () => calls.push('original'),
    onSetUpTranslation: () => calls.push('set-up'),
  });
const item = (items: PopoverMenuItem[], key: string) => items.find((entry) => entry.key === key)!;
const rect = {} as DOMRect;

t.test('the language menu: three lists, Show original, then the set-up action', async (t) => {
  const items = menu([]);
  t.same(items.map((entry) => entry.label), ['Their language', 'My language', 'Translate into', 'Show original', 'Translation settings…']);
  t.same(items.slice(0, 3).map((entry) => entry.hint), ['French', 'English (US)', 'Chinese (Simplified)']);
  t.ok(items.slice(0, 3).every((entry) => entry.submenu?.length === options.length));
});

t.test('the three lists reach the existing change handlers and mark the current choice', async (t) => {
  const calls: Calls = [];
  const items = menu(calls);
  item(items, 'their-language').submenu![2].onSelect!(rect);
  item(items, 'my-language').submenu![0].onSelect!(rect);
  item(items, 'target-language').submenu![1].onSelect!(rect);
  t.same(calls, ['spoken:them:english-us', 'spoken:user:french', 'target:chinese']);
  t.same(item(items, 'their-language').submenu!.map((entry) => entry.checked), [true, false, false]);
  t.same(item(items, 'target-language').submenu!.map((entry) => entry.checked), [false, true, false]);
  t.ok(item(items, 'my-language').submenu!.every((entry) => entry.role === 'menuitemradio'));
});

t.test('Show original is a checkbox that follows the display mode; the set-up item opens set-up', async (t) => {
  const calls: Calls = [];
  t.equal(item(menu(calls, 'both'), 'original').checked, true);
  t.equal(item(menu(calls, 'translated'), 'original').checked, false);
  t.equal(item(menu(calls), 'original').role, 'menuitemcheckbox');
  item(menu(calls), 'original').onSelect!(rect);
  item(menu(calls), 'translation-settings').onSelect!(rect);
  t.same(calls, ['original', 'set-up']);
});

const bar = (overrides: Record<string, unknown> = {}) =>
  renderToStaticMarkup(
    React.createElement(OverlayTopBar, {
      status: { chip: 'Listening', chipShort: 'Live', dot: 'success', level: 'ok', action: null } as never,
      hasRows: true, onFixAudio: noop, microphoneMuted: false, onToggleMicrophoneMute: noop,
      displayMode: 'both', translationEnabled: true, translationConfigured: true, theirLanguage: 'french', myLanguage: 'english-us', targetLanguage: 'chinese',
      languageOptions: options, onToggleTranslation: noop, onChangeSpokenLanguage: noop, onChangeTargetLanguage: noop, onToggleOriginal: noop,
      onSetUpTranslation: noop, modelName: 'm', isMousePassthrough: false, toggleOriginalKeys: [], toggleTranslationKeys: [], onHide: noop,
      onQuit: noop, onOpenModelSelector: noop, onOpenSettings: noop, onToggleMousePassthrough: noop, onOpenLauncher: noop,
      ...overrides,
    }),
  ).replace(/<!-- -->/g, '');

t.test('one language button shows the pair; the three pickers and the Original button are gone', async (t) => {
  const html = bar();
  t.match(html, /aria-label="Languages: French to Chinese \(Simplified\)"[^>]*>\s*<span>FR → 中文 ▾<\/span>/);
  for (const gone of ['Their language"', 'You speak', 'Translate into', 'Show original"']) t.notMatch(html, new RegExp(`aria-label="${gone}`));
});

t.test('order: status, Translate, languages, then microphone, More, Hide, Stop last', async (t) => {
  const html = bar();
  const at = ['role="status"', 'aria-label="Translate"', 'aria-label="Languages:', 'aria-label="Mute microphone"', 'aria-label="More"', 'aria-label="Hide"', 'aria-label="Stop and quit"'].map((marker) => html.indexOf(marker));
  t.ok(at.every((index) => index >= 0), 'every control is there');
  t.same(at, [...at].sort((a, b) => a - b));
});

t.test('a recorded meeting shows a red light before the microphone, with no words; otherwise none', async (t) => {
  const html = bar({ recording: true });
  t.match(html, /<span role="img" aria-label="Recording meeting audio" title="Recording meeting audio" data-recording="true" class="no-drag [^"]*bg-state-danger[^"]*"><\/span>/, 'no-drag, so its tooltip shows in the drag region');
  t.ok(html.indexOf('data-recording') < html.indexOf('aria-label="Mute microphone"'));
  t.notMatch(bar(), /data-recording/);
});

t.test('a meeting without the microphone shows no mute button and no Talk', async (t) => {
  const html = bar({ onToggleMicrophoneMute: undefined, interpreting: { phase: 'idle' }, onToggleTalk: undefined });
  t.notMatch(html, /aria-label="(Mute|Unmute) microphone"/);
  t.notMatch(html, /aria-label="Talk:/);
  t.match(bar({ interpreting: { phase: 'idle' }, onToggleTalk: noop }), /aria-label="Talk: idle"/, 'with the microphone both are there');
});

t.test('the bar is the drag region and every control in it is no-drag', async (t) => {
  const html = bar({ interpreting: { phase: 'idle' }, onToggleTalk: noop });
  t.match(html, /^<div class="draggable-area /);
  const buttons = html.match(/<button[^>]*>/g) ?? [];
  t.ok(buttons.length >= 6);
  for (const button of buttons) t.match(button, /class="[^"]*no-drag/, button);
});

t.test('not configured: Set up translation replaces Translate and the language button', async (t) => {
  const html = bar({ translationConfigured: false });
  t.match(html, /Set up translation/);
  t.notMatch(html, /aria-label="Languages:|aria-label="Translate"/);
});

t.test('the shell has no drag strip: the top bar is its first child', async (t) => {
  // The splitter reads window.electronAPI while rendering; the test has no preload.
  Object.assign(globalThis, { window: {} });
  t.teardown(() => Reflect.deleteProperty(globalThis, 'window'));
  const html = renderToStaticMarkup(
    React.createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      React.createElement(SplitterShell, {
        topBar: React.createElement('div', { id: 'bar' }), left: null, right: null, splitterPosition: 50, onSplitterChange: noop, onSplitterReset: noop,
        isExpanded: true, appearance: getOverlayAppearance(0.95, 'dark'), overlayPanelClass: '',
      }),
    ),
  );
  t.match(html, /overlay-shell-surface[^>]*><div id="bar">/);
  t.notMatch(html, /h-1 w-9/);
});
