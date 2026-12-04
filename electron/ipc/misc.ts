import { BrowserWindow } from "electron"
import { safeHandle } from "./safeHandle"

export function registerMiscHandlers(): void {
  safeHandle("set-overlay-opacity", async (_, opacity: number) => {
    const clamped = Math.min(1.0, Math.max(0.35, opacity));
    BrowserWindow.getAllWindows().forEach(win => {
      if (!win.isDestroyed()) {
        win.webContents.send('overlay-opacity-changed', clamped);
      }
    });
    return;
  });
}
