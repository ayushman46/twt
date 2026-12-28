/** Undo of library actions: everything a person changes comes back exactly, newest first, and Undo never claims more than it did. */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUi } from '@/store/ui';
import { db, ensureCategories } from '../db';
import type { Bookmark, CategorySource, Collection } from '../types';
import { bookmarkStore } from '../library-store';
import { storeNote } from '../store-note';
import { clearUndo, undoSize } from '../undo';

type Shown = { label: string; description?: string; undo?: () => void };
const toasts: Shown[] = [];
vi.mock('sonner', () => {
  const show = (label: string, o?: { description?: string; action?: { onClick: () => void } }) => toasts.push({ label, description: o?.description, undo: o?.action?.onClick });
  return { toast: Object.assign(show, { success: show, error: show, loading: show, dismiss: () => undefined }) };
});

const ops = await import('../library-ops');
const last = () => toasts[toasts.length - 1]!;

vi.stubGlobal('location', { hash: '#/home' });
vi.stubGlobal('document', { activeElement: {}, body: {}, querySelector: () => null });
vi.stubGlobal('requestAnimationFrame', () => 0);
vi.stubGlobal('CSS', { escape: (s: string) => s });

const post = (id: string, over: Partial<Bookmark> = {}): Bookmark =>
  ({ id, url: '', text: id, author: { handle: 'a', name: 'A', avatar: '' }, sources: ['bookmark'], savedAt: 1, createdAt: 1, updatedAt: 1, category: 'dev', categorySource: 'rule', tags: [], collections: [], starred: 0, archived: 0, read: 0, note: '', facets: [], ...over }) as unknown as Bookmark;
const all = async () => (await db.bookmarks.toArray()).sort((a, b) => a.id.localeCompare(b.id));
/** The library without the write times. */
const state = async () => ({ posts: (await all()).map((b) => ({ ...b, updatedAt: 0, editedAt: undefined })), collections: await db.collections.toArray(), categories: await db.categories.toArray() });
const col = (over: Partial<Collection> = {}): Collection => ({ id: 'c1', name: 'Wedding', emoji: '', icon: 'rocket', color: '#000', description: 'venues', createdAt: 5, order: 3, ...over });

beforeEach(async () => {
  await Promise.all([db.bookmarks.clear(), db.collections.clear(), db.categories.clear(), db.dismissed.clear()]);
  await ensureCategories();
  clearUndo();
  toasts.length = 0;
  location.hash = '#/home';
  useUi.setState({ removing: null, selection: new Set() });
});

describe('sample posts', () => {
  it('removing them can be undone, with the notes and tags written on them', async () => {
    await db.bookmarks.bulkAdd([post('demo-001', { note: 'my own words', tags: ['mine'], collections: ['c1'] }), post('demo-002'), post('7')]);
    await db.collections.add(col());
    const before = await state();
    expect(await ops.removeSamples('Sample data removed')).toBe(true);
    expect((await all()).map((b) => b.id)).toEqual(['7']);
    expect(last().undo).toBeTypeOf('function');
    await ops.undoLast();
    expect(await state()).toEqual(before);
  });
});

