/** The script in X's page on the rebuilt site: what it reads, when, and what it makes of it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { consentEnvelope, readMainEnvelope, type MainMessage } from '../bridge-protocol';
import { ana, embeddedA, embeddedB, entry, newBookmarks, newFolder, newFolderList, newId, newLikes, newPage1, newPage2, newPost } from './fixtures-new-x';

type Kind<K extends MainMessage['kind']> = Extract<MainMessage, { kind: K }>;
const API = 'https://api.x.com/graphql/hash/';

beforeEach(() => void vi.resetModules());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open({ cookie = 'twid=u%3D900', path = '/i/history', consent = true as boolean | null, viewerId = undefined as string | undefined } = {}) {
  const heard: MainMessage[] = [];
  const accounts: Array<string | undefined> = [];
  const listeners: Array<(e: unknown) => void> = [];
  const answers = new Map<string, () => Response>();
  /** Every script whose text was looked at. */
  const looked: string[] = [];
  let observe: (records: unknown[]) => void = () => {};
  let observing = false;
  const w = {
    __INITIAL_DATA__: viewerId ? { viewerId } : undefined,
    addEventListener: (type: string, f: (e: unknown) => void) => type === 'message' && listeners.push(f),
    postMessage: (m: unknown) => {
      const read = readMainEnvelope(structuredClone(m));
      if (read) heard.push(read.msg), accounts.push(read.account);
    },
    fetch: async (url: string) => (answers.get(url) ?? (() => Response.json({})))(),
  } as Record<string, unknown>;
  vi.stubGlobal('window', w);
  vi.stubGlobal('document', { cookie, readyState: 'loading', addEventListener() {} });
  vi.stubGlobal('location', { origin: 'https://x.com', href: `https://x.com${path}`, pathname: path });
  vi.stubGlobal('XMLHttpRequest', class { open() {} send() {} });
  vi.stubGlobal(
    'MutationObserver',
    class {
      constructor(f: (r: unknown[]) => void) {
        observe = f;
      }
      observe() {
        observing = true;
      }
      disconnect() {
        observing = false;
      }
    },
  );
  ((await import('@/entrypoints/x-main.content')).default as unknown as { main(): void }).main();
  const agree = (yes: boolean) => listeners.forEach((f) => f({ source: w, data: consentEnvelope(yes) }));
  if (consent !== null) agree(consent);
  return {
    heard,
    accounts,
    looked,
    agree,
    of: <K extends MainMessage['kind']>(kind: K) => heard.filter((m): m is Kind<K> => m.kind === kind),
    watching: () => observing,
    /** X writes a script into its page, which takes itself out again. */
    write: (text: string) => {
      const script = {
        nodeName: 'SCRIPT',
        nodeType: 1,
        isConnected: false,
        get textContent() {
          looked.push(text);
          return text;
        },
      };
      observe([{ addedNodes: [script] }]);
    },
    ask: async (op: string, json: unknown, variables?: object, init: ResponseInit = {}) => {
      const url = API + op;
      answers.set(url, () => (typeof json === 'string' ? new Response(json, init) : Response.json(json, init)));
      const res = await (w.fetch as typeof fetch)(url, { method: 'POST', body: JSON.stringify(variables ? { variables } : {}) });
      await new Promise((r) => setTimeout(r, 10));
      return res;
    },
  };
}
const ids = (m: Kind<'timeline'>) => m.tweets.map((t) => t.tweet.id);

