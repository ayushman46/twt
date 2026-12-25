import 'fake-indexeddb/auto';
import { AI_MODELS, buildAskRequest } from '@twtdash/shared';
import { afterEach, beforeEach, expect, it, describe, vi } from 'vitest';
import { runAiCategorization, testApiKey } from '../ai';
import { AI_RUN_KEY, writeLocal } from '../ai-config';
import { askAi, retrieveForQuestion, translateText } from '../ask';
import { db, ensureCategories } from '../db';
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

  it('the hosted API drops them too when an old extension version sends them', () => {
    const body = JSON.stringify(buildAskRequest({ question: 'q', posts: [{ id: 'p1', author: '@a', text: 'gardening', note: NOTE, tags: [TAG] }], model: 'm' }));
    expect(body).toContain('gardening');
    expect(body).not.toMatch(PRIVATE);
  });
});