describe('category', () => {
  const seed = () =>
    db.bookmarks.bulkAdd([
      post('1', { category: 'dev', categorySource: 'rule' }),
      post('2', { category: 'design', categorySource: 'user' }),
      post('3', { category: 'ai', categorySource: 'ai' }),
    ]);

  it('a bulk change comes back with how each post was sorted, and an older star is left alone', async () => {
    await seed();
    await ops.starPosts([(await all())[0]!]);
    const before = await state();
    await ops.categorizePosts(await all(), 'ai', 'AI & ML');
    expect((await all()).map((b) => `${b.category}/${b.categorySource}`)).toEqual(['ai/user', 'ai/user', 'ai/user']);
    expect(last().label).toBe('Moved 3 posts to AI & ML');
    expect(last().undo).toBeTypeOf('function');
    await ops.undoLast();
    expect(await state()).toEqual(before);
    expect(last().label).toBe('Undone: Moved 3 posts to AI & ML');
  });

  it('undoing an older move after a newer one changes nothing, says so, and still works in order', async () => {
    await seed();
    const before = await state();
    await ops.categorizePosts(await all(), 'ai', 'AI');
    const first = last();
    await ops.categorizePosts(await all(), 'humor', 'Humor');
    first.undo!();
    await vi.waitFor(() => expect(last().label).toMatch(/^Not undone/));
    expect((await all()).every((b) => b.category === 'humor')).toBe(true);
    await ops.undoLast();
    await ops.undoLast();
    expect(await state()).toEqual(before);
  });

  it('a category deleted in the meantime is not brought back to life on a post', async () => {
    await db.categories.add({ id: 'cat_x', name: 'Climbing', emoji: '', color: '', description: '', keywords: '', builtin: false, enabled: true, order: 9 });
    await db.bookmarks.add(post('1', { category: 'cat_x', categorySource: 'user' }));
    await ops.categorizePosts(await all(), 'ai', 'AI');
    await db.categories.delete('cat_x');
    await ops.undoLast();
    expect((await all())[0]).toMatchObject({ category: 'other', categorySource: 'rule' });
  });

  it('deleting a category can be undone, with its posts', async () => {
    await db.categories.add({ id: 'cat_x', name: 'Climbing', emoji: '', color: '', description: '', keywords: 'crag', builtin: false, enabled: true, order: 9 });
    await db.bookmarks.bulkAdd([post('1', { category: 'cat_x', categorySource: 'user' }), post('2', { category: 'cat_x' })]);
    const before = await state();
    await ops.removeCategory('cat_x', 'Climbing');
    expect((await all()).map((b) => b.category)).toEqual(['other', 'other']);
    expect(last().undo).toBeTypeOf('function');
    await ops.undoLast();
    expect(await state()).toEqual(before);
  });

  it('keywords typed over come back, and "Sort again" is undone as one step', async () => {
    await ops.editCategory('dev', { keywords: 'rust' }, 'Saved');
    await ops.editCategory('dev', { keywords: '' }, 'Saved');
    await ops.undoLast();
    expect((await db.categories.get('dev'))!.keywords).toBe('rust');

    await seed();
    const before = await state();
    await ops.sortAgain(await all(), async () => {
      await db.bookmarks.update('1', { category: 'news', categorySource: 'rule' as CategorySource, updatedAt: Date.now() });
      return 1;
    });
    await ops.undoLast();
    expect(await state()).toEqual(before);
  });
});

describe('"Sort again"', () => {
  it('counts the posts that moved, not every post the worker wrote', async () => {
    await db.bookmarks.bulkAdd([post('1'), post('2', { category: 'ai', categorySource: 'author' })]);
    const run = (category: string) => async () => {
      await db.bookmarks.update('1', { category, updatedAt: Date.now() });
      await db.bookmarks.update('2', { updatedAt: Date.now() });
      return 2;
    };
    expect(await ops.sortAgain(await all(), run('dev'))).toBe(0);
    expect(toasts).toEqual([]);
    expect(undoSize()).toBe(0);
    expect(await ops.sortAgain(await all(), run('news'))).toBe(1);
    expect(last().undo).toBeTypeOf('function');
  });
});

