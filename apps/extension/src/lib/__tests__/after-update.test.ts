import { beforeEach, describe, expect, it } from 'vitest';
import { version } from '../../../package.json';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { checkLibraryAfterUpdate, clearUpdated, libraryMark, libraryMarkItem, rememberUpdate, updatedItem, whatsNew } from '../after-update';
import { EMPTY_UPDATE_STATE, markUpdateNoticed, markUpdateShown, unseenUpdate, updateStateItem } from '../update-check';
import type { Bookmark } from '../types';

const post = (id: string, more: Partial<Bookmark> = {}) => ({ id, note: '', tags: [], collections: [], category: 'other', starred: 0, archived: 0, read: 0, ...more }) as unknown as Bookmark;
const LIB = [post('1'), post('2', { note: 'keep', tags: ['a'] }), post('3', { starred: 1 })];

beforeEach(() => fakeBrowser.reset());

describe('the line after an update', () => {
  it('is kept for a newer version only: not a reload, a new install or an older build', async () => {
    await rememberUpdate(undefined, '1.5.0');
    await rememberUpdate('1.5.0', '1.5.0');
    await rememberUpdate('1.6.0', '1.5.0');
    expect(await updatedItem.getValue()).toBeNull();
    await rememberUpdate('1.4.0', '1.5.0');
    expect(await updatedItem.getValue()).toEqual({ from: '1.4.0', to: '1.5.0' });
  });

  it('says the library is unchanged only when it was compared with how it was before', async () => {
    // From 1.4.0 nothing was written down: nothing is claimed.
    await rememberUpdate('1.4.0', '1.5.0');
    await checkLibraryAfterUpdate(LIB);
    expect(await updatedItem.getValue()).toMatchObject({ same: 0 });
    // The next one finds the mark that this one left.
    await rememberUpdate('1.5.0', '1.6.0');
    await checkLibraryAfterUpdate([...LIB].reverse());
    expect(await updatedItem.getValue()).toMatchObject({ to: '1.6.0', same: 3 });
  });

  it('claims nothing when a post, a note or a tag is different', async () => {
    for (const now of [LIB.slice(1), [LIB[0]!, post('2', { note: '', tags: ['a'] }), LIB[2]!], [LIB[0]!, post('2', { note: 'keep' }), LIB[2]!]]) {
      await updatedItem.removeValue();
      await libraryMarkItem.setValue(libraryMark(LIB));
      await rememberUpdate('1.5.0', '1.6.0');
      await checkLibraryAfterUpdate(now);
      expect(await updatedItem.getValue()).toMatchObject({ same: 0 });
    }
  });

  it('keeps its first answer: work done after the update does not change it', async () => {
    await libraryMarkItem.setValue(libraryMark(LIB));
    await rememberUpdate('1.5.0', '1.6.0');
    await checkLibraryAfterUpdate(LIB);
    await checkLibraryAfterUpdate(LIB.slice(1));
    expect(await updatedItem.getValue()).toMatchObject({ same: 3 });
    expect(await libraryMarkItem.getValue()).toEqual(libraryMark(LIB.slice(1)));
    await clearUpdated();
    expect(await updatedItem.getValue()).toBeNull();
  });

  it('has what is new only for the version it was written for, in its own languages', () => {
    expect(whatsNew('0.0.1', 'en')).toBeUndefined();
    // Fails when a release goes out without its news.
    expect(whatsNew(version, 'en')).toBeTruthy();
    expect(whatsNew(version, 'hi')).toMatch(/[ऀ-ॿ]/);
    expect(whatsNew(version, 'ta')).toBeUndefined();
  });

  it('says it in two short sentences', () => {
    const [en, hi] = [whatsNew(version, 'en')!, whatsNew(version, 'hi')!];
    expect(en.match(/[.!?](?= |$)/g)).toHaveLength(2);
    expect(hi.match(/।/g)).toHaveLength(2);
    expect(en.length).toBeLessThan(220);
    for (const word of [/access to x\.com/, /log in/, /import/, /list/]) expect(en).toMatch(word);
  });
});

describe('the notice of a newer version', () => {
  const state = { ...EMPTY_UPDATE_STATE, latest: { version: '1.5.0' } };
  it('is there until seen, once per version, and not with the check switched off', () => {
    expect(unseenUpdate(state, '1.4.0', true)?.version).toBe('1.5.0');
    expect(unseenUpdate(state, '1.5.0', true)).toBeNull();
    expect(unseenUpdate(state, '1.4.0', false)).toBeNull();
    expect(unseenUpdate({ ...state, noticed: '1.5.0' }, '1.4.0', true)).toBeNull();
    expect(unseenUpdate({ ...state, latest: { version: '1.6.0' }, noticed: '1.5.0' }, '1.4.0', true)?.version).toBe('1.6.0');
  });
  it('having been on Home is not the same as having been read', async () => {
    await updateStateItem.setValue(state);
    await markUpdateShown('1.5.0');
    expect(await updateStateItem.getValue()).toMatchObject({ shown: '1.5.0' });
    expect(unseenUpdate(await updateStateItem.getValue(), '1.4.0', true)?.version).toBe('1.5.0');
    await markUpdateNoticed('1.5.0');
    expect(unseenUpdate(await updateStateItem.getValue(), '1.4.0', true)).toBeNull();
  });
});