describe('the first page, which X writes into its page', () => {
  it.each([
    ['settled query', embeddedA],
    ['relay message', embeddedB],
  ])('%s: read once, as the top of the list', async (_, write) => {
    const x = await open();
    x.write(write(newPage1));
    x.write(write(newPage1)); // the page can hold it twice
    await x.ask('BookmarkTimeline', newPage2, { cursor: 'BOTTOM-1' });
    const [one, two, ...rest] = x.of('timeline');
    expect(rest).toEqual([]);
    expect(one).toMatchObject({ source: 'bookmark', op: 'Bookmarks', embedded: true, bottom: 'BOTTOM-1', unreadable: 0 });
    expect(one!.cursor).toBeUndefined();
    expect([ids(one!).length, ids(two!).length, two!.cursor, two!.embedded]).toEqual([5, 3, 'BOTTOM-1', undefined]);
    expect(new Set(x.accounts)).toEqual(new Set(['900']));
  });

  it('is not looked at before consent, and never after a no', async () => {
    const x = await open({ consent: null });
    x.write(embeddedA(newPage1));
    await x.ask('BookmarkTimeline', newPage2, { cursor: 'BOTTOM-1' });
    expect([x.looked, x.heard]).toEqual([[], []]);
    x.agree(false);
    x.write(embeddedA(newPage1));
    expect([x.looked, x.heard, x.watching()]).toEqual([[], [], false]);
    // Agreeing later does not bring back what was let go.
    x.agree(true);
    expect([x.looked, x.heard]).toEqual([[], []]);
  });

  it('with consent given a moment later, it comes before what X asked for meanwhile', async () => {
    const x = await open({ consent: null });
    x.write(embeddedB(newPage1));
    await x.ask('BookmarkTimeline', newPage2, { cursor: 'BOTTOM-1' });
    x.agree(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(x.of('timeline').map((m) => m.bottom)).toEqual(['BOTTOM-1', 'BOTTOM-2']);
  });

  it('nobody answers: it is let go unread', async () => {
    vi.useFakeTimers();
    const x = await open({ consent: null });
    x.write(embeddedA(newPage1));
    vi.advanceTimersByTime(10_001);
    x.agree(true);
    expect([x.looked, x.heard]).toEqual([[], []]);
  });

  it('cut short: said to be lost, not empty', async () => {
    const x = await open();
    const text = embeddedA(newPage1);
    x.write(text.slice(0, text.length / 2));
    expect(x.heard).toMatchObject([{ kind: 'failed', source: 'bookmark', lost: true }]);
  });

  it('folders and likes in the page', async () => {
    const x = await open({ path: '/i/history/likes' });
    x.write(embeddedA(newFolderList));
    x.write(embeddedA(newLikes([entry(newPost(11, ana, 'Liked'), 1)])));
    expect(x.of('folders')[0]!.folders).toHaveLength(2);
    expect(x.of('timeline')).toMatchObject([{ source: 'like', op: 'Likes', embedded: true }]);
  });
});

describe('X’s requests on the rebuilt site', () => {
  it('a request with a name nobody has seen is known by its answer, and remembered when it fails', async () => {
    const x = await open();
    await x.ask('qzWk', newPage1, {});
    expect(x.of('timeline')).toMatchObject([{ op: 'Bookmarks', asked: 'qzWk' }]);
    await x.ask('qzWk', '', { cursor: 'BOTTOM-1' }, { status: 429 });
    expect(x.of('failed')).toMatchObject([{ op: 'Bookmarks', status: 429 }]);
  });

  it('a folder is never taken for the main list', async () => {
    const x = await open({ path: '/i/history/bookmarks/7001' });
    await x.ask('anything', newFolder([entry(newPost(1, ana, 'In a folder'), 1)]), {});
    expect(x.of('timeline')).toMatchObject([{ op: 'BookmarkFolderTimeline', folderId: '7001' }]);
  });

  it('likes: whose they are decides', async () => {
    const x = await open({ cookie: '', viewerId: '900' });
    await x.ask('likesQuery', newLikes([entry(newPost(1, ana, 'Liked'), 1)], '55'), { userId: '55' });
    expect(x.of('timeline')).toEqual([]);
    await x.ask('likesQuery', newLikes([entry(newPost(1, ana, 'Liked'), 1)]), { userId: '900' });
    expect(x.of('timeline')).toMatchObject([{ source: 'like' }]);
    expect(x.accounts.at(-1)).toBe('900');
  });

  it('a list X has renamed inside is a change, with its shape; other requests only leave their name', async () => {
    const x = await open();
    await x.ask('BookmarkTimeline', { data: { saved_things: { rows: [{ body: 'A secret text' }] } } }, {});
    expect(x.of('failed')).toMatchObject([{ changed: true, shape: ['data.saved_things.rows[].body: string'] }]);
    await x.ask('HomeTimeline', { data: { home: {} } }, {});
    expect(x.of('heard')).toEqual([{ kind: 'heard', op: 'HomeTimeline', status: 200 }]);
    expect(JSON.stringify(x.heard)).not.toContain('secret');
  });

  it('an empty list is empty; posts that cannot be read are counted', async () => {
    const x = await open();
    await x.ask('BookmarkTimeline', newBookmarks([]), {});
    const moved = JSON.parse(JSON.stringify(newPage1).replaceAll('"full_text"', '"body_text"'));
    await x.ask('BookmarkTimeline', moved, {});
    const [none, bad] = x.of('timeline');
    expect(none).toMatchObject({ empty: true, unreadable: 0 });
    expect(bad!.empty).toBeUndefined();
    expect(bad!.unreadable).toBeGreaterThanOrEqual(4);
    expect(bad!.shape!.some((l) => l.endsWith('details.body_text: string'))).toBe(true);
  });

  it('X itself always gets its answer whole', async () => {
    const x = await open();
    expect(await (await x.ask('BookmarkTimeline', newPage1, {})).json()).toEqual(newPage1);
  });
});

describe('what the user does, and what X says', () => {
  it.each([
    ['BookmarkAdd', 'saved', 'bookmark'],
    ['BookmarkDelete', 'removed', 'bookmark'],
    ['CreateBookmark', 'saved', 'bookmark'],
    ['DeleteBookmark', 'removed', 'bookmark'],
  ])('%s', async (op, kind, source) => {
    const x = await open({ path: '/home' });
    const id = newId(1);
    await x.ask('HomeTimeline', { data: { home: { items: [{ tweet_results: { result: newPost(1, ana, 'Seen at home') } }] } } }, {});
    await x.ask(op, { data: { done: 'Done' } }, { tweet_id: id });
    expect(x.heard.at(-1)).toMatchObject({ kind, source, tweetId: id, ...(kind === 'saved' ? { tweet: { text: 'Seen at home' } } : {}) });
    const n = x.heard.length;
    await x.ask(op, { errors: [{ code: 37 }], data: { done: null } }, { tweet_id: id });
    expect(x.heard.slice(n).filter((m) => m.kind === 'saved' || m.kind === 'removed')).toEqual([]);
  });

  it.each([
    ['HomeTimeline', 403],
    ['BookmarkTimeline', 200],
  ])('a locked account is told apart, whatever was asked for (%s, %s)', async (op, status) => {
    const x = await open();
    await x.ask(op, { errors: [{ code: 326, message: 'To protect our users…' }] }, {}, { status });
    expect(x.of('failed')).toContainEqual(expect.objectContaining({ locked: true }));
    const y = await open();
    await y.ask(op, { errors: [{ code: 88 }] }, {}, { status: 429 });
    expect(y.of('failed').some((m) => m.locked)).toBe(false);
  });
});