describe('Settings > Categories: every change is a step of its own', () => {
  const cats = async () => (await db.categories.orderBy('order').toArray()).map((c) => c.id);
  const starredFirst = async () => {
    await db.bookmarks.add(post('1'));
    await ops.starPosts(await all(), true);
  };

  it('the switch: Ctrl+Z turns the category back on, and the star before it stays', async () => {
    await starredFirst();
    const before = await state();
    await ops.editCategory('dev', { enabled: false }, 'Turned off Dev');
    expect((await db.categories.get('dev'))!.enabled).toBe(false);
    expect(toasts, 'the switch shows its own state').toEqual([]);
    await ops.undoLast();
    expect(await state()).toEqual(before);
    expect(last().label).toBe('Undone: Turned off Dev');
  });

  it('adding: Ctrl+Z takes the new category away, and the star before it stays', async () => {
    await starredFirst();
    const before = await cats();
    const cat = await ops.newCategory({ name: 'Oops', emoji: '', color: '#000', keywords: 'oops' });
    expect(last().label).toBe('Added Oops. Sort again to apply it.');
    expect((await cats()).slice(-2)).toEqual([cat.id, 'other']);
    await ops.undoLast();
    expect(await cats()).toEqual(before);
    expect((await all())[0]!.starred).toBe(1);
  });

  it('adding after several were deleted: last of the categories, before Other', async () => {
    const made: string[] = [];
    for (const name of ['A', 'B', 'C', 'D']) made.push((await ops.newCategory({ name, emoji: '', color: '#000', keywords: '' })).id);
    for (const id of made.slice(0, 3)) await ops.removeCategory(id, id);
    const added = await ops.newCategory({ name: 'E', emoji: '', color: '#000', keywords: '' });
    expect((await cats()).slice(-3)).toEqual([made[3], added.id, 'other']);
    const orders = (await db.categories.toArray()).map((c) => c.order);
    expect(new Set(orders).size).toBe(orders.length);
  });

  it('adding: its toast does not take away a category that has posts or was edited since', async () => {
    await db.bookmarks.add(post('1'));
    const cat = await ops.newCategory({ name: 'Climbing', emoji: '', color: '#000', keywords: '' });
    const added = last();
    await ops.categorizePosts(await all(), cat.id, 'Climbing');
    added.undo!();
    await vi.waitFor(() => expect(last().label).toMatch(/^Not undone/));
    expect((await all())[0]!.category).toBe(cat.id);
    await ops.undoLast();
    await ops.editCategory(cat.id, { keywords: 'crag' }, 'Saved');
    await ops.undoLast();
    await ops.undoLast();
    expect(await cats()).not.toContain(cat.id);
  });

  it('the arrows: one step per move, back to the exact order; the ends do nothing', async () => {
    const before = await state();
    const [first, second, third] = await cats();
    await ops.moveCategory(first!, -1);
    expect(undoSize()).toBe(0);
    await ops.moveCategory(third!, -1);
    await ops.moveCategory(third!, -1);
    expect((await cats()).slice(0, 3)).toEqual([third, first, second]);
    expect((await cats()).at(-1)).toBe('other');
    expect(undoSize()).toBe(2);
    await ops.undoLast();
    expect((await cats()).slice(0, 3)).toEqual([first, third, second]);
    await ops.undoLast();
    expect(await state()).toEqual(before);
  });

  it('a move, then an add: Ctrl+Z twice walks back through both', async () => {
    const before = await cats();
    await ops.moveCategory(before[1]!, -1);
    await ops.newCategory({ name: 'Oops', emoji: '', color: '#000', keywords: '' });
    await ops.undoLast();
    await ops.undoLast();
    expect(await cats()).toEqual(before);
  });

  it('an order changed again elsewhere is left alone', async () => {
    const [first, second] = await cats();
    await ops.moveCategory(second!, -1);
    await db.categories.update(first!, { order: 7.5 });
    const now = await cats();
    await ops.undoLast();
    expect(await cats()).toEqual(now);
    expect(last().label).toMatch(/^Not undone/);
  });
});

