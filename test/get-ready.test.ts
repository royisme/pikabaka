import t from 'tap';
import { getReadyLine, getReadyRows, type ReadyInput } from '../src/lib/getReady';

const allReady: ReadyInput = {
  permissions: { microphone: 'granted', screen: 'granted' },
  speech: { configured: true, anyConfigured: true },
  speechError: null,
  answers: { connectionId: 'invented-connection', model: 'invented-model' },
};
const status = (input: ReadyInput, key: string) => getReadyRows(input).find((row) => row.key === key);

t.test('everything chosen and allowed: four rows, all Ready, no launcher line', async (t) => {
  const rows = getReadyRows(allReady);
  t.same(rows.map((row) => row.key), ['microphone', 'screen', 'speech', 'answers']);
  t.same(rows.map((row) => row.status), ['Ready', 'Ready', 'Ready', 'Ready']);
  t.ok(rows.every((row) => !row.action));
  t.equal(getReadyLine(rows), null);
});

t.test('a permission is Ready when granted, otherwise Not allowed with its Allow button', async (t) => {
  for (const state of ['denied', 'not-determined', 'restricted']) {
    const row = status({ ...allReady, permissions: { microphone: state, screen: 'granted' } }, 'microphone');
    t.equal(row?.status, 'Not allowed', state);
    t.same(row?.action, { label: 'Allow…', permission: 'microphone' });
  }
  t.same(status({ ...allReady, permissions: { microphone: 'granted', screen: 'denied' } }, 'screen')?.action, { label: 'Allow…', permission: 'screen' });
});

t.test('an unreadable permission shows words and no status word', async (t) => {
  const unknown = status({ ...allReady, permissions: { microphone: 'unknown', screen: 'granted' } }, 'microphone');
  t.equal(unknown?.status, undefined);
  t.equal(unknown?.detail, 'The system did not report this permission.');
  const unread = status({ ...allReady, permissions: undefined }, 'screen');
  t.equal(unread?.status, undefined);
  t.equal(unread?.detail, 'Not checked yet.');
  t.equal(getReadyLine(getReadyRows({})), null, 'rows nobody read are not counted as not ready');
});

t.test('speech recognition: Not set up, Not working with the real error, otherwise Ready', async (t) => {
  const none = status({ ...allReady, speech: { configured: false, anyConfigured: false } }, 'speech');
  t.equal(none?.status, 'Not set up');
  t.same(none?.action, { label: 'Open Connections', section: 'providers' });
  const other = status({ ...allReady, speech: { configured: false, anyConfigured: true } }, 'speech');
  t.equal(other?.status, 'Not set up');
  t.same(other?.action, { label: 'Open Audio', section: 'audio' });
  const failed = status({ ...allReady, speechError: 'invented-model is not a model of this service' }, 'speech');
  t.equal(failed?.status, 'Not working');
  t.equal(failed?.detail, 'invented-model is not a model of this service');
  t.same(failed?.action, { label: 'Open Audio', section: 'audio' });
  t.equal(status(allReady, 'speech')?.status, 'Ready');
  t.equal(status({ ...allReady, speech: undefined }, 'speech')?.status, undefined);
});

t.test('an old speech error does not hide that no service is chosen', async (t) => {
  t.equal(status({ ...allReady, speech: { configured: false, anyConfigured: false }, speechError: 'invented error' }, 'speech')?.status, 'Not set up');
});

t.test('answers: Not set up without a connection or a model, otherwise Ready; no model is called', async (t) => {
  t.equal(status({ ...allReady, answers: { connectionId: '', model: '' } }, 'answers')?.status, 'Not set up');
  t.equal(status({ ...allReady, answers: { connectionId: 'invented-connection', model: '  ' } }, 'answers')?.status, 'Not set up');
  t.same(status({ ...allReady, answers: { connectionId: '', model: '' } }, 'answers')?.action, { label: 'Open Models', section: 'models' });
  t.equal(status(allReady, 'answers')?.status, 'Ready');
  t.equal(status({ ...allReady, answers: undefined }, 'answers')?.status, undefined);
});

t.test('the launcher line counts the rows that are not Ready and says one thing in the singular', async (t) => {
  const one = getReadyRows({ ...allReady, answers: { connectionId: '', model: '' } });
  t.equal(getReadyLine(one), '1 thing to set up before a meeting');
  const three = getReadyRows({
    permissions: { microphone: 'denied', screen: 'granted' },
    speech: { configured: true, anyConfigured: true },
    speechError: 'invented error',
    answers: { connectionId: '', model: '' },
  });
  t.equal(getReadyLine(three), '3 things to set up before a meeting');
});
