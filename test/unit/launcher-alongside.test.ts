import t from 'tap';
import path from 'node:path';
import { mockRequire } from '../../node_modules/@tapjs/mock/dist/esm/mock-require.js';

const noop = () => {};

t.test('showLauncherAlongside shows the launcher and leaves the overlay and the window mode alone', (t) => {
  const { WindowHelper } = mockRequire(path.resolve('electron/helpers/WindowHelper.ts'), {
    electron: { BrowserWindow: class {}, screen: {}, app: { isPackaged: true, getAppPath: () => '/synthetic/app' }, Menu: {} },
    [path.resolve('electron/main.ts')]: { AppState: class {} },
    [path.resolve('electron/services/KeybindManager.ts')]: { KeybindManager: { getInstance: () => ({ setMode: noop }) } },
    [path.resolve('electron/lib/menus.ts')]: { contextMenuTemplate: () => [] },
  }) as typeof import('../../electron/helpers/WindowHelper');
  const calls: string[] = [];
  const window = (name: string) => ({
    isDestroyed: () => false, setContentProtection: noop,
    show: () => calls.push(`${name}:show`), showInactive: () => calls.push(`${name}:showInactive`),
    focus: () => calls.push(`${name}:focus`), hide: () => calls.push(`${name}:hide`),
  });
  const helper = new WindowHelper({} as never);
  Reflect.set(helper, 'launcherWindow', window('launcher'));
  Reflect.set(helper, 'overlayWindow', window('overlay'));
  Reflect.set(helper, 'currentWindowMode', 'overlay');
  helper.showLauncherAlongside();
  t.same(calls.filter(call => call.startsWith('overlay')), [], 'the overlay is not hidden or touched');
  t.ok(calls.includes('launcher:show'), 'the launcher is shown');
  t.equal(helper.getCurrentWindowMode(), 'overlay', 'a running meeting keeps its mode');
  t.end();
});