describe('collections', () => {
  it('a deleted collection comes back whole: same row, same posts, X folder included', async () => {
    await db.collections.add(col({ xFolderId: '77' }));
    await db.bookmarks.bulkAdd([post('1', { collections: ['c1'] }), post('2', { collections: ['c1', 'other'] }), post('3')]);
    const before = await state();
    location.hash = '#/library/collection/c1';
    await ops.removeCollection('c1');
    expect(await db.collections.count()).toBe(0);
    expect((await all()).flatMap((b) => b.collections)).toEqual(['other']);
    expect(location.hash).toBe('#/library/all');
    expect(await db.dismissed.count()).toBe(1);
    expect(last()).toMatchObject({ label: 'Deleted Wedding', description: 'Posts in it were kept.' });
    last().undo!();
    await vi.waitFor(async () => expect(await db.collections.count()).toBe(1));
    const after = await state();
    after.posts[1]!.collections.sort();
    expect(after).toEqual(before);
    expect(await db.dismissed.count()).toBe(0);
  });

  it('adding, then deleting the collection: Ctrl+Z twice walks back through both', async () => {
    await db.bookmarks.bulkAdd([post('1'), post('2')]);
    await db.collections.add(col());
    const before = await state();
    await ops.addPostsToCollection(await all(), col());
    const added = last();
    await ops.removeCollection('c1');
    added.undo!();
    await vi.waitFor(() => expect(last().label).toMatch(/^Not undone/));
    await ops.undoLast();
    expect((await all()).map((b) => b.collections)).toEqual([['c1'], ['c1']]);
    await ops.undoLast();
    expect(await state()).toEqual(before);
  });

  it('posts are not put into a collection or category that another tab has just deleted', async () => {
    await db.bookmarks.bulkAdd([post('1'), post('2')]);
    const before = await state();
    // Still on this page's screen; the other tab has deleted both.
    await expect(ops.addPostsToCollection(await all(), col())).rejects.toThrow();
    expect(last()).toMatchObject({ label: '“Wedding” no longer exists: it was deleted in another tab. Nothing was changed.', undo: undefined });
    await expect(ops.categorizePosts(await all(), 'custom-gone', 'Climbing')).rejects.toThrow();
    expect(last().label).toContain('Climbing');
    expect(await state()).toEqual(before);
    expect(undoSize()).toBe(0);
  });

  it('making and editing one are steps of their own', async () => {
    await db.bookmarks.add(post('1'));
    const before = await state();
    const made = await ops.newCollection({ name: 'Trip', icon: 'folder', emoji: '', color: '#000' }, await all());
    await ops.editCollection(made.id, { name: 'Trek' });
    expect(last().undo).toBeTypeOf('function');
    await ops.undoLast();
    expect((await db.collections.get(made.id))!.name).toBe('Trip');
    await ops.undoLast();
    expect(await state()).toEqual(before);
  });

  it('making one with posts that fails leaves nothing behind: trying again makes one', async () => {
    await db.bookmarks.add(post('1'));
    const input = { name: 'Trip', icon: 'folder', emoji: '', color: '#000' };
    const fail = () => {
      throw new Error('quota');
    };
    db.bookmarks.hook('updating', fail);
    await expect(ops.newCollection(input, await all())).rejects.toThrow();
    db.bookmarks.hook('updating').unsubscribe(fail);
    expect(await db.collections.count()).toBe(0);
    expect(undoSize()).toBe(0);
    const made = await ops.newCollection(input, await all());
    expect((await db.collections.toArray()).map((c) => c.id)).toEqual([made.id]);
    expect((await all())[0]!.collections).toEqual([made.id]);
  });

  it('says so when every post is in it already, instead of offering an Undo for nothing', async () => {
    await db.bookmarks.add(post('1', { collections: ['c1'] }));
    await db.collections.add(col());
    await ops.addPostsToCollection(await all(), col());
    expect(last()).toEqual({ label: 'Already in Wedding', description: undefined, undo: undefined });
    expect(undoSize()).toBe(0);
  });
});

