import { shell } from "electron"
import { AppState } from "../main"
import { DatabaseManager } from "../db/DatabaseManager"
import type { MeetingStartMetadata, MeetingSummaryUpdates } from "../db/types"
import { safeHandle } from "./safeHandle"
import { refreshCommittedMeetingSummary } from "../rag/meetingSummaryIndex"
import { SettingsManager } from "../services/SettingsManager"
import { deleteRecording, recordingsFolder, stopRecording } from "../lib/meeting-recording"
import fs from "node:fs"

export function registerMeetingHandlers(appState: AppState): void {
  // ==========================================
  // Meeting Lifecycle Handlers
  // ==========================================

  safeHandle("start-meeting", async (event, metadata?: MeetingStartMetadata) => {
    try {
      await appState.startMeeting(metadata);
      return { success: true };
    } catch (error: unknown) {
      console.error("Error starting meeting:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  safeHandle("end-meeting", async () => {
    try {
      await appState.endMeeting();
      return { success: true };
    } catch (error: unknown) {
      console.error("Error ending meeting:", error);
      return { success: false, error: (error instanceof Error ? error.message : String(error)) };
    }
  });

  safeHandle("get-recent-meetings", async () => {
    // Fetch from SQLite (limit 50)
    return DatabaseManager.getInstance().getRecentMeetings(50);
  });

  safeHandle("get-meeting-details", async (event, id) => {
    // Helper to fetch full details
    return DatabaseManager.getInstance().getMeetingDetails(id);
  });

  safeHandle("update-meeting-title", async (_, { id, title }: { id: string; title: string }) => {
    return DatabaseManager.getInstance().updateMeetingTitle(id, title);
  });

  safeHandle("update-meeting-summary", async (_, { id, updates }: { id: string; updates: MeetingSummaryUpdates }) => {
    const updated = DatabaseManager.getInstance().updateMeetingSummary(id, updates);
    if (updated) refreshCommittedMeetingSummary(appState.getRAGManager(), id);
    return updated;
  });

  safeHandle("delete-meeting", async (_, id: string) => {
    await appState.getMeetingAgent().deleteStore(id);
    try {
      appState.getRAGManager()?.deleteMeetingData(id);
    } catch (error) {
      // A search-index cleanup failure (for example sqlite-vec not loaded) must not keep the user from deleting the meeting.
      console.warn('[Meeting] Could not clear the search index for a deleted meeting:', error instanceof Error ? error.message : error);
    }
    if (id === appState.getCurrentMeetingId()) {
      stopRecording(appState.meetingRecording); // the live meeting is deleted: stop recording it
      appState.meetingRecording = null;
    }
    try {
      deleteRecording(id);
    } catch (error) {
      // A file held open elsewhere (Windows) must not keep the user from deleting the meeting.
      console.warn('[Meeting] Could not delete the meeting recording:', error instanceof Error ? error.message : error);
    }
    return DatabaseManager.getInstance().deleteMeeting(id);
  });

  // Recording meeting audio for replay; a meeting reads the setting when it starts.
  safeHandle("get-record-meeting-audio", () => SettingsManager.getInstance().get('recordMeetingAudio') ?? false);

  safeHandle("set-record-meeting-audio", (_, on: boolean) => {
    SettingsManager.getInstance().set('recordMeetingAudio', on === true);
    return { success: true };
  });

  safeHandle("show-recordings", async () => {
    const folder = recordingsFolder();
    fs.mkdirSync(folder, { recursive: true });
    const error = await shell.openPath(folder);
    return error ? { success: false, error } : { success: true };
  });

  safeHandle("seed-demo", async () => {
    DatabaseManager.getInstance().seedDemoMeeting();

    // Ensure RAG embeddings exist for the demo meeting.
    // Use ensureDemoMeetingProcessed so we skip if already embedded
    // (avoids re-clearing 14 queue items on every app launch once processed).
    const ragManager = appState.getRAGManager();
    if (ragManager && ragManager.isReady()) {
      ragManager.ensureDemoMeetingProcessed().catch(console.error);
    }

    return { success: true };
  });

  safeHandle("open-external", async (event, url: string) => {
    try {
      const parsed = new URL(url);
      if (["http:", "https:", "mailto:"].includes(parsed.protocol)) {
        await shell.openExternal(url);
      } else {
        console.warn(`[IPC] Blocked potentially unsafe open-external: ${url}`);
      }
    } catch {
      console.warn(`[IPC] Invalid URL in open-external: ${url}`);
    }
  });
}
