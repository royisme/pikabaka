import t from 'tap';
import { shortLanguageLabel } from '../src/lib/languageLabel';

t.test('language labels are at most four characters', async (t) => {
  t.equal(shortLanguageLabel('chinese', 'Chinese (Simplified)'), '中文');
  t.equal(shortLanguageLabel('english-us', 'English (United States)'), 'EN');
  t.equal(shortLanguageLabel('english-india'), 'EN');
  t.equal(shortLanguageLabel('french'), 'FR');
  t.equal(shortLanguageLabel('japanese'), '日本語');
  for (const value of ['chinese', 'english-uk', 'russian', 'spanish', 'korean', 'turkish', 'swahili', 'x']) {
    t.ok(shortLanguageLabel(value, value).length <= 4, value);
  }
});

t.test('an unknown language falls back to its first two letters', async (t) => {
  t.equal(shortLanguageLabel('swahili', 'Swahili'), 'SW');
  t.equal(shortLanguageLabel('???', '???'), '???');
});