describe('tags', () => {
  it('merging a tag into an existing one can be undone: both tags, their order and the AI mark', async () => {
    await db.bookmarks.bulkAdd([
      post('1', { tags: ['a', 'clients', 'z'], aiTags: ['clients'] }),
      post('2', { tags: ['friends', 'clients'] }),
      post('3', { tags: ['friends'] }),
    ]);
    const before = await state();
    await ops.renameTagEverywhere('clients', 'friends');
    expect(last().label).toBe('Merged #clients into #friends');
    expect((await all()).map((b) => b.tags)).toEqual([['a', 'friends', 'z'], ['friends'], ['friends']]);
    // A tag added since stays.
    await db.bookmarks.update('3', { tags: ['friends', 'new'] });
    await ops.undoLast();
    before.posts[2]!.tags.push('new');
    expect(await state()).toEqual(before);
  });

  it('the tag page follows a rename there and back', async () => {
    await db.bookmarks.add(post('1', { tags: ['old'] }));
    location.hash = '#/library/tag/old';
    await ops.renameTagEverywhere('old', 'new');
    expect(last().label).toBe('Renamed #old to #new');
    expect(location.hash).toBe('#/library/tag/new');
    await ops.undoLast();
    expect(location.hash).toBe('#/library/tag/old');
  });

  it('removing and deleting a tag come back in place, still the AI’s', async () => {
    await db.bookmarks.add(post('1', { tags: ['x', 'y'], aiTags: ['x'] }));
    const before = await state();
    await ops.untagPosts(await all(), 'x');
    await ops.undoLast();
    expect(await state()).toEqual(before);
    await ops.deleteTagEverywhere('x');
    await ops.undoLast();
    expect(await state()).toEqual(before);
  });

  it('deleting a tag leaves its page, and no other page opened meanwhile', async () => {
    await db.bookmarks.bulkAdd([post('1', { tags: ['x'] }), post('2', { tags: ['y'] })]);
    location.hash = '#/library/tag/x';
    await ops.deleteTagEverywhere('x');
    expect(location.hash).toBe('#/library/all');
    location.hash = '#/library/tag/y';
    const deleting = ops.deleteTagEverywhere('y');
    location.hash = '#/home';
    await deleting;
    expect(location.hash).toBe('#/home');
    // Its last post was untagged before: there is nothing to delete, and the page still closes.
    location.hash = '#/library/tag/x';
    await ops.deleteTagEverywhere('x');
    expect(location.hash).toBe('#/library/all');
  });

  it('undoing a tag takes it only from posts that did not have it', async () => {
    await db.bookmarks.bulkAdd([post('1', { tags: ['x'] }), post('2')]);
    const before = await state();
    await ops.tagPosts(await all(), ['x']);
    await ops.undoLast();
    expect(await state()).toEqual(before);
  });
});

describe('order and honesty', () => {
  it('Ctrl+Z pressed while a bulk change is still being written reverses that change', async () => {
    await db.bookmarks.bulkAdd(Array.from({ length: 40 }, (_, i) => post(String(i))));
    const list = await all();
    await ops.starPosts([list[0]!]);
    void ops.categorizePosts(list, 'ai', 'AI');
    await ops.undoLast();
    expect((await all()).every((b) => b.category === 'dev')).toBe(true);
    expect((await db.bookmarks.get('0'))!.starred).toBe(1);
  });

  it('a mixed selection goes back exactly, and only real changes are counted', async () => {
    await db.bookmarks.bulkAdd([post('1', { starred: 1 }), post('2'), post('3')]);
    const before = await state();
    await ops.starPosts(await all());
    expect(last().label).toBe('Starred 2 posts');
    await ops.undoLast();
    expect(await state()).toEqual(before);
  });

  it('archiving says where the post went; archiving what is archived does not claim anything', async () => {
    await db.bookmarks.add(post('1'));
    await ops.archivePosts(await all(), true);
    expect(last()).toMatchObject({ label: 'Archived', description: 'Now under Archive.' });
    toasts.length = 0;
    await ops.archivePosts(await all(), true);
    expect(toasts).toEqual([]);
    await ops.archivePosts(await all());
    expect((await all())[0]!.archived).toBe(0);
    expect(last().description).toBeUndefined();
  });

  it('an older toast whose post was removed since keeps its place for later', async () => {
    await db.bookmarks.add(post('1'));
    const before = await state();
    await ops.archivePosts(await all(), true);
    const archived = last();
    await ops.removePosts(['1']);
    archived.undo!();
    await vi.waitFor(() => expect(last().label).toBe('Not undone, it has changed since: Archived'));
    await ops.undoLast();
    await ops.undoLast();
    expect(await state()).toEqual(before);
  });

  it('a note is one thing to undo however often it saved itself, and never over newer words', async () => {
    await db.bookmarks.add(post('1', { note: 'first' }));
    await ops.saveNote('1', 'sec');
    await ops.saveNote('1', 'second');
    expect(undoSize()).toBe(1);
    await ops.undoLast();
    expect((await all())[0]!.note).toBe('first');
    await ops.saveNote('1', 'third');
    await db.bookmarks.update('1', { note: 'from another tab' });
    await ops.undoLast();
    expect((await all())[0]!.note).toBe('from another tab');
    expect(last().label).toMatch(/^Not undone/);
  });

  it('a note typed and erased again leaves no step: Ctrl+Z takes back the action before it', async () => {
    await db.bookmarks.add(post('1'));
    await ops.archivePosts(await all());
    await ops.saveNote('1', 'a');
    await ops.saveNote('1', '');
    expect(undoSize()).toBe(1);
    await ops.undoLast();
    expect((await all())[0]!.archived).toBe(0);
    // The next words are a step of their own.
    await ops.saveNote('1', 'b');
    await ops.undoLast();
    expect((await all())[0]!.note).toBe('');
  });

  it('Ctrl+Z on a note never takes away what another tab wrote between two saves', async () => {
    await db.bookmarks.add(post('1'));
    await ops.saveNote('1', 'Tab A.');
    await storeNote('1', 'Tab A. Tab B.', ['Tab A.']);
    await ops.saveNote('1', 'Tab A. Tab B. x');
    await ops.undoLast();
    expect((await all())[0]!.note).toBe('Tab A. Tab B.');
    await ops.undoLast();
    expect((await all())[0]!.note).toBe('Tab A. Tab B.');
    expect(last().label).toMatch(/^Not undone/);
  });
});

