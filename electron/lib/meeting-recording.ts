import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';
import { downsamplePcm16 } from '../audio/pcm';

/** Speech needs no more; one side of a 90-minute meeting is about 170 MB. */
export const RECORDING_SAMPLE_RATE = 16000;
const HEADER_BYTES = 44;
/** The header is rewritten this often, so a crash leaves a file that plays up to the last few seconds. */
const HEADER_EVERY_MS = 5000;
/** Silence is written in pieces of this, so a long gap (a sleeping laptop) never needs one huge buffer. */
const ZEROS = Buffer.alloc(64 * 1024);

function wavHeader(dataBytes: number): Buffer {
    const header = Buffer.alloc(HEADER_BYTES);
    header.write('RIFF', 0);
    header.writeUInt32LE(36 + dataBytes, 4);
    header.write('WAVE', 8);
    header.write('fmt ', 12);
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(1, 22);
    header.writeUInt32LE(RECORDING_SAMPLE_RATE, 24);
    header.writeUInt32LE(RECORDING_SAMPLE_RATE * 2, 28);
    header.writeUInt16LE(2, 32);
    header.writeUInt16LE(16, 34);
    header.write('data', 36);
    header.writeUInt32LE(dataBytes, 40);
    return header;
}

/**
 * One side of a meeting as a 16 kHz mono WAV whose time 0 is the meeting start. A transcript line's
 * timestampMs is when its text arrived, so its audio sits a little before (timestampMs - start) in the file. The capture drops quiet frames and sends a zero
 * keepalive every 100 ms instead; the dropped silence is put back after a keepalive, up to the wall clock.
 * When speech starts the capture sends the last 300 ms it dropped with it, so that chunk goes over the
 * padding it replaces and ends at the wall clock. A late chunk after speech is a stall, not a gap, and is
 * never padded, so no silence lands inside speech.
 */
export class WavRecorder {
    private fd: number | null;
    private samples = 0;
    private lastWasSilence = true;
    /** Where the silence after the last sound starts; only silence may be written over. */
    private silenceFrom = 0;
    private headerAt: number;

    constructor(readonly file: string, private readonly startMs: number, private readonly now: () => number = Date.now) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        this.fd = fs.openSync(file, 'w');
        try {
            fs.writeSync(this.fd, wavHeader(0), 0, HEADER_BYTES, 0);
        } catch (error) {
            fs.closeSync(this.fd);
            throw error;
        }
        this.headerAt = now();
    }

    write(chunk: Buffer, inputRate: number): void {
        if (this.fd === null) return;
        const input = new Int16Array(chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.length - (chunk.length % 2)));
        const pcm = downsamplePcm16(input, inputRate, RECORDING_SAMPLE_RATE);
        try {
            const now = this.now();
            if (this.lastWasSilence) this.alignTo(now, pcm.length);
            this.append(Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength));
            this.lastWasSilence = input.every(sample => sample === 0);
            if (!this.lastWasSilence) this.silenceFrom = this.samples;
            if (now - this.headerAt >= HEADER_EVERY_MS) {
                this.writeHeader();
                this.headerAt = now;
            }
        } catch (error) {
            // A full disk stops the recording, never the transcript.
            this.report('Stopped writing', error);
            this.close(false);
        }
    }

    /** False once closed, also after a write error stopped it. */
    get isOpen(): boolean {
        return this.fd !== null;
    }

    /** The capture stopped and starts again (a device or service change): the next chunk goes at the wall clock. */
    markGap(): void {
        this.lastWasSilence = true;
    }

    /**
     * Never throws: it runs when a meeting ends, and after a failed write (pad false: the disk is full). Each step is
     * tried on its own, so the header (an overwrite in place) is still written when padding fails. A side that got no
     * audio at all is not padded.
     */
    close(pad = true): void {
        if (this.fd === null) return;
        const fd = this.fd;
        this.fd = null;
        try {
            if (pad && this.lastWasSilence && this.samples > 0) this.alignTo(this.now(), 0, fd);
        } catch (error) {
            this.report('Could not pad', error);
        }
        try {
            fs.writeSync(fd, wavHeader(this.samples * 2), 0, HEADER_BYTES, 0);
        } catch (error) {
            this.report('Could not finish', error);
        }
        try {
            fs.closeSync(fd);
        } catch (error) {
            this.report('Could not close', error);
        }
    }

    /** Places the next chunk so it ends at the wall clock: silence fills a gap, or the chunk goes over trailing silence. */
    private alignTo(now: number, incoming: number, fd = this.fd!): void {
        const start = Math.floor(((now - this.startMs) * RECORDING_SAMPLE_RATE) / 1000) - incoming;
        if (start <= this.samples) this.samples = Math.max(start, this.silenceFrom, this.samples - incoming);
        while (start > this.samples) this.append(ZEROS.subarray(0, Math.min(start - this.samples, ZEROS.length / 2) * 2), fd);
    }

    private report(what: string, error: unknown): void {
        console.error(`[Recording] ${what}`, path.basename(this.file) + ':', error instanceof Error ? error.message : error);
    }

    private append(bytes: Buffer, fd = this.fd!): void {
        fs.writeSync(fd, bytes, 0, bytes.length, HEADER_BYTES + this.samples * 2);
        this.samples += bytes.length / 2;
    }

    private writeHeader(): void {
        fs.writeSync(this.fd!, wavHeader(this.samples * 2), 0, HEADER_BYTES, 0);
    }
}

export interface MeetingRecording {
    them: WavRecorder;
    /** Null when the meeting does not open the microphone. */
    me: WavRecorder | null;
}

export function recordingsFolder(): string {
    return path.join(app.getPath('userData'), 'recordings');
}

/** them.wav (system audio) and me.wav (the microphone, as sent: silence while muted) in a folder named after the meeting. */
export function startRecording(meetingId: string, startMs: number, withMicrophone: boolean, root = recordingsFolder()): MeetingRecording {
    const folder = path.join(root, meetingId);
    const them = new WavRecorder(path.join(folder, 'them.wav'), startMs);
    try {
        return { them, me: withMicrophone ? new WavRecorder(path.join(folder, 'me.wav'), startMs) : null };
    } catch (error) {
        them.close();
        throw error;
    }
}

export function stopRecording(recording: MeetingRecording | null): void {
    recording?.them.close();
    recording?.me?.close();
}

/**
 * The id comes from the renderer, so only a plain meeting id may name the folder to remove. Never throws: a file held
 * open elsewhere (Windows) must not stop a meeting from being deleted or ended.
 */
export function deleteRecording(meetingId: string, root = recordingsFolder()): void {
    if (typeof meetingId !== 'string' || !/^[A-Za-z0-9-]+$/.test(meetingId)) return;
    try {
        fs.rmSync(path.join(root, meetingId), { recursive: true, force: true });
    } catch (error) {
        console.warn('[Recording] Could not delete the recording:', error instanceof Error ? error.message : error);
    }
}
