import t from 'tap';
import path from 'node:path';
import { mockRequire } from '../../node_modules/@tapjs/mock/dist/esm/mock-require.js';
import type { AppState } from '../../electron/main';
import type { MenuItemConstructorOptions } from 'electron';

const file = (name: string) => path.resolve(`electron/${name}.ts`);

const { trayMenuTemplate } = mockRequire(file('lib/tray-menu'), {
    electron: { app: { quit: () => {} }, Menu: {}, Tray: class {}, nativeImage: {} },
    [file('services/KeybindManager')]: { KeybindManager: { getInstance: () => ({ getKeybind: () => 'CommandOrControl+B' }) } },
    [file('lib/screenshot-capture')]: { takeScreenshot: async () => '' },
}) as typeof import('../../electron/lib/tray-menu');

const { contextMenuTemplate } = mockRequire(file('lib/menus'), {
    [file('lib/screenshot-capture')]: { takeScreenshot: async () => '' },
}) as typeof import('../../electron/lib/menus');

function fakeState(meetingActive: boolean, overlayVisible = false) {
    const sent: unknown[][] = [];
    const settings: string[] = [];
    const protection: boolean[] = [];
    let toggles = 0;
    const state = {
        getIsMeetingActive: () => meetingActive,
        getUndetectable: () => true,
        setUndetectable: (value: boolean) => protection.push(value),
        centerAndShowWindow: () => {},
        toggleMainWindow: () => { toggles += 1 },
        getWindowHelper: () => ({
            getLauncherWindow: () => ({ webContents: { send: (...args: unknown[]) => sent.push(args) } }),
            getOverlayWindow: () => ({ isDestroyed: () => false, isVisible: () => overlayVisible }),
            openSettingsSection: (section: string) => settings.push(section),
        }),
    } as unknown as AppState;
    return { state, sent, settings, protection, toggles: () => toggles };
}

const summary = (items: MenuItemConstructorOptions[]) => items.map(item => item.type === 'separator' ? '-' : item.label);

t.test('the tray menu with no meeting starts one, opens Pika or the settings, and quits', async t => {
    const { state, sent, settings } = fakeState(false);
    const items = trayMenuTemplate(state);
    t.same(summary(items), ['Start Meeting', 'Open Pika', 'Settings...', '-', 'Quit Pika']);
    items[0].click?.({} as never, undefined, {} as never);
    t.same(sent, [['menu-meeting-command', 'start']], 'Start Meeting asks the launcher to start');
    items[2].click?.({} as never, undefined, {} as never);
    t.same(settings, ['general'], 'Settings opens the general tab');
    t.notOk(items.some(item => /\(/.test(item.label ?? '')), 'no shortcut text in a label');
});

t.test('the tray menu in a meeting stops it, toggles the overlay and the screen-share protection', async t => {
    const { state, sent, protection } = fakeState(true, true);
    const items = trayMenuTemplate(state);
    t.same(summary(items), [
        'Meeting in progress', 'Stop Meeting', '-', 'Hide Overlay', 'Hide from Screen Share', 'Take Screenshot', '-', 'Settings...', 'Quit Pika',
    ], 'a visible overlay is offered as Hide Overlay');
    t.equal(items[0].enabled, false, 'the status line is not clickable');
    items[1].click?.({} as never, undefined, {} as never);
    t.same(sent, [['menu-meeting-command', 'stop']], 'Stop Meeting asks the launcher to stop');
    t.equal(items[3].accelerator, 'CommandOrControl+B', 'the shortcut is the accelerator, not label text');
    t.equal(items[4].type, 'checkbox');
    t.equal(items[4].checked, true, 'the checkbox shows the current protection');
    items[4].click?.({ checked: false } as never, undefined, {} as never);
    t.same(protection, [false], 'the checkbox sets the protection');
});

t.test('the overlay item names the action that will happen and toggles the overlay', async t => {
    const { state, toggles } = fakeState(true, false);
    const items = trayMenuTemplate(state);
    t.equal(items[3].label, 'Show Overlay', 'a hidden overlay is offered as Show Overlay');
    items[3].click?.({} as never, undefined, {} as never);
    t.equal(toggles(), 1, 'the item toggles the overlay');
});

t.test('the right-click menu of a packaged build only edits; a dev build adds the developer items', async t => {
    const win = { webContents: { toggleDevTools: () => {} } } as never;
    t.same(contextMenuTemplate(win, false), [{ role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }]);
    const dev = contextMenuTemplate(win, true);
    t.ok(dev.some(item => item.label === 'Developer Console'));
    t.ok(dev.some(item => item.role === 'reload'));
    t.same(dev.slice(-3), [{ role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }]);
});
