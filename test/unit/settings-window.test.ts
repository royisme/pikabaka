import t from 'tap';
import path from 'node:path';
import { mockRequire } from '../../node_modules/@tapjs/mock/dist/esm/mock-require.js';

type Listener = () => void;

class FakeWindow {
  static created: FakeWindow[] = [];
  calls: string[] = [];
  sent: Array<{ channel: string; payload: unknown }> = [];
  loaded: string[] = [];
  destroyed = false;
  minimized = false;
  private listeners = new Map<string, Listener>();
  private pageListeners = new Map<string, Listener>();
  webContents = {
    send: (channel: string, payload: unknown) => { this.sent.push({ channel, payload }); },
    on: (event: string, listener: Listener) => { this.pageListeners.set(event, listener); },
  };
  finishLoad() { this.pageListeners.get('did-finish-load')?.(); }
  constructor(public options: Record<string, unknown>) { FakeWindow.created.push(this); }
  loadURL(url: string) { this.loaded.push(url); return Promise.resolve(); }
  once(event: string, listener: Listener) { this.listeners.set(event, listener); }
  on(event: string, listener: Listener) { this.listeners.set(event, listener); }
  emit(event: string) { this.listeners.get(event)?.(); }
  setContentProtection(value: boolean) { this.calls.push(`protect:${value}`); }
  isDestroyed() { return this.destroyed; }
  isMinimized() { return this.minimized; }
  restore() { this.minimized = false; this.calls.push('restore'); }
  show() { this.calls.push('show'); }
  showInactive() { this.calls.push('showInactive'); }
  focus() { this.calls.push('focus'); }
  hide() { this.calls.push('hide'); }
  setOpacity() { this.calls.push('opacity'); }
}

function make() {
  FakeWindow.created = [];
  let closedCalls = 0;
  const { SettingsWindowHelper } = mockRequire(path.resolve('electron/helpers/SettingsWindowHelper.ts'), {
    electron: { BrowserWindow: FakeWindow, app: { getAppPath: () => '/synthetic/app' } },
  }) as typeof import('../../electron/helpers/SettingsWindowHelper');
  const helper = new SettingsWindowHelper(() => { closedCalls++; });
  return { helper, closed: () => closedCalls, windows: FakeWindow.created };
}

t.test('the first open creates a standard resizable window on the named section', (t) => {
  const { helper, windows } = make();
  helper.openSection('audio:interpreting');
  t.equal(windows.length, 1);
  const options = windows[0].options;
  for (const key of ['frame', 'transparent', 'alwaysOnTop', 'skipTaskbar', 'resizable']) t.equal(options[key], undefined, `${key} stays at the standard window default`);
  t.same([options.width, options.height], [760, 560]);
  t.ok(Number(options.minWidth) > 0 && Number(options.minHeight) > 0, 'a minimum size is set');
  t.equal(options.show, false, 'it shows once the page is ready');
  t.equal(windows[0].loaded.length, 1);
  t.match(windows[0].loaded[0], /\?window=settings&section=audio%3Ainterpreting$/);
  t.notMatch(windows[0].calls, ['show'], 'not shown before ready-to-show');
  windows[0].emit('ready-to-show');
  t.ok(windows[0].calls.includes('show'));
  t.end();
});

t.test('content protection is applied before the window is shown, and follows later changes', (t) => {
  const { helper, windows } = make();
  helper.setContentProtection(true);
  helper.openSection('general');
  windows[0].emit('ready-to-show');
  t.equal(windows[0].calls[0], 'protect:true', 'protection is the first call on the new window');
  t.ok(windows[0].calls.indexOf('protect:true') < windows[0].calls.indexOf('show'));
  helper.setContentProtection(false);
  t.equal(windows[0].calls.at(-1), 'protect:false');
  t.end();
});

t.test('a second open focuses the same window and sends it the section', (t) => {
  const { helper, windows } = make();
  helper.openSection('general');
  windows[0].emit('ready-to-show');
  windows[0].finishLoad();
  windows[0].calls.length = 0;
  windows[0].minimized = true;
  helper.openSection('providers:synthetic-id');
  t.equal(windows.length, 1, 'single instance');
  t.same(windows[0].sent, [{ channel: 'open-settings-section', payload: { section: 'providers:synthetic-id' } }]);
  t.same(windows[0].calls.filter(call => ['restore', 'show', 'focus'].includes(call)), ['restore', 'show', 'focus']);
  t.equal(helper.getSettingsWindow(), windows[0]);
  t.end();
});

t.test('an open while the page is still loading reloads it on the new section instead of sending an event nobody hears', (t) => {
  const { helper, windows } = make();
  helper.openSection('general');
  helper.openSection('audio');
  t.equal(windows.length, 1);
  t.same(windows[0].sent, []);
  t.equal(windows[0].loaded.length, 2);
  t.match(windows[0].loaded[1], /section=audio$/);
  windows[0].finishLoad();
  helper.openSection('translation');
  t.same(windows[0].sent, [{ channel: 'open-settings-section', payload: { section: 'translation' } }], 'once loaded, the event is sent');
  t.equal(windows[0].loaded.length, 2);
  t.end();
});

t.test('closing releases the window and the next open creates a new one', (t) => {
  const { helper, windows, closed } = make();
  helper.openSection('general');
  windows[0].destroyed = true;
  windows[0].emit('closed');
  t.equal(helper.getSettingsWindow(), null);
  t.equal(closed(), 1, 'the owner is told, to release what the page held');
  helper.openSection('audio');
  t.equal(windows.length, 2);
  t.match(windows[1].loaded[0], /section=audio$/);
  t.end();
});

t.test('hide and show for a screenshot keep the same window', (t) => {
  const { helper, windows } = make();
  helper.openSection('general');
  windows[0].emit('ready-to-show');
  windows[0].calls.length = 0;
  helper.hideWindow();
  helper.showWindow({ activate: false });
  t.same(windows[0].calls.filter(call => ['hide', 'show', 'showInactive', 'focus'].includes(call)), ['hide', 'showInactive']);
  t.equal(windows.length, 1);
  t.end();
});
