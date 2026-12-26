import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, ensureCategories } from '@/lib/db';
import { importJson } from '@/lib/export';
import { deleteBookmarks, flagChange, restoreBookmarks } from '@/lib/actions';
import { review, undoReview } from '@/lib/recall';
import { invalidateCategories } from '@/lib/ingest';

const T0 = Date.UTC(2026, 5, 1, 10);
const post = (id: string, p: any = {}): any => ({ id, url: `https://x.com/priya/status/${id}`, text: `Post ${id}`, lang: 'en', createdAt: T0 - 1e9, author: { id: 'u1', handle: 'priya', name: 'P', avatar: '', verified: false }, metrics: { likes: 1, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 }, media: [], links: [], hashtags: [], mentions: [], isReply: false, isNote: false, sources: ['bookmark'], savedAt: T0, capturedAt: T0, updatedAt: T0, category: 'ai', categorySource: 'rule', tags: [], collections: [], starred: 0, archived: 0, read: 0, note: '', facets: [], ...p });
const file = (p: any = {}) => ({ app: 'twtdash', version: 1, exportedAt: 'x', bookmarks: [post('1')], collections: [], categories: [], ...p });
const restore = (d: any) => importJson(new File([JSON.stringify(d)], 'b.json'));
beforeEach(async () => { await Promise.all(db.tables.map((t) => t.clear())); await ensureCategories(); invalidateCategories(); });

describe('posts filed as read by the first import', () => {
  it('imported: one real opening on either side settles it', async () => {
    const cases: any[] = [[{ read: 1, imported: 1 }, { read: 1 }, undefined], [{ read: 1 }, { read: 1, imported: 1 }, undefined], [{ read: 1, imported: 1 }, { read: 0 }, 1], [{ read: 0 }, { read: 1, imported: 1 }, 1]];
    for (const [mine, theirs, want] of cases) { await db.bookmarks.clear(); await db.bookmarks.add(post('1', { ...mine, capturedAt: 5 })); await restore(file({ bookmarks: [post('1', theirs)] })); const b = (await db.bookmarks.get('1'))!; expect([b.read, b.imported], JSON.stringify([mine, theirs])).toEqual([1, want]); }
    await restore(file({ bookmarks: [post('3', { read: 1, imported: 'yes' })] })); expect('imported' in (await db.bookmarks.get('3'))!).toBe(false);
  });

  const now = async (id = '1') => { const b = (await db.bookmarks.get(id))!; return [b.read, b.imported]; };

  it('"Mark unread" and Undo leave an old import what it was; "Mark read" is a choice made here', () => {
    const b = post('1', { read: 1, imported: 1 });
    flagChange('read', false)(b);
    flagChange('read', true, true)(b);
    expect([b.read, b.imported]).toEqual([1, 1]);
    flagChange('read', false)(b);
    flagChange('read', true)(b);
    expect([b.read, b.imported]).toEqual([1, undefined]);
  });

  it('Undo of a Recall answer: not opened after all', async () => {
    await db.bookmarks.add(post('1', { read: 1, imported: 1 }));
    const r = await review('1', 'good');
    expect(await now()).toEqual([1, undefined]);
    await undoReview(r);
    expect(await now()).toEqual([1, 1]);
  });

  it('deleted, synced again, then Undo: the two copies agree on whether it was opened', async () => {
    for (const [old, fresh, want] of [[{ read: 1, imported: 1 }, { read: 0 }, 1], [{ read: 1 }, { read: 1, imported: 1 }, undefined]] as any[]) {
      await db.bookmarks.clear();
      await db.bookmarks.add(post('1', old));
      const gone = await deleteBookmarks(['1']);
      await db.bookmarks.add(post('1', fresh));
      await restoreBookmarks(gone);
      expect(await now()).toEqual([1, want]);
    }
  });
});
