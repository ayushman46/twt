/** The Library page: its actions touch the posts it shows, and only once it has them all. */
import { isValidElement } from 'react';
import { Toolbar } from 'radix-ui';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Button, EmptyState } from '@/components/ui/primitives';
import { ExportItems } from '@/components/ExportItems';
import { MenuItem, MenuRadioGroup } from '@/components/ui/overlays';
import { MasonryGrid } from '@/components/Layouts';
import { usePostKeys } from '@/hooks/post-keys';
import type { Route } from '@/hooks/route';
import { useUi } from '@/store/ui';
import { LibraryView } from '@/views/LibraryView';
import * as files from '../export';
import * as ops from '../library-ops';
import { searchIndex } from '../scan-search';
import { sendAsked } from '../send-to-ai';
import { DEFAULT_SETTINGS } from '../storage';
import type { Bookmark } from '../types';
import { mount } from './hooks-runner';

const page = vi.hoisted(() => ({ lib: {} as Record<string, unknown> }));
vi.mock('@/hooks/library', async (original) => ({ ...(await original<typeof import('@/hooks/library')>()), useLibrary: () => page.lib }));
vi.mock('@/components/library/SearchSuggestions', () => ({ useSearchSuggestions: () => ({ panel: null, field: {}, listeners: {}, leave: () => {}, onKey: () => false }) }));
vi.mock('../library-ops', async (original) => ({ ...(await original<typeof import('../library-ops')>()), readPosts: vi.fn(), removePosts: vi.fn(), focusPost: vi.fn() }));
vi.mock('../export', async (original) => ({ ...(await original<typeof import('../export')>()), exportCsv: vi.fn() }));
vi.mock('@/components/run-export', async (original) => ({ ...(await original<typeof import('@/components/run-export')>()), runExport: (run: () => unknown) => run() }));

const post = (id: string, over: Partial<Bookmark> = {}) =>
  ({ id, text: `Post ${id}`, url: `https://x.com/a/status/${id}`, author: { id: 'a', handle: 'ann', name: 'Ann', avatar: '' }, createdAt: 1, savedAt: Number(id), updatedAt: 1, sources: ['bookmark'], media: [], links: [], hashtags: [], mentions: [], metrics: {}, category: 'other', facets: [], tags: [], collections: [], note: '', read: 0, starred: 0, archived: 0, ...over }) as unknown as Bookmark;
