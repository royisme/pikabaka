import fs from 'fs';
import { getSettingsJsonPath } from './configPaths';
import type { PromptOverrides } from '../llm/prompts';
import type { Scenario } from '../llm/scenario';

export interface AppSettings {
    // Only boot-critical or non-encrypted settings should live here.
    // In the future, other non-secret data like 'language' or 'theme'
    // can be moved here from CredentialsManager to allow early boot access.
    isUndetectable?: boolean;
    verboseLogging?: boolean;
    autoCheckUpdates?: boolean;
    transcriptAssemblerProfile?: 'sentence_bias' | 'low_latency' | 'coherent';
    answerUsesMeetings?: boolean;
    answerUsesMaterials?: boolean;
    answerUsesProfile?: boolean;
    /** The prompt text written in Settings; a missing key or field means the built-in text. */
    prompts?: PromptOverrides;
    /** The one active scenario set in Settings; a missing key means none. */
    scenario?: Scenario;
    /** False: a meeting transcribes only system audio and never opens the microphone. A missing key means on. */
    transcribeMicrophone?: boolean;
    /** True: each meeting saves its audio as WAV files for replay (lib/meeting-recording). A missing key means off. */
    recordMeetingAudio?: boolean;
    /** Optional second recognition language key for bilingual calls (e.g. 'french' alongside 'chinese' on Gemini Live). */
    sttSecondaryLanguage?: string;
}

export function getPromptOverrides(): PromptOverrides {
    return SettingsManager.getInstance().get('prompts') ?? {};
}

export function getScenario(): Scenario | undefined {
    return SettingsManager.getInstance().get('scenario');
}

// The stored answerUsesProfile value is left in settings.json and deliberately not read: the interview profile is gone.
export function getAnswerSources() {
    const settings = SettingsManager.getInstance();
    return {
        meetings: settings.get('answerUsesMeetings') ?? true,
        materials: settings.get('answerUsesMaterials') ?? false,
    };
}

export const PAST_MEETING_SEARCH_OFF = 'Past-meeting search is turned off.';
export const MATERIALS_SEARCH_OFF = 'Materials are turned off for answering.';

export class SettingsManager {
    private static instance: SettingsManager;
    private settings: AppSettings = {};
    private settingsPath: string;

    private constructor() {
        this.settingsPath = getSettingsJsonPath();
        this.loadSettings();
    }

    public static getInstance(): SettingsManager {
        if (!SettingsManager.instance) {
            SettingsManager.instance = new SettingsManager();
        }
        return SettingsManager.instance;
    }

    public get<K extends keyof AppSettings>(key: K): AppSettings[K] {
        return this.settings[key];
    }

    public set<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
        this.settings[key] = value;
        this.saveSettings();
    }

    private loadSettings(): void {
        try {
            if (fs.existsSync(this.settingsPath)) {
                const data = fs.readFileSync(this.settingsPath, 'utf8');
                try {
                    const parsed = JSON.parse(data);
                    // Minimal validation to ensure it's an object before assigning
                    if (typeof parsed === 'object' && parsed !== null) {
                        this.settings = parsed;
                        console.log('[SettingsManager] Settings loaded successfully:', JSON.stringify(this.settings));
                    } else {
                        throw new Error('Settings JSON is not a valid object');
                    }
                } catch (parseError) {
                    console.error('[SettingsManager] Failed to parse settings.json. Continuing with empty settings. Error:', parseError);
                    this.settings = {};
                }
                console.log('[SettingsManager] Settings loaded');
            }
        } catch (e) {
            console.error('[SettingsManager] Failed to read settings file:', e);
            this.settings = {};
        }
    }

    private saveSettings(): void {
        try {
            const tmpPath = this.settingsPath + '.tmp';
            fs.writeFileSync(tmpPath, JSON.stringify(this.settings, null, 2));
            fs.renameSync(tmpPath, this.settingsPath);
        } catch (e) {
            console.error('[SettingsManager] Failed to save settings:', e);
        }
    }
}
