/** The Library's layouts in a long list: how far the rows and tiles agree with the posts there are. */
import { parseHTML } from 'linkedom';
import { act, createElement, useLayoutEffect } from 'react';
import { renderToString } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ListLayout, MasonryGrid, TableLayout, type LayoutProps } from '@/components/Layouts';
import { PostDate, SortedCount } from '@/components/PostDate';
import { VirtualMasonry, virtualRegistry } from '@/components/VirtualMasonry';
import { fmtMonthDay, fmtShortDate } from '@/lib/format';
import type { Bookmark } from '@/lib/types';

const post = (i: number, over: Partial<Bookmark> = {}) =>
  ({ id: String(i), text: `Post ${i}`, lang: 'en', author: { id: 'a', name: 'Ann', handle: 'ann', avatar: '' }, media: [], tags: [], collections: [], note: '', category: 'other', metrics: { likes: 1, views: 1 }, createdAt: 1_790_000_000_000, savedAt: 1_790_000_000_000, ...over }) as unknown as Bookmark;
const posts = (n: number, over?: Partial<Bookmark>) => Array.from({ length: n }, (_, i) => post(i, over));
const props = (items: Bookmark[], over: Partial<LayoutProps> = {}): LayoutProps => ({
  resetKey: 'all', items, categoryMap: new Map(), collectionMap: new Map(), selection: new Set(), focusId: null, selectMode: false, showSummary: true, showMetrics: true,
  density: 'comfortable', sort: 'newest', onSort: () => {}, onOpen: () => {}, onToggleSelect: () => {}, onSearch: () => {}, ...over,
});

describe('the grid', () => {
  const height = (html: string) => Number(/height:([\d.]+)px/.exec(html)![1]);

  it('leaves room for AI summaries only while they are shown', () => {
    const tall = (summary: string | undefined, showSummary: boolean) => height(renderToString(createElement(MasonryGrid, props(posts(3, { summary }), { showSummary }))));
    const plain = tall(undefined, true);
    expect(tall('What the post says. '.repeat(10), true)).toBeGreaterThan(plain);
    expect(tall('What the post says. '.repeat(10), false)).toBe(plain);
  });

  it('guesses the height of a post once, not again each time it is laid out', () => {
    const estimate = vi.fn((n: number) => n);
    const html = renderToString(createElement(VirtualMasonry<number>, { items: [100, 200, 300], getKey: String, estimate, render: () => null, minColWidth: 290, maxCols: 5, gap: 12 }));
    expect(height(html)).toBe(624);
    expect(estimate).toHaveBeenCalledTimes(3);
  });
});

describe('what a post says beside its author', () => {
  const words = (html: string) => html.replace(/<[^>]*>/g, '');

  it('the posted date says so where the others are dates of saving', () => {
    const at = Date.UTC(2023, 4, 4, 12);
    // Imported a minute after its made-up save time, with nothing from X to tell the real one.
    const unknown = post(1, { createdAt: at, savedAt: at + 60_000, capturedAt: at + 120_000 });
    expect(words(renderToString(createElement(PostDate, { b: unknown })))).toBe(`Posted ${fmtShortDate(at)}`);
    expect(words(renderToString(createElement(PostDate, { b: unknown, by: 'posted' })))).toBe(fmtShortDate(at));
    expect(words(renderToString(createElement(PostDate, { b: { ...unknown, capturedAt: at + 60_000 } })))).toBe(fmtShortDate(at + 60_000));
    // A recent one is a day too, never "Posted 3d".
    const recent = Date.now() - 3 * 86_400_000;
    expect(words(renderToString(createElement(PostDate, { b: { ...unknown, createdAt: recent, savedAt: recent + 60_000, capturedAt: recent + 120_000 } })))).toBe(`Posted ${fmtMonthDay(recent)}`);
  });

  it('the number a list is in order of', () => {
    const count = (n: number, metric: 'likes' | 'views', bare = false) => words(renderToString(createElement(SortedCount, { b: post(1, { metrics: { likes: n, views: n, replies: 0, retweets: 0, quotes: 0, bookmarks: 0 } }), metric, bare })));
    expect([count(4210, 'likes'), count(1, 'likes'), count(0, 'likes'), count(12_100, 'views'), count(0, 'views'), count(4210, 'likes', true)]).toEqual(['4.2K likes', '1 like', '0 likes', '12.1K views', '—', '4.2K']);
  });

  it('a table row says why it matched, and never calls a quote a media post', () => {
    const table = (over: Partial<Bookmark>, highlight?: string[]) => words(renderToString(createElement(TableLayout, props([post(1, over)], { highlight }))));
    expect(table({ note: 'biryani later' }, ['biryani'])).toContain('Notebiryani later·Post 1');
    expect(table({ text: '', quoted: { text: 'Quoted words', media: [] } as unknown as Bookmark['quoted'] })).toContain('Quoted words');
    const gone = table({ text: '', url: 'https://x.com/ann/status/1' });
    expect(gone).toContain('x.com/ann/status/1');
    expect(gone).not.toContain('Media post');
  });
});

