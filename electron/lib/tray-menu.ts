import { app, Menu, Tray, nativeImage, type MenuItemConstructorOptions } from "electron"
import fs from "fs"
import path from "path"
import { KeybindManager } from "../services/KeybindManager"
import type { AppState } from "../main"
import { hideFromScreenShareItem, meetingItem, screenshotItem, settingsItem } from "./menus"

export function showTray(appState: AppState): void {
  const state = appState as any;

  if (state.tray) return;

  const resourcesPath = app.isPackaged ? process.resourcesPath : app.getAppPath();
  const candidates = [
    path.join(resourcesPath, 'assets', 'icon.png'),
    path.join(app.getAppPath(), 'assets', 'icon.png'),
    path.join(app.getAppPath(), 'src', 'components', 'icon.png'),
  ];

  let iconToUse = candidates[0];
  try {
    const found = candidates.find((p) => fs.existsSync(p));
    if (found) {
      iconToUse = found;
      console.log('[Tray] Using app icon:', iconToUse);
    } else {
      console.warn('[Tray] No icon.png found in candidates, trying first path:', iconToUse);
    }
  } catch (e) {
    console.error('[Tray] Error resolving icon:', e);
  }

  const trayIcon = nativeImage.createFromPath(iconToUse).resize({ width: 18, height: 18 });
  trayIcon.setTemplateImage(false);

  state.tray = new Tray(trayIcon)
  state.tray.setToolTip('Pika') // This tooltip might also need update if we change global shortcut, but global shortcut is removed.
  updateTrayMenu(appState);

  // Double-click to show window
  state.tray.on('double-click', () => {
    appState.centerAndShowWindow()
  })
}

export function trayMenuTemplate(appState: AppState): MenuItemConstructorOptions[] {
  const toggleAccelerator = KeybindManager.getInstance().getKeybind('general:toggle-visibility') || undefined;
  const quit: MenuItemConstructorOptions = { label: 'Quit Pika', accelerator: 'CommandOrControl+Q', click: () => app.quit() };

  if (!appState.getIsMeetingActive()) {
    return [
      meetingItem(appState, 'start'),
      { label: 'Open Pika', click: () => appState.centerAndShowWindow() },
      settingsItem(appState),
      { type: 'separator' },
      quit,
    ];
  }
  return [
    { label: 'Meeting in progress', enabled: false },
    meetingItem(appState, 'stop'),
    { type: 'separator' },
    // One toggle with a fixed label: the menu is not rebuilt when a shortcut shows or hides the overlay.
    { label: 'Show/Hide Overlay', accelerator: toggleAccelerator, click: () => appState.toggleMainWindow() },
    hideFromScreenShareItem(appState),
    screenshotItem(appState),
    { type: 'separator' },
    settingsItem(appState),
    quit,
  ];
}

export function updateTrayMenu(appState: AppState) {
  const state = appState as any;

  if (!state.tray) return;

  state.tray.setContextMenu(Menu.buildFromTemplate(trayMenuTemplate(appState)))
}