describe('"Removed from collection"', () => {
  it('is not undone into a collection deleted since, but is once that is back', async () => {
    await db.collections.add(col());
    await db.bookmarks.add(post('1', { collections: ['c1'] }));
    const before = await state();
    await ops.removePostsFromCollection(await all(), col());
    expect(last().label).toBe('Removed from Wedding');
    const first = last();
    await ops.removeCollection('c1');
    first.undo!();
    await vi.waitFor(() => expect(last().label).toMatch(/^Not undone/));
    expect((await all())[0]!.collections).toEqual([]);
    await ops.undoLast();
    await ops.undoLast();
    expect((await state()).collections).toEqual(before.collections);
    expect((await all())[0]!.collections).toEqual(['c1']);
  });
});

describe('removing many posts', () => {
  const ids = (n: number) => Array.from({ length: n }, (_, i) => String(i));
  it('asks first above 25 and keeps the selection until then; fewer go at once, with Undo', async () => {
    await db.bookmarks.bulkAdd(ids(40).map((id) => post(id)));
    useUi.getState().setSelection(ids(40));
    ops.removeSelected(ids(40));
    expect(useUi.getState().removing).toHaveLength(40);
    expect(useUi.getState().selection.size).toBe(40);
    expect(await db.bookmarks.count()).toBe(40);

    useUi.setState({ removing: null });
    ops.removeSelected(ids(25));
    expect(useUi.getState()).toMatchObject({ removing: null, selection: new Set() });
    await vi.waitFor(async () => expect(await db.bookmarks.count()).toBe(15));
    await ops.undoLast();
    expect(await db.bookmarks.count()).toBe(40);
  });
});

describe('removing posts that are not on screen', () => {
  it('asks first however few they are, and says how many are not shown', async () => {
    await db.bookmarks.bulkAdd(['1', '2'].map((id) => post(id)));
    useUi.getState().setSelection(['1', '2']);
    ops.removeSelected(['1', '2'], 1);
    expect(useUi.getState()).toMatchObject({ removing: ['1', '2'], removingUnseen: 1 });
    expect(await db.bookmarks.count()).toBe(2);
    useUi.getState().setRemoving(null);
    expect(useUi.getState().removingUnseen).toBe(0);
  });
});

describe('what removing says about X', () => {
  it.each([
    ['a post that a sync read', { sources: ['bookmark'] }, 'Nothing was changed on X.'],
    ['a post from a file, never seen on X', { sources: [], partial: true }, undefined],
    ['a post that is not bookmarked there any more', { sources: [], removedFromX: 5 }, undefined],
    ['a sample post', { id: 'demo-1' }, undefined],
  ] as const)('%s', async (_, over, line) => {
    const b = post('1', over as unknown as Partial<Bookmark>);
    await db.bookmarks.add(b);
    await ops.removePosts([b.id]);
    expect(last()).toMatchObject({ label: 'Removed post from twtdash', description: line });
  });
});

