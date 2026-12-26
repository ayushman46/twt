/** What a sync says when X did not give it everything, and the report people can send about it. */
import { describe, expect, it } from 'vitest';
import { setLocale, t } from '@/i18n/core';
import { readMainEnvelope, MAIN_SOURCE } from '../bridge-protocol';
import { IDLE_SYNC, type SyncState } from '../storage';
import { endedQuietly, pageMissing, reachedEnd, reachedFrontier, type SyncPage } from '../sync-frontier';
import { browserName, readReport, syncReport, type ReportFacts } from '../sync-report';
import { syncResult } from '../sync-text';
import { shapeOf } from '../x-shape';
import { newPage1 } from './fixtures-new-x';
import { idOf } from './sync-sim';

const posts = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: idOf(from + i) }));
const page = (p: Partial<SyncPage> & { n?: number }): SyncPage => ({ entryCount: (p.n ?? 20) + 2, unreadable: 0, posts: posts(p.n ?? 20), added: [], ...p });

describe('a page that went past us', () => {
  const second = page({ cursor: 'b1', bottom: 'b2', top: 't2' });
  it('the first one, which X writes into its page', () => {
    expect(pageMissing([second])).toBe(true);
    expect(pageMissing([page({ bottom: 'b1', top: 't1' }), second])).toBe(false);
  });
  it('one in the middle', () => expect(pageMissing([page({ bottom: 'b1', top: 't1' }), page({ cursor: 'b2', bottom: 'b3', top: 't3' })])).toBe(true));
  it('asking for newer posts is no gap, whether or not the page told how', () => {
    expect(pageMissing([page({ bottom: 'b1', top: 't1' }), page({ cursor: 't1', bottom: 'x', n: 0 })])).toBe(false);
    expect(pageMissing([page({ bottom: 'b1' }), page({ cursor: 'unknown', n: 0 })])).toBe(false);
  });
  it('what is not known is not held against X', () => expect(pageMissing([page({}), page({ cursor: '' })])).toBe(false));
});

describe('the end', () => {
  it('a list that X never had, a last word, the same cursor again', () => {
    expect(reachedEnd([page({ n: 0, entryCount: 0, empty: true })])).toBe(true);
    expect(reachedEnd([page({ last: true })])).toBe(true);
    expect(reachedEnd([page({ bottom: 'b1' }), page({ cursor: 'b1', bottom: 'b1', n: 3 })])).toBe(true);
    expect(reachedEnd([page({ bottom: 'b1' })])).toBe(false);
    expect(reachedEnd([page({ n: 0, entryCount: 0 })])).toBe(false);
  });
  it('is never one with posts we could not read', () => expect(reachedEnd([page({ n: 0, entryCount: 3, unreadable: 1 })])).toBe(false));
  it('silence after a page that was not full is the end; after a full one, or an unread or lost one, it is not', () => {
    const first = page({ bottom: 'b1' });
    expect(endedQuietly([page({ n: 11, bottom: 'b1' })])).toBe(true);
    expect(endedQuietly([first, page({ n: 19, cursor: 'b1', bottom: 'b2' })])).toBe(true);
    expect(endedQuietly([first])).toBe(false);
    expect(endedQuietly([first, page({ n: 11, cursor: 'b1', failed: true })])).toBe(false);
    expect(endedQuietly([first, page({ n: 11, cursor: 'b1', unreadable: 1 })])).toBe(false);
    expect(endedQuietly([])).toBe(false);
  });
});

it('another account’s list never ends a quick sync, by its number too', () => {
  const frontier = { ids: posts(20).map((p) => p.id), account: '900' };
  expect([reachedFrontier([page({})], frontier, { account: '900' }), reachedFrontier([page({})], frontier, { account: '901' }), reachedFrontier([page({})], frontier, {})]).toEqual([true, false, true]);
});

