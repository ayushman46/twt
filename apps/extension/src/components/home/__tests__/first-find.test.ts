/** The help with the first search: when it comes, and words that really find something. */
import { describe, expect, it } from 'vitest';
import { BarSearch } from '@/lib/address-bar';
import { forAiPost as post } from '@/lib/__tests__/for-ai-reader';
import { firstWords, justImported } from '../first-find';

const DAY = 86_400_000;
const NOW = 1_790_000_000_000;

it('comes after the first import only, not to a library that has been there for longer', () => {
  expect(justImported(undefined, NOW)).toBe(false);
  expect(justImported({ startedAt: NOW - 1000 }, NOW)).toBe(false);
  expect(justImported({ startedAt: NOW - 1000, completedAt: NOW }, NOW)).toBe(true);
  // A full resync today keeps the start of the first import.
  expect(justImported({ startedAt: NOW - 90 * DAY, completedAt: NOW }, NOW)).toBe(false);
  expect(justImported({ completedAt: NOW - 8 * DAY }, NOW)).toBe(false);
  expect(justImported({ startedAt: NOW + DAY, completedAt: NOW + DAY }, NOW)).toBe(false);
});

describe('words to try', () => {
  const texts = (list: string[], patch = {}) => list.map((text, i) => post(`${text.length}${i}${JSON.stringify(patch).length}`, { text, author: { id: `${i}`, handle: `h${text.length}_${i}`, name: `N${i}`, avatar: '', verified: false }, ...patch }));
  const four = (s: string) => Array.from({ length: 4 }, (_, i) => `${s} ${'x'.repeat(i)}`);

  it('names in the middle of sentences, never headline words, days, links or handles', () => {
    const list = [...four('we moved to Postgres last year'), ...four('Read more. Tomorrow we ship'), ...four('how To Build things'), ...four('they build it, build again'), ...four('see you on Monday'), ...four('by @Someone at https://x.com/Figma ok')];
    expect(firstWords(texts(list)).map((w) => w.q)).toEqual(['Postgres']);
  });

  it('two names and a person; people alone where a script has no capitals; nothing from a library with neither', () => {
    const ana = { id: 'a', handle: 'ana_dev', name: 'Ana', avatar: '', verified: false };
    const list = [...texts(four('we use Postgres here')), ...texts(four('we like Figma here too')), ...texts(four('and Kafka, sometimes, is there'))].map((b, i) => (i < 5 ? { ...b, author: ana } : b));
    const found = firstWords(list);
    expect(found).toHaveLength(3);
    expect(found[2]).toEqual({ label: 'Ana', person: true, q: 'from:"ana_dev"' });
    const search = new BarSearch(list, [], []);
    for (const w of found) expect(search.find(w.q).length, w.q).toBeGreaterThanOrEqual(3);
    expect(firstWords(texts(four('यह एक पोस्ट है'), { author: ana }))).toEqual([{ label: 'Ana', person: true, q: 'from:"ana_dev"' }]);
    expect(firstWords([post('1'), post('2')])).toEqual([]);
  });

  it('nothing rude, nothing shouted at people, and no German nouns, which all have a capital', () => {
    expect(firstWords(texts([...four('we saw Hitler there'), ...four('what the Fucking thing'), ...four('all about Epstein now')]))).toEqual([]);
    expect(firstWords(texts(four('hello there'), { author: { id: 'r', handle: 'ok', name: 'Horny Dev', avatar: '', verified: false } }))).toEqual([]);
    expect(firstWords(texts(four('hello there'), { author: { id: 'r', handle: 'nsfw_dev', name: 'Dev', avatar: '', verified: false } }))).toEqual([]);
    expect(firstWords(texts(four('wir haben heute keine Zeit'), { lang: 'de' }))).toEqual([]);
    // Parts of harmless names.
    for (const w of ['Sussex', 'Scunthorpe', 'Essex']) expect(firstWords(texts(four(`we moved to ${w} last year`))).map((x) => x.q)).toEqual([w]);
  });

  it('nothing from the archive or from subjects that may embarrass on a shared screen', () => {
    expect(firstWords(texts(four('we went to Clinic today'), { category: 'health' }))).toEqual([]);
    expect(firstWords(texts(four('we use Postgres here'), { archived: 1 }))).toEqual([]);
  });
});
