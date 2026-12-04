import { BrowserWindow, app } from "electron"
import path from "node:path"

const isDev = process.env.NODE_ENV === "development"

const startUrl = isDev
    ? "http://localhost:5180"
    : `file://${path.join(app.getAppPath(), "dist/index.html")}`

type WindowActivationOptions = {
    activate?: boolean
}

/** The one Settings window: a standard titled window, opened on a section, destroyed when the user closes it. */
export class SettingsWindowHelper {
    private settingsWindow: BrowserWindow | null = null
    private opacityTimeout: NodeJS.Timeout | null = null
    private contentProtection: boolean = false
    private loading: boolean = false

    /** onClosed releases what the window's page held in the main process (the microphone level test). */
    constructor(private readonly onClosed: () => void) { }

    public getSettingsWindow(): BrowserWindow | null {
        return this.settingsWindow
    }

    /** Opens the settings on one section. A first open loads the page on that section; later opens tell the open page, or reload it if it has not finished loading (nothing listens yet). */
    public openSection(section: string): void {
        if (!this.settingsWindow || this.settingsWindow.isDestroyed()) {
            this.createWindow(section)
            return
        }
        if (this.loading) this.load(this.settingsWindow, section)
        else this.settingsWindow.webContents.send('open-settings-section', { section })
        this.showWindow()
    }

    private load(win: BrowserWindow, section: string): void {
        this.loading = true
        win.loadURL(`${startUrl}?window=settings&section=${encodeURIComponent(section)}`).catch(e => {
            console.error('[SettingsWindowHelper] Failed to load URL:', e);
        });
    }

    public showWindow(options: WindowActivationOptions = {}): void {
        const win = this.settingsWindow
        if (!win || win.isDestroyed()) return

        const activate = options.activate ?? true;
        if (win.isMinimized()) win.restore();

        if (process.platform === 'win32' && this.contentProtection) {
            // Hidden first: protection takes effect before the first visible frame.
            win.setOpacity(0);
            if (activate) win.show(); else win.showInactive();
            win.setContentProtection(true);

            if (this.opacityTimeout) clearTimeout(this.opacityTimeout);
            this.opacityTimeout = setTimeout(() => {
                if (!win.isDestroyed()) {
                    win.setOpacity(1);
                    if (activate) win.focus();
                }
            }, 60);
        } else {
            win.setContentProtection(this.contentProtection);
            if (activate) win.show(); else win.showInactive();
            if (activate) win.focus();
        }
    }

    /** Hides the window without closing it (a screenshot must not show it). */
    public hideWindow(): void {
        if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
            this.settingsWindow.hide()
        }
    }

    private createWindow(section: string): void {
        const win = new BrowserWindow({
            width: 760,
            height: 560,
            minWidth: 680,
            minHeight: 480,
            title: "Settings",
            fullscreenable: false,
            show: false,
            webPreferences: {
                nodeIntegration: false,
                contextIsolation: true,
                preload: path.join(__dirname, "../preload.js"),
            }
        })
        this.settingsWindow = win

        console.log(`[SettingsWindowHelper] Creating Settings Window with Content Protection: ${this.contentProtection}`);
        win.setContentProtection(this.contentProtection);

        win.webContents.on('did-finish-load', () => { this.loading = false })
        this.load(win, section)

        win.once('ready-to-show', () => this.showWindow())

        win.on('closed', () => {
            if (this.opacityTimeout) clearTimeout(this.opacityTimeout);
            this.settingsWindow = null
            this.onClosed()
        })
    }

    public setContentProtection(enable: boolean): void {
        console.log(`[SettingsWindowHelper] Setting content protection to: ${enable}`);
        this.contentProtection = enable;

        if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
            this.settingsWindow.setContentProtection(enable);
        }
    }
}
