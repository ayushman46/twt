/** The on-x.com sync card and the dashboard's result toast: never a success that wasn't earned. */
import { describe, expect, it } from 'vitest';
import { progressCard, resultCard, type CardTask, type ResultHandlers } from '@/entrypoints/x-bridge.content/views';
import { OVERLAY_EN } from '@/i18n/overlay-en';

const noop = () => undefined;
const H: ResultHandlers = { restart: noop, logIn: noop, open: noop, closeTab: noop, close: noop };
const FIRST: CardTask = { source: 'bookmark', mode: 'full', backfillComplete: false, ownTab: true };
const LATER: CardTask = { source: 'bookmark', mode: 'quick', backfillComplete: true, ownTab: false };
const text = (v: { title: string; subtitle: string }) => `${v.title} ${v.subtitle}`;
const labels = (v: { actions?: Array<{ label: string }> }) => (v.actions ?? []).map((a) => a.label);

describe('sync card on x.com', () => {
  it('running and paused', () => {
    const running = progressCard(FIRST, { paused: false, stats: { found: 40, added: 40 }, onStop: noop });
    expect(running).toMatchObject({ state: 'running', title: OVERLAY_EN['overlay.syncingBookmarks'], hint: OVERLAY_EN['overlay.hint'] });
    const paused = progressCard(FIRST, { paused: true, stats: { found: 40, added: 40 }, onStop: noop });
    expect(paused).toMatchObject({ state: 'paused', title: OVERLAY_EN['overlay.paused'], subtitle: OVERLAY_EN['overlay.pausedSub'] });
    expect(paused.hint).toBeUndefined();
    expect(labels(paused)).toEqual(['Stop']);
  });

  it('a first import that did not reach the end is never "synced" or "up to date"', () => {
    const early = resultCard(FIRST, { status: 'done', ended: false, stats: { found: 58, added: 58 } }, H);
    expect(early.state).toBe('stopped');
    expect(text(early)).not.toMatch(/up to date|all bookmarks synced/i);
    expect(early.title).toBe(OVERLAY_EN['overlay.finishedEarly']);
    expect(labels(early)[0]).toBe('Resume');
    // A quick request during an unfinished first import gets no free pass either.
    const quick = resultCard({ ...FIRST, mode: 'quick' }, { status: 'done', ended: false, stats: { found: 40, added: 0 } }, H);
    expect(text(quick)).not.toMatch(/up to date|all bookmarks synced/i);
  });

  it('says "up to date" only when the end was reached, or a quick sync met known posts after a complete import', () => {
    const full = resultCard(FIRST, { status: 'done', ended: true, stats: { found: 86, added: 86 } }, H);
    expect(full).toMatchObject({ state: 'done', title: 'All bookmarks synced', subtitle: '86 new bookmarks added and sorted.' });
    expect(labels(full)).toEqual(['See 86 new bookmarks', 'Close tab']);
    const quick = resultCard(LATER, { status: 'done', ended: false, stats: { found: 40, added: 0 } }, H);
    expect(quick).toMatchObject({ state: 'done', subtitle: 'Your library is up to date.' });
    expect(labels(quick)).toEqual(['Open dashboard']);
    expect(resultCard(LATER, { status: 'done', ended: false, stats: { found: 40, added: 1 } }, H).actions![0]!.label).toBe('See 1 new bookmark');
  });

  it('a stopped run offers Resume and never looks finished', () => {
    const v = resultCard(FIRST, { status: 'stopped', reason: 'userStopped', ended: false, stats: { found: 58, added: 58 } }, H);
    expect(v).toMatchObject({ state: 'stopped', title: 'Sync stopped', subtitle: 'Saved 58 so far. Resume any time — nothing is lost.' });
    expect(labels(v)).toEqual(['Resume', 'Open dashboard']);
  });

  it('X going quiet halfway, or a page that was not saved, is never "up to date", also in a quick sync', () => {
    const quiet = resultCard(LATER, { status: 'stopped', reason: 'loadFailed', ended: false, stats: { found: 40, added: 40 } }, H);
    expect(quiet).toMatchObject({ state: 'stopped', title: OVERLAY_EN['overlay.finishedEarly'], subtitle: OVERLAY_EN['overlay.finishedEarlySub'] });
    expect(labels(quiet)[0]).toBe('Resume');
    const lost = resultCard(LATER, { status: 'error', ended: false, stats: { found: 80, added: 80 } }, H);
    expect(lost).toMatchObject({ state: 'error', title: 'Sync needs attention', subtitle: 'Saved 80 so far. Resume any time — nothing is lost.' });
    expect(labels(lost)).toEqual(['Try again']);
  });

  it('logged out: "Log in to X" first, then "Try again"; no row of zeros', () => {
    const v = resultCard(FIRST, { status: 'error', reason: 'loggedOut', ended: false, stats: { found: 0, added: 0 } }, H);
    expect(v).toMatchObject({ state: 'error', title: 'You’re logged out of X' });
    expect(labels(v)).toEqual(['Log in to X', 'Try again']);
    expect(v.stats).toBeUndefined();
  });

  it('other failures say what happened and keep what was saved', () => {
    const limited = resultCard(FIRST, { status: 'error', reason: 'rateLimited', ended: false, stats: { found: 120, added: 120 } }, H);
    expect(limited).toMatchObject({ state: 'error', title: 'Sync needs attention', stats: { found: 120, added: 120 } });
    expect(limited.subtitle).toMatch(/limiting requests/);
    expect(labels(limited)).toEqual(['Try again']);
    expect(resultCard({ ...FIRST, source: 'like' }, { status: 'error', reason: 'loadFailed', ended: false, stats: { found: 0, added: 0 } }, H).subtitle).toMatch(/likes/);
  });

  it('no emoji anywhere in the overlay strings', () => {
    for (const [key, value] of Object.entries(OVERLAY_EN)) expect(value, key).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
