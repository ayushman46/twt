/** Opening the dashboard from the popup, X or the shortcut: one tab goes there, the others stay where they are. */
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { PopupApp } from '@/entrypoints/popup/App';
import { Button } from '@/components/ui/primitives';
import type { SyncView } from '../sync-status';
import { mount } from './hooks-runner';
import { startBackground } from './sync-sim';

/** What the popup knows about syncing. */
const sync = vi.hoisted(() => ({ view: {} as unknown, needsConsent: false }));
vi.mock('@/hooks/sync', () => ({ useSyncView: () => sync.view, useSyncSnapshot: () => ({ last: { bookmark: null, like: null } }), useNeedsConsent: () => sync.needsConsent }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const URL_ = 'chrome-extension://x/dashboard.html';

async function open(hash: string | undefined, o: { tabs?: number[]; deaf?: boolean; closed?: boolean } = {}) {
  const bg = await startBackground();
  const asked: unknown[] = [];
  const told: unknown[] = [];
  const updated: unknown[] = [];
  const created: unknown[] = [];
  const runtime = fakeBrowser.runtime as unknown as Record<string, unknown>;
  const tabs = fakeBrowser.tabs as unknown as Record<string, unknown>;
  const windows = fakeBrowser.windows as unknown as Record<string, unknown>;
  // Reaches every dashboard; the first answer counts.
  runtime.sendMessage = async (m: unknown) => {
    asked.push(m);
    if (!o.tabs?.length) throw new Error('nobody there');
    return { tabId: o.tabs[0], windowId: 1 };
  };
  tabs.sendMessage = async (id: number, m: unknown) => {
    if (o.deaf) throw new Error('nobody there');
    told.push([id, m]);
    return { tabId: id };
  };
  tabs.update = async (id: number, p: unknown) => {
    updated.push([id, p]);
    if (o.closed) throw new Error('no such tab');
    return { id, windowId: 1 };
  };
  tabs.create = async (p: unknown) => void created.push(p);
  windows.update = async () => ({});
  await bg.call({ type: 'open/dashboard', hash });
  return { asked, told, updated, created };
}

it('sends only the tab that comes to the front to the address', async () => {
  const r = await open('#/library/unread', { tabs: [4, 5] });
  // What every dashboard hears must not hold the address: each of them would go there.
  expect(r.asked).toEqual([{ type: 'dashboard/focus' }]);
  expect(r.told).toEqual([[4, { type: 'dashboard/focus', hash: '#/library/unread' }]]);
  expect(r.updated).toEqual([[4, { active: true }]]);
  expect(r.created).toEqual([]);
});

it('leaves the dashboard on its screen when no address is given', async () => {
  const r = await open(undefined, { tabs: [4] });
  expect(r.told).toEqual([]);
  expect(r.updated).toEqual([[4, { active: true }]]);
});

it('changes the address of the tab when its page does not answer', async () => {
  const r = await open('#/recall', { tabs: [4], deaf: true });
  expect(r.updated).toEqual([[4, { url: `${URL_}#/recall` }], [4, { active: true }]]);
  expect(r.created).toEqual([]);
});

it('opens a new tab when there is none, or it was closed meanwhile', async () => {
  expect((await open('#/recall')).created).toEqual([{ url: `${URL_}#/recall` }]);
  expect((await open('#/recall', { tabs: [4], closed: true })).created).toEqual([{ url: `${URL_}#/recall` }]);
});

describe('"Log in to X" in the popup', () => {
  /** Presses it, and tells what was done, in order. */
  async function press(needsConsent = false) {
    const done: string[] = [];
    sync.needsConsent = needsConsent;
    sync.view = { kind: 'failed', source: 'bookmark', mode: 'full', reason: 'loggedOut', login: 'waiting', first: true, loaded: true, firstImport: true } satisfies SyncView & { loaded: boolean; firstImport: boolean };
    vi.stubGlobal('window', { close: () => done.push('close') });
    Object.assign(fakeBrowser, { permissions: { request: async () => (done.push('ask'), false) } });
    Object.assign(fakeBrowser.runtime, { sendMessage: async (m: { type: string }) => (done.push(m.type), { ok: false, noAccess: true }) });
    mount(PopupApp, {}).all(Button)[0]!.onClick();
    const first = [...done];
    await new Promise((r) => setTimeout(r, 30));
    return { first, done };
  }

  it('asks for x.com first thing in the click, as Firefox forgets it after any wait, and once', async () => {
    const r = await press();
    expect(r.first).toEqual(['ask']);
    expect(r.done).toEqual(['ask', 'sync/focus', 'sync/start']);
  });

  it('asks for nothing before the user has agreed', async () => {
    expect((await press(true)).done).not.toContain('ask');
  });
});
