import 'fake-indexeddb/auto';
import { AI_MODELS, buildAskRequest } from '@twtdash/shared';
import { afterEach, beforeEach, expect, it, describe, vi } from 'vitest';
import { runAiCategorization, testApiKey } from '../ai';
import { AI_RUN_KEY, writeLocal } from '../ai-config';
import { askAi, retrieveForQuestion, suggestQuestions, translateText } from '../ask';
import { db, defaultCategories, ensureCategories } from '../db';
import { en } from '@/i18n/en';
import { DEFAULT_SETTINGS, settingsItem, type Settings } from '../storage';
import type { Bookmark } from '../types';

/**
 * The privacy policy: private notes, tags and collections never leave the
 * device. Every AI feature is run for real here and every request inspected.
 * A new AI feature belongs in FEATURES.
 */
const NOTE = 'divorce-lawyer-meeting-note';
const TAG = 'confidential-salary-tag';
const COLLECTION = 'Secret-surprise-party';
const PRIVATE = /divorce|lawyer|confidential|salary|surprise|coll-77/i;

const BYOK: Settings = { ...DEFAULT_SETTINGS, ai: { ...DEFAULT_SETTINGS.ai, provider: 'byok', apiKey: 'nvapi-x' } };
const PRO: Settings = { ...DEFAULT_SETTINGS, ai: { ...DEFAULT_SETTINGS.ai, provider: 'pro' }, license: { key: 'K', instanceId: 'i', status: 'active', validatedAt: 1 } };
const post = {
  id: 'p1', url: 'https://x.com/a/status/1', text: 'Public words about gardening', createdAt: 1, author: { id: 'a', name: 'A', handle: 'a' }, media: [], links: [], sources: ['bookmark'],
  savedAt: 1, capturedAt: 1, updatedAt: 1, category: 'other', categorySource: 'rule', tags: [TAG], collections: ['coll-77'], starred: 1, archived: 0, read: 0, note: NOTE, facets: [],
} as unknown as Bookmark;

const FEATURES: Array<[string, (s: Settings) => Promise<unknown>]> = [
  ['categorise', () => runAiCategorization()],
  ['re-run', () => runAiCategorization({ force: true, ids: ['p1'] })],
  ['ask, matched through the note', (settings) => askAi({ question: 'what about gardening?', context: retrieveForQuestion(NOTE, [post]).context, settings })],
  ['ask a follow-up', (settings) => askAi({ question: 'more', context: [post], settings, history: [{ question: 'gardening?', answer: 'Plant in spring [1].' }] })],
  ['translate', (settings) => translateText(post.text, 'hi', settings)],
  ['check a key', () => testApiKey('nvapi-x', AI_MODELS[0]!.id)],
];

