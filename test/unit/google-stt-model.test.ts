import t from 'tap';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { mockRequire } from '../../node_modules/@tapjs/mock/dist/esm/mock-require.js';
import { fetchSttModels } from '../../electron/utils/sttModels';

t.test('the Google Cloud model list is its default model, with no key and without asking the service', async t => {
    t.same(await fetchSttModels('google', ''), [{ id: 'latest_long', label: 'latest_long' }]);
});

t.test('a typed Google Cloud model reaches the recognition request; an empty one keeps the default', async t => {
    const models: string[] = [];
    class SpeechClient {
        streamingRecognize(request: { config: { model: string } }) {
            models.push(request.config.model);
            return Object.assign(new EventEmitter(), { end() {}, destroy() {} });
        }
    }
    const { GoogleSTT } = mockRequire(path.resolve('electron/audio/GoogleSTT.ts'), {
        '@google-cloud/speech': { SpeechClient },
    }) as { GoogleSTT: new () => { setModel(model: string): void; start(): void; stop(): void } };
    for (const model of ['', ' invented-model-id ']) {
        const stt = new GoogleSTT();
        stt.setModel(model);
        stt.start();
        stt.stop();
    }
    t.same(models, ['latest_long', 'invented-model-id']);
});
