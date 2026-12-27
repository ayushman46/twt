/** The Recall screen itself, on a small page: what it says and does when posts leave today's plan. */
import 'fake-indexeddb/auto';
import { parseHTML } from 'linkedom';
import { act, createElement, type ReactNode } from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { db } from '@/lib/db';
import { addDays, dayKey, pendingIds, recallSessionItem, recallStatsItem, updateRecallPrefs, type RecallSession } from '@/lib/recall';
import type { Bookmark } from '@/lib/types';

const { lib, toasts } = vi.hoisted(() => ({ lib: { value: {} as Record<string, unknown> }, toasts: [] as Array<[string, { description?: string }?]> }));
vi.mock('@/hooks/library', () => ({ useLibrary: () => lib.value }));
vi.mock('sonner', () => ({ toast: Object.assign((...a: [string, { description?: string }?]) => toasts.push(a), { error: () => {}, dismiss: () => {} }) }));
vi.mock('@/components/DetailPanel', () => ({ DetailPanel: () => null }));
vi.mock('@/components/recall/SettingsPopover', () => ({ SettingsPopover: () => null }));
vi.mock('@/components/recall/DoneWith', () => ({ DoneWith: () => null }));
vi.mock('@/components/recall/Picture', () => ({ warmPictures: () => {} }));
vi.mock('@/components/recall/Week', () => ({ WeekLine: () => null, WeekDays: () => null }));
vi.mock('@/components/SyncControl', () => ({ startSync: () => {}, SyncButton: () => null }));
vi.mock('@/components/ui/overlays', () => ({ Dialog: () => null }));
vi.mock('@/components/ui/primitives', async (original) => ({ ...(await original<typeof import('@/components/ui/primitives')>()), PageHeader: () => null, Page: (p: { children?: ReactNode }) => p.children }));
vi.mock('@/components/recall/Answers', () => ({ Answers: () => null }));
vi.mock('@/components/recall/RecallPost', () => ({
  RecallPost: () => createElement('video', { controls: true }),
  AddNote: () => null,
  ReadLater: (p: { onClick: () => void }) => createElement('button', { 'data-later': '', onClick: p.onClick }),
}));

const DAY = 86_400_000;
const post = (i: number, over: Partial<Bookmark> = {}) =>
  ({
    id: `p${i}`, url: `https://x.com/u/status/${i}`, text: `Post number ${i}, with words worth another look.`, lang: 'en', createdAt: Date.now() - 40 * DAY, savedAt: Date.now() - 40 * DAY, capturedAt: 0, updatedAt: 0,
    author: { id: 'a', name: 'Ann', handle: 'ann', avatar: '', verified: false }, media: [], links: [], hashtags: [], mentions: [], metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
    isReply: false, isNote: false, sources: ['bookmark'], category: 'dev', categorySource: 'rule', tags: [], collections: [], starred: 0, archived: 0, read: 1, note: '', facets: [], ...over,
  }) as Bookmark;

const library = (posts: Bookmark[]) => {
  lib.value = { loading: false, partial: false, bookmarks: posts, byId: new Map(posts.map((b) => [b.id, b])), categories: [], categoryMap: new Map(), counts: { total: posts.length, categories: new Map() } };
};

let root: Root;
const session = () => recallSessionItem.getValue() as Promise<RecallSession>;
const text = () => document.getElementById('root')!.textContent ?? '';
const settle = (ms = 10) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
const until = async (ok: () => unknown) => {
  for (let i = 0; i < 150 && !(await ok()); i++) await settle();
  expect(await ok()).toBeTruthy();
};
const press = async (key: string, on: EventTarget = document.body) => {
  const e = Object.assign(new window.Event('keydown', { bubbles: true, cancelable: true }), { key });
  await act(async () => void on.dispatchEvent(e));
  await settle(30);
};
const later = async () => {
  await act(async () => document.querySelector<HTMLElement>('[data-later]')!.click());
  await settle(30);
};
const open = async () => {
  const { createRoot } = await import('react-dom/client');
  const { RecallView } = await import('../RecallView');
  root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(createElement(RecallView)));
};

