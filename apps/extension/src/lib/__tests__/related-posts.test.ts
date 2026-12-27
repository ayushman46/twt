import { describe, expect, it } from 'vitest';
import { relatedPosts } from '../related-posts';
import type { Bookmark } from '../types';

const post = (id: string, text: string, more: Partial<Bookmark> = {}): Bookmark =>
  ({ id, text, url: `https://x.com/a/status/${id}`, author: { id: 'a', handle: 'sourdough', name: 'Starter', avatar: '', verified: false }, createdAt: 1, savedAt: Number(id), updatedAt: 1, sources: ['bookmark'], media: [], links: [], hashtags: [], mentions: [], metrics: {}, category: 'other', facets: [], tags: [], collections: [], note: '', read: false, starred: false, archived: false, ...more }) as unknown as Bookmark;
const ids = (list: Bookmark[]) => list.map((b) => b.id);

const open = post('1', 'How I feed my sourdough starter: flour, water and a warm kitchen. https://bread.example/recipe');

describe('posts under the open one', () => {
  it('share telling words with it, most first; the newest of the category do not count', () => {
    const all = [
      open,
      post('20', 'My rent went up again this year and I really want to move'),
      post('21', 'The best thing about today: people were nice to each other'),
      post('12', 'Flour matters more than technique. Sourdough needs a warm place and a healthy starter'),
      post('11', 'A sourdough loaf with rye flour'),
      post('30', 'Bought flour'), // one word is chance
      post('31', 'recipe example bread https://bread.example/recipe'), // an address is no topic
    ];
    expect(ids(relatedPosts(open, all, []))).toEqual(['12', '11']);
    expect(ids(relatedPosts(open, all, [all[3]!]))).toEqual(['11']);
  });

  it('are none when nothing is about the same thing', () => {
    expect(relatedPosts(open, [open, post('2', 'Really good thread about time and people, worth reading today'), post('3', '')], [])).toEqual([]);
    expect(relatedPosts(post('9', ''), [open, post('9', '')], [])).toEqual([]);
  });

  it('a word that the whole category uses says nothing', () => {
    const all = Array.from({ length: 60 }, (_, i) => post(String(100 + i), `Language model release number ${i}`, { category: 'ai' }));
    expect(relatedPosts(post('1', 'A language model release for phones', { category: 'ai' }), all, [])).toEqual([]);
  });

  it('works in Hindi, and with a hashtag', () => {
    const hi = post('1', 'सुबह की चाय और अदरक का सही तरीका');
    expect(ids(relatedPosts(hi, [post('2', 'अदरक वाली चाय घर पर'), post('3', 'आज बारिश हुई')], []))).toEqual(['2']);
    expect(ids(relatedPosts(post('1', 'x', { hashtags: ['Chess'] }), [post('2', 'y', { hashtags: ['chess'] })], []))).toEqual(['2']);
  });

  it('stays quick in a large category', () => {
    const w = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango'.split(' ');
    const all = Array.from({ length: 10_000 }, (_, i) => post(String(i + 10), Array.from({ length: 40 }, (_, k) => w[(i * 7 + k * k) % 20]! + String.fromCharCode(97 + ((i + k) % 26), 97 + (i % 26))).join(' ')));
    relatedPosts(all[0]!, all, []);
    const t0 = performance.now();
    relatedPosts(all[1]!, all, []);
    expect(performance.now() - t0).toBeLessThan(400);
  });
});