describe('what the result says', () => {
  const result = (s: Partial<SyncState>) => syncResult({ ...IDLE_SYNC, source: 'bookmark', mode: 'full', ...s } as SyncState, true)!;
  const all = (s: Partial<SyncState>) => `${result(s).title} ${result(s).description ?? ''}`;

  it.each(['en', 'hi'] as const)('how many could not be read is always there (%s)', async (lang) => {
    await setLocale(lang);
    for (const s of [{ status: 'done', ended: true, found: 9, added: 9 }, { status: 'done', ended: true, found: 9, added: 0 }, { status: 'done', ended: true, found: 0, added: 0 }, { status: 'stopped', reason: 'loadFailed', found: 9 }, { status: 'stopped', reason: 'pageMissing', found: 9 }, { status: 'error', reason: 'xChanged', found: 9 }] as Array<Partial<SyncState>>) {
      expect(all({ ...s, unread: 3 }), JSON.stringify(s)).toContain(t('sync.unread', { count: 3 }));
      expect(all({ ...s, unread: 0 }), JSON.stringify(s)).not.toContain(t('sync.unread', { count: 3 }));
    }
    await setLocale('en');
  });

  it('with posts unread, X never has "no bookmarks"', () => {
    expect(result({ status: 'done', ended: true, found: 0, added: 0 }).title).toBe(t('sync.noneBookmarks'));
    expect(result({ status: 'done', ended: true, found: 0, added: 0, unread: 1 }).title).not.toBe(t('sync.noneBookmarks'));
  });

  it('partly synced, and X changed its page, in plain words', () => {
    expect(result({ status: 'stopped', reason: 'pageMissing', found: 67 }).title).toBe('Partly synced: 67 posts read');
    expect(all({ status: 'error', reason: 'xChanged', found: 0 })).toMatch(/X changed its page and twtdash can’t read it yet.*What you have saved is safe/);
  });
});

describe('the report', () => {
  const facts: ReportFacts = {
    version: '1.2.5', browser: 'Chrome 142', site: 'rebuilt', place: '/i/history', source: 'bookmark', mode: 'full', status: 'error', reason: 'xChanged',
    firstPage: 'in the page', pages: 1, entries: 7, read: 0, unread: 5, failedPages: 0,
    requests: [{ op: 'BookmarkTimeline', status: 200, list: 'bookmark', embedded: true }, { op: 'HomeTimeline', status: 200 }],
    shape: shapeOf(newPage1),
  };

  it('says what a developer needs, and comes back whole', () => {
    const text = syncReport(facts);
    for (const line of ['Version: 1.2.5', 'Browser: Chrome 142', 'X: rebuilt site, page /i/history', 'Sync: bookmarks, full, error (xChanged)', 'First page: in the page', 'Entries: 7, posts read: 0, posts not read: 5', 'BookmarkTimeline: 200, bookmark list, in the page']) expect(text).toContain(line);
    expect(readReport(text)).toBe(text);
    for (const secret of ['Ana', 'Ben', 'example', 'smpl', '101', 'https://']) expect(text, secret).not.toContain(secret);
  });

  it('what a page puts in a name or a shape does not get in', () => {
    const text = syncReport({ ...facts, version: '1.2.5 @someone', requests: [{ op: 'Hi @someone https://x.com/a', status: 200 }, { op: 'id1884042626049677855', status: 200 }], shape: ['a text of a post', 'data.x: string', 'https://x.com: string'] });
    expect(text).toContain('Version: unknown');
    expect(text).toContain('*: 200');
    expect(text).not.toMatch(/someone|1884|a text of/);
  });

  it('one that is not ours is not kept', () => {
    const good = syncReport(facts);
    for (const bad of [undefined, 5, 'hello', `${good}\nhttps://x.com/a`, `${good}\n@someone`, `${good}\n1884042626049677855`, good + 'a'.repeat(40_000)]) expect(readReport(bad)).toBeUndefined();
  });

  it('the shape is checked again where it comes in from the page', () => {
    const read = (shape: unknown) => (readMainEnvelope({ source: MAIN_SOURCE, msg: { kind: 'failed', source: 'bookmark', op: 'Bookmarks', status: 200, changed: true, shape } })!.msg as { shape?: string[] }).shape ?? [];
    expect(read(['data.a: string', 'My post: hello', 5])).toEqual(['data.a: string']);
    expect(read('x')).toEqual([]);
  });

  it('names the browser and no more', () => {
    const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.7444.61 Safari/537.36';
    expect([browserName(ua), browserName(`${ua} Edg/142.0.1`), browserName('Mozilla/5.0 (X11; rv:140.0) Gecko/20100101 Firefox/140.0'), browserName('')]).toEqual(['Chrome 142', 'Edge 142', 'Firefox 140', 'unknown']);
  });
});
