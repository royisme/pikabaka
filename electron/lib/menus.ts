import type { BrowserWindow, MenuItemConstructorOptions } from "electron"
import type { AppState } from "../main"
import { takeScreenshot } from "./screenshot-capture"

/** The right-click menu: editing items everywhere, the developer items only in a dev build. */
export function contextMenuTemplate(win: BrowserWindow, isDev: boolean): MenuItemConstructorOptions[] {
  const editing: MenuItemConstructorOptions[] = [{ role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }]
  if (!isDev) return editing
  return [
    { label: 'Developer Console', click: () => { win.webContents.toggleDevTools() } },
    { type: 'separator' },
    { role: 'reload' },
    { role: 'forceReload' },
    { type: 'separator' },
    ...editing,
  ]
}

// The menus below are shared by the application menu and the tray menu.

/** Start and stop run in the launcher renderer: it holds the device ids and ends a meeting the way the overlay's stop button does. */
export function meetingItem(appState: AppState, command: 'start' | 'stop', enabled = true): MenuItemConstructorOptions {
  return {
    label: command === 'start' ? 'Start Meeting' : 'Stop Meeting',
    enabled,
    click: () => { appState.getWindowHelper().getLauncherWindow()?.webContents.send('menu-meeting-command', command) },
  }
}

/**
 * The overlay item names the action that will happen and does it: it hides the shown overlay and brings a hidden
 * one back through the same show path as the launcher, so the Windows shield and the window settings stay as they
 * are. Both menus rebuild on the window's show and hide; with no meeting there is no overlay to act on.
 */
export function overlayVisibilityItem(appState: AppState, accelerator?: string): MenuItemConstructorOptions {
  const windowHelper = appState.getWindowHelper()
  const overlay = windowHelper.getOverlayWindow()
  const visible = !!overlay && !overlay.isDestroyed() && overlay.isVisible()
  return {
    label: visible ? 'Hide Overlay' : 'Show Overlay',
    accelerator,
    enabled: appState.getIsMeetingActive(),
    click: () => {
      if (visible) windowHelper.hideOverlay()
      else windowHelper.switchToOverlay(true)
    },
  }
}

export function settingsItem(appState: AppState): MenuItemConstructorOptions {
  return {
    label: 'Settings...',
    accelerator: 'CommandOrControl+,',
    click: () => { appState.getWindowHelper().openSettingsSection('general') },
  }
}

export function hideFromScreenShareItem(appState: AppState): MenuItemConstructorOptions {
  return {
    label: 'Hide from Screen Share',
    type: 'checkbox',
    checked: appState.getUndetectable(),
    click: (item) => { appState.setUndetectable(item.checked) },
  }
}

export function screenshotItem(appState: AppState): MenuItemConstructorOptions {
  return {
    label: 'Take Screenshot',
    click: async () => {
      try {
        const screenshotPath = await takeScreenshot(appState)
        const preview = await appState.getImagePreview(screenshotPath)
        appState.getMainWindow()?.webContents.send("screenshot-taken", { path: screenshotPath, preview })
      } catch (error) {
        console.error("Error taking screenshot from the menu:", error)
      }
    },
  }
}
