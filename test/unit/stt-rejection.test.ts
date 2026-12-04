import t from 'tap';
import { EventEmitter } from 'node:events';
import { mockRequire } from '../../node_modules/@tapjs/mock/dist/esm/mock-require.js';
import path from 'node:path';

/** Records every timer the code under test starts, without running it. */
function recordTimeouts(t: Tap.Test): number[] {
    const delays: number[] = [];
    const original = globalThis.setTimeout;
    globalThis.setTimeout = ((_fn: () => void, ms?: number) => {
        delays.push(ms ?? 0);
        return original(() => {}, 0);
    }) as typeof setTimeout;
    t.teardown(() => { globalThis.setTimeout = original; });
    return delays;
}

class FakeSocket extends EventEmitter {
    static OPEN = 1;
    static sockets: FakeSocket[] = [];
    readyState = 0;
    closed = 0;
    constructor() { super(); FakeSocket.sockets.push(this); }
    close() { this.closed++; }
    send() {}
    ping() {}
}

type Provider = EventEmitter & { start(): void; stop(): void };

function load(file: string, exportName: string): { stt: Provider; ws: FakeSocket; errors: Error[] } {
    FakeSocket.sockets = [];
    const mod = mockRequire(path.resolve(file), {
        ws: { __esModule: true, default: FakeSocket, WebSocket: FakeSocket },
    }) as Record<string, new (key: string) => Provider>;
    const stt = new mod[exportName]('invented-key');
    const errors: Error[] = [];
    stt.on('error', err => errors.push(err));
    stt.start();
    return { stt, ws: FakeSocket.sockets[0], errors };
}

t.test('Soniox: an error before any answer stops reconnecting; one after an answer does not', async t => {
    const delays = recordTimeouts(t);
    const refused = load('electron/audio/SonioxStreamingSTT.ts', 'SonioxStreamingSTT');
    refused.ws.readyState = 1;
    refused.ws.emit('open');
    refused.ws.emit('message', JSON.stringify({ error_code: 400, error_message: 'invented bad setting' }));
    refused.ws.emit('close', 1006, Buffer.from(''));
    t.equal(refused.errors.length, 1);
    t.match(refused.errors[0].message, 'invented bad setting');
    t.equal(refused.ws.closed, 1);
    t.same(delays, [], 'no reconnect is scheduled');
    refused.stt.stop();

    const dropped = load('electron/audio/SonioxStreamingSTT.ts', 'SonioxStreamingSTT');
    dropped.ws.readyState = 1;
    dropped.ws.emit('open');
    dropped.ws.emit('message', JSON.stringify({ tokens: [] }));
    dropped.ws.emit('message', JSON.stringify({ error_code: 503, error_message: 'invented overload' }));
    dropped.ws.emit('close', 1006, Buffer.from(''));
    t.equal(delays.length, 1, 'a reconnect is scheduled');
    dropped.stt.stop();
});

t.test('ElevenLabs: an error before session_started is the service refusing the request: one Error with its words, no reconnect', async t => {
    const delays = recordTimeouts(t);
    const { stt, ws, errors } = load('electron/audio/ElevenLabsStreamingSTT.ts', 'ElevenLabsStreamingSTT');
    ws.emit('open');
    ws.emit('message', JSON.stringify({ message_type: 'invalid_request', error: "The model_id 'invented-model' is invalid." }));
    ws.emit('message', JSON.stringify({ message_type: 'invalid_request', error: 'a second error before the close' }));
    ws.emit('close', 1008, Buffer.from(''));
    t.equal(errors.length, 1);
    t.equal(errors[0].message, "The model_id 'invented-model' is invalid.");
    t.equal(ws.closed, 1);
    t.same(delays, [], 'no reconnect is scheduled');
    stt.stop();
});

t.test('ElevenLabs: the text of a refusal can be an object with a message, or missing', async t => {
    recordTimeouts(t);
    const object = load('electron/audio/ElevenLabsStreamingSTT.ts', 'ElevenLabsStreamingSTT');
    object.ws.emit('message', JSON.stringify({ message_type: 'invalid_request', message: { message: 'invented detail' } }));
    t.equal(object.errors[0].message, 'invented detail');
    object.stt.stop();
    const missing = load('electron/audio/ElevenLabsStreamingSTT.ts', 'ElevenLabsStreamingSTT');
    missing.ws.emit('message', JSON.stringify({ message_type: 'invented_type' }));
    t.equal(missing.errors[0].message, 'invented_type');
    missing.stt.stop();
});

t.test('ElevenLabs: a drop after the session was ready still reconnects', async t => {
    const delays = recordTimeouts(t);
    const { stt, ws, errors } = load('electron/audio/ElevenLabsStreamingSTT.ts', 'ElevenLabsStreamingSTT');
    ws.emit('open');
    ws.emit('message', JSON.stringify({ message_type: 'session_started', config: {} }));
    ws.emit('close', 1006, Buffer.from(''));
    t.same(errors, []);
    t.equal(delays.length, 1, 'a reconnect is scheduled');
    stt.stop();
});
