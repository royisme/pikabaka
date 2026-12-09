import t from 'tap';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { WavRecorder, RECORDING_SAMPLE_RATE, startRecording, deleteRecording } from '../../electron/lib/meeting-recording';
import { downsamplePcm16 } from '../../electron/audio/pcm';

/** 20 ms at 48 kHz: invented audio, either zeros (the capture's keepalive) or a constant tone. */
const frame = (value: number) => Buffer.from(new Int16Array(960).fill(value).buffer);

function scratch(t: Tap.Test) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pika-recording-'));
    t.teardown(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function samplesOf(file: string): Int16Array {
    const bytes = fs.readFileSync(file);
    return new Int16Array(bytes.buffer.slice(bytes.byteOffset + 44, bytes.byteOffset + bytes.length));
}

t.test('downsampling 20 ms gives 320 samples at 16 kHz from 48 kHz and 44.1 kHz', t => {
    t.equal(downsamplePcm16(new Int16Array(960), 48000, 16000).length, 320);
    t.equal(downsamplePcm16(new Int16Array(882), 44100, 16000).length, 320);
    const same = new Int16Array(4);
    t.equal(downsamplePcm16(same, 16000, 16000), same, 'the same rate is passed through');
    t.end();
});

t.test('the header describes 16 kHz mono 16-bit PCM and the data written', t => {
    let now = 0;
    const file = path.join(scratch(t), 'them.wav');
    const recorder = new WavRecorder(file, 0, () => now);
    recorder.write(frame(100), 48000);
    now = 20;
    recorder.close();
    const bytes = fs.readFileSync(file);
    t.equal(bytes.toString('ascii', 0, 4), 'RIFF');
    t.equal(bytes.toString('ascii', 8, 12), 'WAVE');
    t.equal(bytes.readUInt16LE(22), 1, 'mono');
    t.equal(bytes.readUInt32LE(24), RECORDING_SAMPLE_RATE);
    t.equal(bytes.readUInt16LE(34), 16, '16-bit');
    t.equal(bytes.readUInt32LE(40), bytes.length - 44, 'data size');
    t.equal(bytes.readUInt32LE(4), bytes.length - 8, 'RIFF size');
    t.end();
});

t.test('silence the capture dropped is put back after a keepalive; a stall after speech is not padded', t => {
    let now = 1000;
    const file = path.join(scratch(t), 'them.wav');
    const recorder = new WavRecorder(file, 0, () => now);

    recorder.write(frame(0), 48000); // first audio 1 s after the start: 1 s of leading silence
    t.equal(samplesOf(file).length, 16000);

    now = 2000; // the next keepalive came late: the gap before it is filled
    recorder.write(frame(500), 48000);
    t.equal(samplesOf(file).length, 32000, 'speech starts at 2 s');
    t.equal(samplesOf(file)[31999], 500);

    now = 3000; // a late chunk right after speech is a stall: written as it comes
    recorder.write(frame(500), 48000);
    t.equal(samplesOf(file).length, 32320, 'no silence inside speech');

    recorder.write(frame(0), 48000); // a keepalive: the clock is caught up before the next chunk
    now = 4000;
    recorder.write(frame(0), 48000);
    t.equal(samplesOf(file).length, 64000, 'back on the wall clock at 4 s');

    now = 5000;
    recorder.close();
    t.equal(samplesOf(file).length, 80000, 'silence up to the end of the meeting');
    t.end();
});

t.test('speech after silence carries 300 ms of dropped audio: it goes over the padding and ends at the wall clock', t => {
    let now = 0;
    const file = path.join(scratch(t), 'them.wav');
    const recorder = new WavRecorder(file, 0, () => now);
    for (now = 100; now <= 5000; now += 100) recorder.write(frame(0), 48000); // a keepalive every 100 ms
    t.equal(samplesOf(file).length, 80000);
    now = 5020; // the first speech frame with the 300 ms before it: 320 ms in one chunk
    recorder.write(Buffer.from(new Int16Array(15360).fill(700).buffer), 48000);
    const samples = samplesOf(file);
    t.equal(samples.length, 80320, 'the file still ends at the wall clock');
    t.equal(samples[75199], 0);
    t.equal(samples[75200], 700, 'the dropped audio starts 320 ms before the wall clock');
    t.end();
});

t.test('a capture restart in a meeting is a gap: the next chunk goes at the wall clock', t => {
    let now = 1000;
    const file = path.join(scratch(t), 'them.wav');
    const recorder = new WavRecorder(file, 0, () => now);
    recorder.write(frame(500), 48000);
    recorder.markGap();
    now = 4000;
    recorder.write(frame(500), 48000);
    t.equal(samplesOf(file).length, 64000);
    t.end();
});

t.test('the header follows the data every 5 s, so a crash leaves a playable file', t => {
    let now = 0;
    const file = path.join(scratch(t), 'them.wav');
    const recorder = new WavRecorder(file, 0, () => now);
    for (now = 20; now <= 5000; now += 20) recorder.write(frame(500), 48000);
    const bytes = fs.readFileSync(file);
    t.equal(bytes.readUInt32LE(40), bytes.length - 44, 'not closed, and the header already has the data size');
    recorder.close();
    t.end();
});

t.test('a write error stops only the recording, and closing after it does not throw', t => {
    let now = 20;
    const file = path.join(scratch(t), 'them.wav');
    const recorder = new WavRecorder(file, 0, () => now);
    const writeSync = fs.writeSync;
    const errors: unknown[] = [];
    const consoleError = console.error;
    console.error = (...args: unknown[]) => { errors.push(args); };
    Reflect.set(fs, 'writeSync', () => { throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }); });
    t.teardown(() => { Reflect.set(fs, 'writeSync', writeSync); console.error = consoleError; });
    t.doesNotThrow(() => recorder.write(frame(500), 48000));
    Reflect.set(fs, 'writeSync', writeSync);
    t.doesNotThrow(() => recorder.write(frame(500), 48000), 'later chunks are ignored');
    t.doesNotThrow(() => recorder.close());
    t.equal(fs.statSync(file).size, 44, 'nothing more was written');
    t.ok(errors.length > 0, 'the failure is logged');
    t.end();
});

t.test('a meeting without the microphone records only system audio; deleting removes the folder', t => {
    const root = scratch(t);
    const recording = startRecording('meeting-1', Date.now(), false, root);
    t.equal(recording.me, null);
    recording.them.close();
    t.ok(fs.existsSync(path.join(root, 'meeting-1', 'them.wav')));
    t.notOk(fs.existsSync(path.join(root, 'meeting-1', 'me.wav')));

    deleteRecording('../meeting-1', root);
    t.ok(fs.existsSync(path.join(root, 'meeting-1')), 'an id that is not a plain meeting id removes nothing');
    deleteRecording('meeting-1', root);
    t.notOk(fs.existsSync(path.join(root, 'meeting-1')));
    t.end();
});