describe('the Recall screen', { timeout: 20_000 }, () => {
  beforeAll(() => {
    const { window, document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
    Object.assign(window, { setTimeout, clearTimeout, setInterval, clearInterval, scrollTo: () => {}, innerHeight: 800, innerWidth: 1280 });
    // Reduced motion: a post leaves at once.
    for (const [name, value] of Object.entries({
      window, document, Element: window.Element, HTMLElement: window.HTMLElement, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true,
      matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    })) vi.stubGlobal(name, value);
  });

  beforeEach(async () => {
    fakeBrowser.reset();
    await Promise.all([db.recall.clear(), db.bookmarks.clear(), db.categories.clear()]);
    const posts = Array.from({ length: 12 }, (_, i) => post(i));
    await db.bookmarks.bulkPut(posts);
    library(posts);
    await updateRecallPrefs({ cardsPerDay: 5 });
  });
  afterEach(async () => act(async () => root.unmount()));

  it('plans again when every post of the plan was archived before any answer', async () => {
    await open();
    await until(async () => (await session())?.ids.length === 5 && document.querySelector('video'));
    const before = (await session()).ids;
    await db.bookmarks.where('id').anyOf(before).modify({ archived: 1 });
    library((lib.value.bookmarks as Bookmark[]).map((b) => (before.includes(b.id) ? { ...b, archived: 1 as const } : b)));
    await act(async () => root.render(createElement((await import('../RecallView')).RecallView, { key: 'again' })));
    await until(async () => (await session())?.ids.length === 5 && !(await session()).ids.some((id) => before.includes(id)));
  });

  it('with every post put off, offers more and does not call a streak at risk safe', async () => {
    const today = dayKey(Date.now());
    await recallStatsItem.setValue({ totalReviews: 10, longest: 2, activeDays: [addDays(today, -2), addDays(today, -1)], restDays: [], daily: {} });
    await open();
    await until(() => document.querySelector('[data-later]'));
    for (let i = 0; i < 5; i++) await later();
    await until(() => text().includes('All caught up'));
    expect(text()).not.toContain('Your streak is safe today.');
    const more = [...document.querySelectorAll('button')].find((b) => b.textContent!.includes('Review 5 more'))!;
    await act(async () => more.click());
    await until(async () => pendingIds(await session()).length === 5 && document.querySelector('video'));
  });

  it('with nothing but posts from a file, says that a sync comes first, not that all is done until tomorrow', async () => {
    const posts = Array.from({ length: 3 }, (_, i) => ({ ...post(i), partial: true }));
    await db.bookmarks.clear();
    await db.bookmarks.bulkPut(posts);
    library(posts);
    await open();
    await until(() => text().includes('Recall starts after a sync'));
    expect(text()).not.toContain('Next session');
  });

  it('never takes an arrow key for an answer; the numbers answer, from a video too', async () => {
    await open();
    await until(() => document.querySelector('video'));
    for (const on of [document.querySelector('video')!, document.body]) for (const key of ['ArrowRight', 'ArrowLeft']) await press(key, on);
    expect((await session()).reviewed).toEqual([]);
    expect((await recallStatsItem.getValue()).totalReviews).toBe(0);
    await press('2', document.querySelector('video')!);
    await until(async () => (await session()).reviewed.length === 1);
  });

  it('says what Recall is until the first answer, also after a post was put off', async () => {
    const intro = 'Each day Recall picks a few posts you saved.';
    await open();
    await until(() => document.querySelector('video') && text().includes(intro));
    await later();
    expect(text()).toContain(intro);
    await press('2');
    await until(async () => (await session()).reviewed.length === 1);
    expect(text()).not.toContain(intro);
    await press('z');
    await until(() => text().includes(intro));
  });

  it('with nothing more to bring up, mentions the category filter only when there is one', async () => {
    for (const categories of [['dev'], []]) {
      await updateRecallPrefs({ categories, everything: !categories.length, cardsPerDay: 20 });
      toasts.length = 0;
      await open();
      await until(() => document.querySelector('[data-later]'));
      while (document.querySelector('[data-later]')) await later();
      await until(() => text().includes('All caught up'));
      await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent!.includes('Review 5 more'))!.click());
      await until(() => toasts.some(([title]) => title === 'That’s everything for now'));
      const [, opts] = toasts.find(([title]) => title === 'That’s everything for now')!;
      expect(!!opts?.description).toBe(!!categories.length);
      if (!categories.length) break;
      await act(async () => root.unmount());
      fakeBrowser.reset();
      await db.recall.clear();
    }
  });

  it('earns the day again when it is finished a second time after an undo', async () => {
    const earned = async () => (await recallStatsItem.getValue()).activeDays.includes(dayKey(Date.now()));
    await open();
    await until(() => document.querySelector('video'));
    for (let n = 1; n <= 4; n++) {
      await press('2');
      await until(async () => (await session()).reviewed.length === n);
    }
    await later();
    await until(earned);
    await press('z');
    await until(async () => pendingIds(await session()).length === 1);
    await press('z');
    await until(async () => pendingIds(await session()).length === 2);
    expect(await earned()).toBe(false);
    await press('2');
    await until(async () => (await session()).reviewed.length === 4);
    await later();
    await until(earned);
  });
});
