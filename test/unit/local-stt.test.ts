import t from 'tap';
import path from 'node:path';
import { mockRequire } from '../../node_modules/@tapjs/mock/dist/esm/mock-require.js';
import type * as RestSttModule from '../../electron/audio/RestSTT';
import { chineseOrUnknown, LOCAL_STT_MODEL } from '../../electron/audio/RestSTT';

function localStt(reply: unknown) {
    const posts: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    const { RestSTT } = mockRequire(path.resolve('electron/audio/RestSTT.ts'), {
        axios: {
            post: async (url: string, form: { getBuffer: () => Buffer }, options: { headers: Record<string, string> }) => {
                posts.push({ url, body: form.getBuffer().toString('utf8'), headers: options.headers });
                return { data: reply };
            },
        },
    }) as typeof RestSttModule;
    return { RestSTT, posts };
}

async function upload(stt: InstanceType<typeof RestSttModule.RestSTT>) {
    const events: unknown[] = [];
    stt.on('transcript', (event) => events.push(event));
    stt.start();
    stt.write(Buffer.alloc(8000, 1));
    await (stt as unknown as { flushAndUpload: () => Promise<void> }).flushAndUpload();
    stt.stop();
    return events;
}

t.test('auto asks the local server for auto by name, one JSON body, the 2B model and no key', async t => {
    const { RestSTT, posts } = localStt({ text: '意思是我们四个人在咖啡馆。', language: 'auto' });
    const stt = new RestSTT('local', '', undefined, 'http://127.0.0.1:8000/');
    stt.setRecognitionLanguage('auto');
    const events = await upload(stt);
    t.equal(posts.length, 1);
    t.equal(posts[0].url, 'http://127.0.0.1:8000/v1/audio/transcriptions');
    t.ok(posts[0].body.includes(`name="model"\r\n\r\n${LOCAL_STT_MODEL}\r\n`), 'the model path is sent as written');
    t.match(posts[0].body, /name="language"\r\n\r\nauto\r\n/, 'the model would otherwise assume English');
    t.match(posts[0].body, /name="response_format"\r\n\r\nverbose_json\r\n/);
    t.notOk(posts[0].headers.Authorization, 'no key is sent');
    t.same(events, [{ text: '意思是我们四个人在咖啡馆。', isFinal: true, confidence: 1, detectedLanguage: 'zh' }], 'the server says "auto"; the text says Chinese');
});

t.test('a chosen language is sent as its code and labels the text', async t => {
    const { RestSTT, posts } = localStt({ text: 'On est quatre au café.' });
    const stt = new RestSTT('local', '', undefined, 'http://127.0.0.1:8000');
    stt.setRecognitionLanguage('french');
    const events = await upload(stt);
    t.match(posts[0].body, /name="language"\r\n\r\nfr\r\n/);
    t.same(events, [{ text: 'On est quatre au café.', isFinal: true, confidence: 1, detectedLanguage: 'fr' }]);
});

t.test('Chinese is named only when Han characters are at least 30% of the letters', async t => {
    t.equal(chineseOrUnknown('我们一共数出八张桌子。'), 'zh');
    t.equal(chineseOrUnknown('我们学习 bonjour 这个词'), 'zh', 'a French word inside a Chinese sentence');
    t.equal(chineseOrUnknown('Il reste neuf ou dix places.'), undefined);
    t.equal(chineseOrUnknown('Bonjour, vous avez une table? 意思是你好'), undefined, 'mostly French: it is translated');
    t.equal(chineseOrUnknown('3.30 ...'), undefined, 'no letters');
    t.equal(chineseOrUnknown('明日の会議は十時です'), undefined, 'kana: Japanese, not Chinese');
});
