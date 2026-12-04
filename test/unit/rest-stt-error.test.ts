import t from 'tap';
import { describeUploadError } from '../../electron/audio/RestSTT';

// axios rejects with an Error whose `response` carries the status and body.
const failed = (status: number, data: unknown) =>
    Object.assign(new Error(`Request failed with status code ${status}`), { response: { status, data } });

t.test('a REST speech error carries the service text', async t => {
    const cases: Array<[string, unknown, string]> = [
        ['error.message', failed(400, { error: { message: 'The model x does not exist' } }), 'The model x does not exist (HTTP 400)'],
        ['error string', failed(400, { error: 'The model x does not exist' }), 'The model x does not exist (HTTP 400)'],
        ['message', failed(400, { message: 'The model x does not exist' }), 'The model x does not exist (HTTP 400)'],
        ['detail.message', failed(400, { detail: { message: 'The model x does not exist' } }), 'The model x does not exist (HTTP 400)'],
        ['plain body', failed(401, 'Incorrect API key provided'), 'Incorrect API key provided (HTTP 401)'],
        ['JSON string body', failed(400, '{"error":{"message":"The model x does not exist"}}'), 'The model x does not exist (HTTP 400)'],
        ['non-JSON body', failed(502, '<html>Bad gateway</html>'), '<html>Bad gateway</html> (HTTP 502)'],
        ['no response', new Error('Request failed with status code 400'), 'Request failed with status code 400'],
        ['nothing to read', failed(400, { unexpected: true }), 'Request failed with status code 400'],
    ];
    for (const [name, err, expected] of cases) {
        t.equal(describeUploadError(err).message, expected, name);
    }
});
