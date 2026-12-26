/** Library search beyond the word as typed: its other forms, and slips in it. */
import { describe, expect, it } from 'vitest';
import { SearchIndex } from '../scan-search';
import type { Bookmark } from '../types';
import { familyOf, wordsOf } from '../word-forms';
import { extraBookmark } from './eval/search-data';

const list = (...texts: string[]): Bookmark[] => texts.map((text, i) => extraBookmark({ id: String(i), text }, i));
const find = (texts: string[], q: string) => {
  const ix = new SearchIndex();
  ix.sync(list(...texts));
  return ix.search(q);
};
const ranked = (texts: string[], q: string) => [...find(texts, q)].sort((a, b) => b[1] - a[1]).map(([id]) => texts[Number(id)]);
const reaches = (q: string, word: string) => {
  const hits = find([`x ${word} x`], q);
  return hits.size === 1 && !hits.corrections.length;
};

describe('forms of a word', () => {
  it.each([
    ['restoring', 'restore'], ['focusing', 'focus'], ['focussing', 'focused'], ['pinning', 'pin'], ['licensing', 'licence'], ['deprescribe', 'deprescribing'], ['hoping', 'hope'],
    ['planned', 'planning'], ['studies', 'studying'], ['movies', 'movie'], ['travelling', 'traveled'], ['organise', 'organized'], ['colour', 'colors'], ['behaviour', 'behavior'],
    ['wrote', 'written'], ['built', 'build'], ['children', 'child'], ['analysis', 'analyses'], ['fine-tuned', 'fine-tuning'], ['follow-up', 'followup'], ['cofounder', 'co-founder'], ['cheatsheet', 'cheat sheet'],
    ['contaminated', 'contamination'], ['decide', 'decision'], ['subscribe', 'subscription'], ['investment', 'invested'], ['notify', 'notifications'], ['failure', 'failed'], ['reliable', 'reliability'],
  ])('%s and %s find each other', (a, b) => {
    expect([reaches(a, b), reaches(b, a)]).toEqual([true, true]);
    expect(find([`x ${b} x`], a)).toMatchObject({ partial: false, corrections: [] });
  });

  it.each([
    ['hoping', 'hop'], ['evening', 'even'], ['news', 'new'], ['canvas', 'canva'], ['string', 'str'], ['pasted', 'past'], ['commission', 'commit'], ['station', 'state'], ['apartment', 'apart'],
    ['speed', 'spe'], ['seed', 'see'], ['sees', 'seed'], ['production', 'product'], ['used', 'us'], ['pandas', 'panda'], ['the', 'thing'], ['university', 'universe'],
  ])('%s does not find %s', (a, b) => {
    expect(reaches(a, b)).toBe(false);
  });

  it('come after the word as typed, the nearer the form the higher, and are named to be marked', () => {
    const texts = ['a contamination scare', 'contaminate nothing', 'my uncontaminated tea', 'contaminated water'];
    expect(ranked(texts, 'contaminated')).toEqual(['contaminated water', 'contaminate nothing', 'a contamination scare', 'my uncontaminated tea']);
    expect(find(texts, 'contaminated').also.sort()).toEqual(['contaminate', 'contamination']);
    expect(find(texts, 'contaminated').translated.size).toBe(0);
  });

  it('keep the order of a phrase that some post has as typed', () => {
    expect(ranked(['design systems', 'our design system', 'system design'], 'design systems')).toEqual(['design systems', 'our design system']);
    expect(ranked(['how we interviewed our users', 'user interviews'], 'interviewing users')).toHaveLength(2);
  });

  it('no form is a word of three letters or fewer cut to nothing, and none is lost in packing', () => {
    for (const w of ['restoring', 'running', 'studies', 'wrote', 'organised']) {
      const all = Object.values(familyOf(w)).flat().flatMap((f) => [...f.tails].map((t) => f.base + t));
      for (const x of wordsOf(w, true)) if (x.length > 2 && !x.startsWith(w)) expect(all, w).toContain(x);
    }
  });
});

describe('slips', () => {
  it.each([
    ['distilation studnet', 'distillation for a student'], ['reproducable', 'reproducibility matters'], ['vulnerabilty', 'two vulnerabilities'], ['recieveables', 'receivables grow'], ['accomodaton', 'cheap accommodation'], ['terrafrom rename', 'terraform when renaming'],
  ])('"%s" finds "%s"', (q, text) => {
    const hits = find([text, 'nothing like it'], q);
    expect([...hits.keys()]).toEqual(['0']);
    expect(hits.corrections.length).toBeGreaterThan(0);
  });
  it('still helps when another word is nowhere in the library', () => {
    expect(find(['a phishing email'], 'phising simulation')).toMatchObject({ partial: true, corrections: [{ typed: 'phising', used: ['phishing'] }] });
  });
  it('are not seen in a word that is spelt right', () => {
    for (const [q, text] of [['retention', 'a rejection'], ['evening', 'even so'], ['canvas', 'made in canva']] as const) expect(find([text], q).corrections, q).toEqual([]);
  });
});