let sent: string[] = [];
beforeEach(async () => {
  sent = [];
  writeLocal(AI_RUN_KEY, null);
  await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.categories.clear()]);
  await ensureCategories();
  await db.collections.add({ id: 'coll-77', name: COLLECTION, emoji: '', color: '#000', createdAt: 1, order: 0 });
  await db.bookmarks.add(structuredClone(post));
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push(`${url} ${JSON.stringify(init.headers)} ${init.body as string}`);
    const content = '{"results":[{"id":"p1","category":"ai","tags":[],"summary":""}]}';
    return Response.json({ text: 'x', results: [{ id: 'p1', category: 'ai', tags: [], summary: '' }], choices: [{ finish_reason: 'stop', message: { content } }] });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('no AI request contains a note, a tag or a collection', () => {
  for (const [provider, settings] of [['own NVIDIA key', BYOK], ['Pro', PRO]] as const) {
    for (const [name, use] of FEATURES) {
      it(`${name} (${provider})`, async () => {
        await settingsItem.setValue(settings);
        await use(settings);
        expect(sent.length).toBeGreaterThan(0);
        if (name !== 'check a key') expect(sent.join()).toContain('gardening');
        expect(sent.join()).not.toMatch(PRIVATE);
      });
    }
  }

  it('they still help choose the posts, on the device', () => {
    const other = { ...post, id: 'p2', note: '', tags: [], collections: [] };
    expect(retrieveForQuestion('divorce lawyer', [other, post]).context.map((b) => b.id)).toEqual(['p1']);
    expect(retrieveForQuestion('confidential', [other, post]).context.map((b) => b.id)).toEqual(['p1']);
  });

  it('a suggested question, one click from being sent, names none of them', () => {
    const bookmarks = Array.from({ length: 9 }, (_, i) => ({ ...post, id: `p${i}`, category: 'dev' }));
    // `tags` is what the Ask screen used to pass along.
    const input = { bookmarks, categories: defaultCategories(), categoryCounts: new Map([['dev', 9]]), authors: [{ handle: 'a', count: 9 }], tags: [[TAG, 9]] };
    for (const locale of ['en', 'hi', 'ta']) {
      const texts = suggestQuestions({ ...input, locale }).map((s) => s.text);
      expect(texts.length).toBeGreaterThan(2);
      expect(texts.join()).not.toMatch(PRIVATE);
    }
  });

  it('the hosted API drops them too when an old extension version sends them', () => {
    const body = JSON.stringify(buildAskRequest({ question: 'q', posts: [{ id: 'p1', author: '@a', text: 'gardening', note: NOTE, tags: [TAG] }], model: 'm' }));
    expect(body).toContain('gardening');
    expect(body).not.toMatch(PRIVATE);
  });
});

describe('what is sent is what twtdash says', () => {
  const rich = {
    ...post, media: [{ type: 'photo' }], links: [{ url: 'https://l.example/x', display: 'l.example/x', domain: 'l.example' }],
    card: { title: 'CARDTITLE' }, quoted: { author: { name: 'Q', handle: 'q' }, text: 'QUOTEDTEXT' },
  } as unknown as Bookmark;

  it('sorting: also category keywords, link titles, quoted posts and media', async () => {
    await settingsItem.setValue(BYOK);
    await db.bookmarks.put(rich);
    await db.categories.update('dev', { keywords: 'MYKEYWORD' });
    await runAiCategorization();
    for (const word of ['MYKEYWORD', 'CARDTITLE', 'QUOTEDTEXT', 'l.example/x', '1 image', 'p1']) expect(sent.join()).toContain(word);
    for (const said of ['ID', 'text', 'author', 'links', 'link titles', 'quoted post', 'media', 'names', 'descriptions', 'keywords']) expect(en['settings.aiSentSort']).toContain(said);
  });

  it('Ask: no more than 12 posts, and three earlier exchanges', async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ ...rich, id: `m${i}`, text: `gardening number ${i} about ${'abcdefghijklmnopqrstuvwxyzABCD'[i]}x`, author: { id: `a${i}`, name: `A${i}`, handle: `a${i}`, avatar: '', verified: false } }));
    const history = Array.from({ length: 5 }, (_, i) => ({ question: `EARLIER${i}`, answer: 'x' }));
    await askAi({ question: 'gardening', context: retrieveForQuestion('gardening', many).context, settings: BYOK, history });
    expect(sent.join().match(/<post n=/g)!.length).toBe(12);
    expect(sent.join().match(/EARLIER/g)!.length).toBe(3);
    expect(sent.join()).not.toMatch(/1 image/);
    expect(en['settings.aiSentAsk']).toMatch(/up to three earlier.*up to 12 posts/);
  });

  it('a translation on its way ends when the key is removed', async () => {
    await settingsItem.setValue(BYOK);
    let calls = 0;
    vi.stubGlobal('fetch', (_u: string, init: RequestInit) => {
      calls++;
      void settingsItem.setValue(DEFAULT_SETTINGS);
      return new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason as Error), { once: true }));
    });
    await expect(translateText('hello', 'hi', BYOK)).rejects.toMatchObject({ key: 'ask.error.setupTranslate' });
    expect(calls).toBe(1);
  });
});