describe('in a page', () => {
  let scrollY = 0;
  beforeAll(() => {
    const { window, document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
    for (const [name, value] of Object.entries<unknown>({
      window, document, location: { hash: '' }, HTMLElement: window.HTMLElement, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true,
      getComputedStyle: () => ({ top: '0', position: 'static' }), requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
      ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    })) vi.stubGlobal(name, value);
    // linkedom has no layout: the window is 800px high, and everything stands as far up as the page is scrolled.
    Object.assign(window, { innerHeight: 800 });
    Object.assign(window.HTMLElement.prototype, { getBoundingClientRect: () => ({ top: -scrollY, height: 0 }) });
    Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', { get: () => 600 });
  });
  afterAll(() => vi.unstubAllGlobals());

  it('keeps the grid in its columns when a post leaves after the estimates changed', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(document.getElementById('root')!);
    const numbers = Array.from({ length: 60 }, (_, i) => i);
    const even = () => 100;
    const firstTaller = (n: number) => (n ? 100 : 150);
    const draw = (items: number[], estimate: (n: number) => number) =>
      act(async () => root.render(createElement(VirtualMasonry<number>, { items, getKey: String, estimate, render: () => null, minColWidth: 290, maxCols: 2, gap: 12, keepKey: '50', resetKey: 'all' })));
    const place = () => (document.querySelector('[data-vkey="50"]') as HTMLElement).getAttribute('style');
    scrollY = 0;
    await draw(numbers, even);
    const before = place();
    // Far below the window, so it is dealt out again: to the other column.
    await draw(numbers, firstTaller);
    const dealt = place();
    expect(dealt).not.toBe(before);
    // Now it is in the window, and a post under it leaves.
    scrollY = 2600;
    await act(async () => virtualRegistry.look!());
    await draw(numbers.slice(0, -1), firstTaller);
    expect(place()).toBe(dealt);
    await act(async () => root.unmount());
  });

  it('a row tells the keyboard what it shows: the reason, and an address where there is nothing else', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(document.getElementById('root')!);
    scrollY = 0;
    const said = async (over: Partial<Bookmark>, density: LayoutProps['density'], highlight?: string[]) => {
      await act(async () => root.render(createElement(ListLayout, props([post(1, over)], { density, highlight }))));
      return document.getElementById('post-w-1')!.textContent;
    };
    for (const density of ['comfortable', 'compact'] as const) {
      expect(await said({ note: 'biryani later' }, density, ['biryani'])).toBe('Note: biryani later. Post 1');
      expect(await said({ text: '', url: 'https://x.com/ann/status/1' }, density)).toBe('x.com/ann/status/1');
    }
    await act(async () => root.unmount());
  });

  it('a table of 600px keeps the number it is in order of, and no other', async () => {
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(document.getElementById('root')!);
    const columns = () => [...document.querySelectorAll('th[data-sort]')].map((e) => e.getAttribute('data-sort'));
    await act(async () => root.render(createElement(TableLayout, props(posts(5), { sort: 'views' }))));
    expect(columns()).toEqual(['author', 'views', 'saved']);
    expect(document.querySelectorAll('tr[data-id="0"] td')).toHaveLength(5);
    await act(async () => root.render(createElement(TableLayout, props(posts(5)))));
    expect(columns()).toEqual(['author', 'posted']);
    await act(async () => root.unmount());
  });

  it('the table has rows at once when most of the list leaves while it is scrolled far down', async () => {
    const { createRoot } = await import('react-dom/client');
    const ids = () => [...document.querySelectorAll('tr[data-id]')].map((r) => Number((r as HTMLElement).dataset.id));
    const spacers = () => [...document.querySelectorAll('tbody tr[aria-hidden]')].map((r) => parseFloat((r as HTMLElement).style.height));
    let drawn: number[] = [];
    let room: number[] = [];
    /** What the first paint has, before the table looks where the page stands. */
    const Page = (p: LayoutProps) => {
      useLayoutEffect(() => {
        drawn = ids();
        room = spacers();
      });
      return createElement(TableLayout, p);
    };
    const root = createRoot(document.getElementById('root')!);
    scrollY = 1000 * 40;
    await act(async () => root.render(createElement(Page, props(posts(2000)))));
    expect(ids()[0]).toBe(985);
    expect(ids()).toHaveLength(50);

    await act(async () => root.render(createElement(Page, props(posts(100)))));
    expect([drawn[0], drawn.at(-1), room]).toEqual([50, 99, [50 * 40]]);
    // The page has not moved yet: still the end of the list, a window of it and the rows above.
    expect([ids()[0], ids().at(-1), spacers()]).toEqual([65, 99, [65 * 40]]);

    await act(async () => root.render(createElement(Page, props(posts(5)))));
    expect([drawn, room, ids(), spacers()]).toEqual([[0, 1, 2, 3, 4], [], [0, 1, 2, 3, 4], []]);
    await act(async () => root.unmount());
  });
});