const picture = { media: [{ type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' }] } as unknown as Partial<Bookmark>;

function library(bookmarks: Bookmark[], partial = false) {
  searchIndex.sync(bookmarks);
  const none = new Map();
  page.lib = { loading: false, partial, failed: false, bookmarks, byId: new Map(bookmarks.map((b) => [b.id, b])), categories: [], categoryMap: none, collections: [], collectionMap: none, authors: [], tags: [], allTags: [], counts: { all: bookmarks.length, total: bookmarks.length, archived: 0, categories: none, collections: none, facets: none } };
}

type Props = Record<string, any>;
/** Everything the page draws of this kind, with what its bar draws. */
function find(tree: unknown, is: (type: unknown, props: Props) => boolean): Props[] {
  const found: Props[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!isValidElement(node)) return;
    const props = node.props as Props;
    if (is(node.type, props)) found.push(props);
    if (node.type === ExportItems) return walk(mount(ExportItems, props as Parameters<typeof ExportItems>[0]).render());
    if (typeof props.children === 'function') Object.values(props.children('wide') as Props).forEach(walk);
    else Object.values(props).forEach(walk);
  };
  walk(tree);
  return found;
}
const words = (node: unknown): string => (Array.isArray(node) ? node.map(words).join('') : isValidElement(node) ? words((node.props as Props).children) : typeof node === 'string' ? node : '').trim();

const ALL = { page: 'library', scope: { kind: 'all' } } as unknown as Route;
const onAi = vi.fn();
const show = (scope: Route = ALL) => mount(LibraryView, { route: scope, settings: DEFAULT_SETTINGS, aiAvailable: true, onAi }).render();
const item = (tree: unknown, label: string) => find(tree, (type, p) => type === MenuItem && words(p.children) === label)[0]!;
const pill = (tree: unknown) => find(tree, (type, p) => type === Toolbar.Button && /^Sort \d/.test(words(p.children)))[0];
const loading = (tree: unknown) => find(tree, (type) => (type as { name?: string }).name === 'LoadingPosts').length;
const nothing = (tree: unknown) => find(tree, (type) => type === EmptyState).length;
const EXPORTS = ['Copy as list', 'Markdown (.md)', 'Spreadsheet (.csv)', 'Obsidian vault (.zip)', 'Backup (.json)'];

const listeners = new Map<string, Set<(e: unknown) => void>>();
const press = (key: string, repeat = false) => {
  const e = { key, repeat, target: null, defaultPrevented: false, preventDefault: vi.fn() };
  for (const l of [...(listeners.get('keydown') ?? [])]) l(e);
};

beforeEach(() => {
  vi.clearAllMocks();
  listeners.clear();
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    addEventListener: (name: string, fn: (e: unknown) => void) => void (listeners.get(name) ?? listeners.set(name, new Set()).get(name)!).add(fn),
    removeEventListener: (name: string, fn: (e: unknown) => void) => void listeners.get(name)?.delete(fn),
    scrollTo: () => {},
    open: vi.fn(),
    scrollY: 0,
    innerHeight: 800,
  });
  vi.stubGlobal('Element', class {});
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('document', { body: {}, documentElement: {}, activeElement: null, querySelector: () => null, querySelectorAll: () => [], addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('location', { hash: '#/library/all', pathname: '/', search: '' });
  vi.stubGlobal('history', { state: null, replaceState: () => {}, pushState: () => {} });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('CSS', { escape: (s: string) => s });
  useUi.setState({ query: '', sort: 'saved', view: 'grid', selection: new Set(), focusId: null, activeId: null, selectMode: false, sending: null });
});

describe('what leaves the browser', () => {
  it('"Sort N with AI" asks to send exactly the N posts of this view, not the whole library', () => {
    library([post('1', { starred: 1 }), post('2', { starred: 1, aiAt: 5 }), post('3', { starred: 1, partial: true }), post('4'), post('5')]);
    const button = pill(show({ page: 'library', scope: { kind: 'starred' } } as unknown as Route))!;
    expect(words(button.children)).toBe('Sort 1 with AI');
    button.onClick();
    // One click sends nothing: the dialog says how many go and to whom, and only its answer sends them.
    expect(onAi).not.toHaveBeenCalled();
    expect(useUi.getState().sending).toEqual({ ids: ['1'], force: false });
    sendAsked(onAi);
    expect(onAi.mock.calls).toEqual([[['1'], false]]);
  });

  it('in the gallery only the posts with a picture', () => {
    library([post('1', picture), post('2')]);
    useUi.setState({ view: 'gallery' });
    const tree = show();
    expect(words(pill(tree)!.children)).toBe('Sort 1 with AI');
    pill(tree)!.onClick();
    expect(useUi.getState().sending).toEqual({ ids: ['1'], force: false });
    item(tree, 'Sort this view again with AI').onSelect();
    expect(useUi.getState().sending).toEqual({ ids: ['1'], force: true });
    expect(onAi).not.toHaveBeenCalled();
  });
});

it('the gallery marks as read and exports what it shows', () => {
  library([post('1', picture), post('2')]);
  useUi.setState({ view: 'gallery' });
  const tree = show();
  item(tree, 'Mark all as read').onSelect();
  expect(vi.mocked(ops.readPosts).mock.calls[0]![0].map((b) => b.id)).toEqual(['1']);
  item(tree, 'Spreadsheet (.csv)').onSelect();
  expect(vi.mocked(files.exportCsv).mock.calls[0]![0]!.map((b) => b.id)).toEqual(['1']);
});

it('private notes go along only when ticked, and every row says which', () => {
  library([post('1', { note: 'mine' }), post('2')]);
  const menu = mount(ExportItems, find(show(), (type) => type === ExportItems)[0] as Parameters<typeof ExportItems>[0]);
  const tick = (tree: unknown) => find(tree, (_, p) => typeof p.set === 'function' && 'on' in p)[0];
  let tree = menu.render();
  expect(tick(tree)!.on).toBe(false);
  item(tree, 'Spreadsheet (.csv)').onSelect();
  expect(vi.mocked(files.exportCsv).mock.lastCall![1]).toMatchObject({ notes: false });
  tick(tree)!.set(true);
  tree = menu.render();
  expect(item(tree, 'Copy as list, with your notes')).toBeDefined();
  item(tree, 'Spreadsheet with your notes (.csv)').onSelect();
  expect(vi.mocked(files.exportCsv).mock.lastCall![1]).toMatchObject({ notes: true });
  // Nothing to choose without a note.
  library([post('2')]);
  expect(tick(mount(ExportItems, find(show(), (type) => type === ExportItems)[0] as Parameters<typeof ExportItems>[0]).render())).toBeUndefined();
});

describe('while the rest of the library is loading', () => {
  it('nothing acts on the part that is there', () => {
    const labels = ['Mark all as read', 'Sort this view again with AI', ...EXPORTS];
    library([post('1')], true);
    const early = show();
    expect(labels.filter((l) => !item(early, l).disabled)).toEqual([]);
    expect(pill(early)).toBeUndefined();
    library([post('1')]);
    const done = show();
    expect(labels.filter((l) => item(done, l).disabled)).toEqual([]);
    expect(pill(done)).toBeDefined();
  });

  it.each([
    ['a view', { page: 'library', scope: { kind: 'starred' } }, '', 'grid'],
    ['a search', ALL, 'from:bob', 'grid'],
    ['the gallery', ALL, '', 'gallery'],
  ] as const)('%s without a post yet is loading, not empty', (_, route, query, view) => {
    useUi.setState({ query, view });
    library([post('1')], true);
    const early = show(route as unknown as Route);
    expect([loading(early), nothing(early)]).toEqual([1, 0]);
    library([post('1')]);
    expect(loading(show(route as unknown as Route))).toBe(0);
  });
});

describe('the order of a search', () => {
  const list = [post('1', { text: 'rust notes', tags: ['rust'] }), post('2', { text: 'mostly about something else, and rust' })];
  const order = (tree: unknown) => (find(tree, (type) => type === MasonryGrid)[0]!.items as Bookmark[]).map((b) => b.id);
  const pick = (tree: unknown, sort: string) => find(tree, (type, p) => type === MenuRadioGroup && p.value !== 'grid')[0]!.onValueChange(sort);

  it('"Recently saved" can be chosen with words, and stays chosen', () => {
    library(list);
    useUi.setState({ query: 'rust' });
    expect(order(show())).toEqual(['1', '2']);
    pick(show(), 'saved');
    expect(order(show())).toEqual(['2', '1']);
    expect(find(show(), (type, p) => type === MenuRadioGroup && p.value === 'saved')).toHaveLength(1);
    pick(show(), 'relevance');
    expect(order(show())).toEqual(['1', '2']);
  });

  it('chosen without words it is the usual order: the next search has the best match first', () => {
    library(list);
    pick(show(), 'newest');
    pick(show(), 'saved');
    expect(order(show())).toEqual(['2', '1']);
    useUi.setState({ query: 'rust' });
    expect(order(show())).toEqual(['1', '2']);
  });
});

describe('a view without a post to show', () => {
  const scope = (kind: string, value?: string) => ({ page: 'library', scope: { kind, value } }) as unknown as Route;
  const empty = (route: Route = ALL, query = '') => {
    useUi.setState({ query });
    const [state] = find(show(route), (type) => type === EmptyState);
    const buttons = find(state!.action, (type) => type === Button);
    return { title: state!.title, text: find(state!.children, (type) => type === 'p').map((p) => words(p.children)).join(), body: words(state!.children), labels: buttons.map((b) => words(b.children)), press: (i: number) => buttons[i]!.onClick() };
  };

  it('says that the post is in the Archive, and searches there', () => {
    library([post('1', { text: 'raft', archived: 1 }), post('2')]);
    const e = empty(ALL, 'raft');
    expect(e.text).toBe('1 archived post matches.');
    expect(e.labels).toEqual(['Search the archive', 'Clear search']);
    e.press(0);
    expect(location.hash).toBe('#/library/archived?q=raft');
  });

  it('offers the whole library from a view, when the post is there', () => {
    library([post('1', { text: 'raft' }), post('2', { starred: 1 })]);
    const e = empty(scope('starred'), 'raft');
    expect(e.labels).toEqual(['Search all bookmarks', 'Clear search']);
    e.press(0);
    expect(location.hash).toBe('#/library/all?q=raft');
    expect(empty(scope('starred'), 'paxos').labels).toEqual(['Clear search']);
  });

  it('takes the filters off and keeps the words', () => {
    library([post('1', { text: 'raft' })]);
    const e = empty(ALL, 'raft has:video');
    expect(e.labels).toEqual(['Clear filters', 'Clear search']);
    e.press(0);
    expect(useUi.getState().query).toBe('raft');
    expect(empty(ALL, 'has:video').labels).toEqual(['Clear filters']);
    // Counted as a filter, but there is nothing in it to take away.
    expect(empty(ALL, '"web apps" OR rust').labels).toHaveLength(1);
  });

  it('blames the word with a minus only when it is the reason', () => {
    library([post('1', { text: 'agents and crypto' })]);
    expect(empty(ALL, 'agents -crypto').body).toContain('are hidden by “-crypto”');
    expect(empty(ALL, 'raft -crypto').body).toContain('Nothing here contains “raft”');
  });

  it('has words of its own for each view', () => {
    library([post('1', { read: 1, archived: 1, category: 'ai' }), post('2', { read: 1 })]);
    expect(empty(scope('unread')).title).toBe('No unread posts');
    expect(empty(scope('tag', 'x')).body).toBe('No posts have this tag.');
    const e = empty(scope('category', 'ai'));
    expect([e.body, e.labels.join()]).toEqual(['Every post in this view is in the archive.', 'Open the archive']);
  });
});

it('a search typed while the library loads is announced once all of it is here', () => {
  vi.useFakeTimers();
  try {
    useUi.setState({ liveMessage: '' });
    library([post('1', { text: 'raft' })], true);
    const view = mount(LibraryView, { route: ALL, settings: DEFAULT_SETTINGS, aiAvailable: true, onAi }, { effects: true });
    view.render();
    useUi.setState({ query: 'raft' });
    view.render();
    vi.advanceTimersByTime(2000);
    expect(useUi.getState().liveMessage).toBe('');
    library([post('1', { text: 'raft' }), post('2', { text: 'raft too' })]);
    view.render();
    vi.advanceTimersByTime(2000);
    expect(useUi.getState().liveMessage).toMatch(/^2 /);
  } finally {
    vi.useRealTimers();
  }
});

describe('a key held down', () => {
  const posts = [post('3'), post('2'), post('1')];

  it('removes one post in the Library, and J goes on', () => {
    library(posts);
    const view = mount(LibraryView, { route: ALL, settings: DEFAULT_SETTINGS, aiAvailable: true, onAi }, { effects: true });
    view.render();
    useUi.setState({ activeId: '3' });
    view.render();
    press('d');
    view.render();
    press('d', true);
    press('o', true);
    expect(vi.mocked(ops.removePosts).mock.calls).toEqual([[['3']]]);
    expect(window.open).not.toHaveBeenCalled();
    expect(useUi.getState().activeId).toBe('2');
    press('j', true);
    expect(useUi.getState().activeId).toBe('1');
  });

  it('and on Home', () => {
    mount(() => usePostKeys(posts, new Map(posts.map((b) => [b.id, b])), true), {}, { effects: true }).render();
    useUi.setState({ activeId: '3' });
    press('d');
    press('d', true);
    expect(vi.mocked(ops.removePosts).mock.calls).toEqual([[['3']]]);
    press('j', true);
    expect(useUi.getState().activeId).toBe('1');
  });
});