describe('archiving the selected posts', () => {
  it('goes at once when all of them are in the list, and asks first when some are not', async () => {
    await db.bookmarks.bulkAdd(['1', '2'].map((id) => post(id)));
    useUi.getState().setSelection(['1', '2']);
    ops.archiveSelected(await all(), 1);
    expect(useUi.getState()).toMatchObject({ removing: ['1', '2'], removingUnseen: 1, removingTo: 'archive', selection: new Set(['1', '2']) });
    expect((await all()).map((b) => b.archived)).toEqual([0, 0]);
    useUi.getState().setRemoving(null);
    ops.archiveSelected(await all());
    expect(useUi.getState()).toMatchObject({ removing: null, removingTo: 'nowhere', selection: new Set() });
    await vi.waitFor(async () => expect((await all()).map((b) => b.archived)).toEqual([1, 1]));
    // One step takes all of it back.
    await ops.undoLast();
    expect((await all()).map((b) => b.archived)).toEqual([0, 0]);
  });
});

describe('what a bulk change says', () => {
  it('names the tag, and counts the posts', async () => {
    await db.collections.add(col());
    await db.bookmarks.bulkAdd([post('1', { collections: ['c1'] }), post('2', { collections: ['c1'] })]);
    await ops.tagPosts(await all(), ['x', 'y']);
    expect(last().label).toBe('Added #x, #y to 2 posts');
    await ops.untagPosts(await all(), 'x');
    expect(last().label).toBe('Removed #x from 2 posts');
    await ops.untagPosts([(await all())[0]!], 'y');
    expect(last().label).toBe('Removed #y');
    await ops.removePostsFromCollection(await all(), col());
    expect(last().label).toBe('2 posts removed from Wedding');
  });

  it('removing that fails is said, and the posts are selected again', async () => {
    await db.bookmarks.bulkAdd([post('1'), post('2')]);
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const spy = vi.spyOn(db, 'transaction').mockImplementation((() => Promise.reject(new Error('quota'))) as never);
    useUi.getState().setSelection(['1', '2']);
    ops.removeSelected(['1', '2']);
    await vi.waitFor(() => expect(last()?.label).toMatch(/^Couldn’t save that change/));
    await vi.waitFor(() => expect([...useUi.getState().selection]).toEqual(['1', '2']));
    expect(await ops.removePosts(['1'])).toBe(false);
    spy.mockRestore();
    log.mockRestore();
    expect(await db.bookmarks.count()).toBe(2);
    expect(undoSize()).toBe(0);
  });
});

describe('a change shows before it is stored', () => {
  const live = async () => {
    const off = bookmarkStore.subscribe(() => undefined);
    await db.bookmarks.bulkPut(['1', '2', '3'].map((id) => post(id, { links: [], media: [], updatedAt: Date.now() } as never)));
    await vi.waitFor(() => expect(bookmarkStore.get().list).toHaveLength(3));
    return { posts: bookmarkStore.get().list, off };
  };
  const starred = () => bookmarkStore.get().list.filter((b) => b.starred).length;
  const noDatabase = () => vi.spyOn(db, 'transaction').mockImplementation((() => Promise.reject(new Error('quota'))) as never);

  it('at once, and Undo in the same tick leaves everything as it was', async () => {
    const { posts, off } = await live();
    const done = ops.starPosts(posts, true);
    expect(starred()).toBe(3);
    await Promise.all([done, ops.undoLast()]);
    expect(starred()).toBe(0);
    expect((await all()).some((b) => b.starred)).toBe(false);
    off();
  });

  it('nothing stored: says so, the screen goes back and there is nothing to undo', async () => {
    const { posts, off } = await live();
    const n = undoSize();
    const spy = noDatabase();
    // It still rejects, as before: the tag field keeps the word that was typed.
    await expect(ops.tagPosts(posts, ['x'])).rejects.toThrow('quota');
    spy.mockRestore();
    expect(undoSize()).toBe(n);
    expect(bookmarkStore.get().list.some((b) => b.tags.length)).toBe(false);
    off();
  });

  it('an Undo that fails can be asked for again', async () => {
    const { posts, off } = await live();
    await ops.starPosts(posts, true);
    const spy = noDatabase();
    await ops.undoLast();
    spy.mockRestore();
    expect(starred()).toBe(3);
    await ops.undoLast();
    expect(starred()).toBe(0);
    off();
  });
});
