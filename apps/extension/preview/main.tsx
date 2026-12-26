import { mark } from '@/lib/perf';
mark('app:boot');
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { browser } from 'wxt/browser';
import '@/styles/globals.css';
import { isLocale, setLocale } from '@/i18n';
import { overlayStringsItem } from '@/i18n/overlay-en';
import { db, ensureCategories } from '@/lib/db';
import { consentItem, giveConsent, withdrawConsent } from '@/lib/consent';
import { loadDemoLibrary } from '@/lib/demo';
import { backfillItem, lastSyncItem, syncStateItem } from '@/lib/storage';
import { App } from '@/entrypoints/dashboard/App';
import { PopupApp } from '@/entrypoints/popup/App';

const params = new URLSearchParams(location.search);
if (params.get('theme') === 'dark' || (!params.get('theme') && matchMedia('(prefers-color-scheme: dark)').matches)) {
  document.documentElement.classList.add('dark');
}

await ensureCategories();
if (params.has('demo') && !(await db.bookmarks.count())) await loadDemoLibrary();
// Whoever has a library or a sync has agreed to what twtdash saves. ?consent=none: someone who has not.
if (params.get('consent') === 'none') await withdrawConsent();
else if (['demo', 'bench', 'sync'].some((k) => params.has(k)) && !(await consentItem.getValue())) await giveConsent();
if (params.has('bench')) {
  // Benchmark library: seeded once per size, then reused across runs.
  const n = Number(params.get('bench')) || 10_000;
  if ((await db.bookmarks.count()) !== n) {
    const { makeBenchLibrary } = await import('./bench-data');
    const list = makeBenchLibrary(n);
    await db.bookmarks.clear();
    for (let i = 0; i < list.length; i += 1000) await db.bookmarks.bulkPut(list.slice(i, i + 1000));
  }
  const oldest = await db.bookmarks.orderBy('savedAt').filter((b) => !b.archived).first();
  const w = window as unknown as { __benchReady: boolean; __benchOldestId?: string };
  w.__benchOldestId = oldest?.id;
  w.__benchReady = true;
}
if (params.has('reset')) {
  await db.bookmarks.clear();
  // What is in memory too: the app below may still write it back before the page is gone.
  await browser.storage.local.clear();
  localStorage.removeItem('__twtdash_preview_storage');
  location.replace(location.pathname + location.hash);
}

/*
 * Sync states for design review and screenshots: ?sync=syncing|paused|failed|loggedout|stopped|interrupted|synced|never
 * writes the state the background would have written.
 */
if (params.has('sync')) {
  const now = Date.now();
  const base = { source: 'bookmark' as const, mode: 'full' as const, runId: 'run_preview', startedAt: now - 60_000, found: 58, added: 58 };
  const kind = params.get('sync');
  await lastSyncItem.setValue({ bookmark: kind === 'synced' || kind === 'stopped' ? now - 2 * 3_600_000 : null, like: null });
  await backfillItem.setValue(kind === 'synced' || kind === 'stopped' ? { bookmark: { startedAt: now - 3 * 3_600_000, completedAt: now - 2 * 3_600_000 } } : kind === 'never' ? {} : { bookmark: { startedAt: now - 60_000 } });
  await syncStateItem.setValue(
    kind === 'syncing'
      ? { ...base, status: 'running', tabId: 1 }
      : kind === 'paused'
        ? { ...base, status: 'paused', tabId: 1 }
        : kind === 'failed'
          ? { ...base, status: 'error', reason: 'rateLimited', finishedAt: now - 30_000 }
          : kind === 'loggedout'
            ? { ...base, found: 0, added: 0, status: 'error', reason: 'loggedOut', finishedAt: now - 30_000 }
            : kind === 'stopped'
              ? { ...base, mode: 'quick', status: 'stopped', reason: 'userStopped', finishedAt: now - 30_000 }
              : kind === 'interrupted'
                ? { ...base, status: 'stopped', reason: 'tabClosed', finishedAt: now - 30_000 }
                : kind === 'synced'
                  ? { ...base, status: 'done', ended: true, finishedAt: now - 2 * 3_600_000 }
                  : { status: 'idle', source: 'bookmark', mode: 'quick', found: 0, added: 0 },
  );
}

if (params.has('overlay')) {
  /*
   * The on-x.com overlay for design review: ?overlay=<state>[&lang=hi][&bg=light]
   * states: running (default), paused, slow, done, uptodate, early, stopped, loggedout, failed, ratelimited,
   * toast, toast-sorted, toast-kept, pill.
   */
  const lang = params.get('lang');
  if (lang) {
    if (isLocale(lang)) await setLocale(lang);
    for (let i = 0; i < 40 && !(await overlayStringsItem.getValue()); i++) await new Promise((r) => setTimeout(r, 50));
  }
  const { Overlay, loadOverlayStrings, ot } = await import('@/entrypoints/x-bridge.content/overlay');
  const { progressCard, resultCard } = await import('@/entrypoints/x-bridge.content/views');
  await loadOverlayStrings();
  document.body.style.background = params.get('bg') === 'light' ? '#fff' : '#000';
  const o = new Overlay();
  const noop = () => undefined;
  const handlers = { restart: noop, logIn: noop, open: noop, closeTab: noop, close: noop };
  const task = { source: 'bookmark' as const, mode: 'full' as const, backfillComplete: false, ownTab: true };
  const stats = { found: 1284, added: 312 };
  const state = params.get('overlay') || 'running';
  if (state === 'paused') o.showSync(progressCard(task, { paused: true, stats, onStop: noop }));
  else if (state === 'slow') o.showSync(progressCard(task, { paused: false, stats, message: ot('overlay.slowDown', { seconds: 15 }), onStop: noop }));
  else if (state === 'done') o.showSync(resultCard(task, { status: 'done', ended: true, stats }, handlers));
  else if (state === 'uptodate') o.showSync(resultCard({ ...task, mode: 'quick', backfillComplete: true }, { status: 'done', ended: false, stats: { found: 40, added: 0 } }, handlers));
  else if (state === 'early') o.showSync(resultCard(task, { status: 'done', ended: false, stats }, handlers));
  else if (state === 'stopped') o.showSync(resultCard(task, { status: 'stopped', reason: 'userStopped', ended: false, stats }, handlers));
  else if (state === 'loggedout') o.showSync(resultCard(task, { status: 'error', reason: 'loggedOut', ended: false, stats: { found: 0, added: 0 } }, handlers));
  else if (state === 'failed') o.showSync(resultCard(task, { status: 'error', reason: 'loadFailed', ended: false, stats: { found: 0, added: 0 } }, handlers));
  else if (state === 'ratelimited') o.showSync(resultCard(task, { status: 'error', reason: 'rateLimited', ended: false, stats }, handlers));
  else if (state === 'toast') o.toast({ title: ot('overlay.saved'), subtitle: ot('overlay.sorting'), duration: 600_000 });
  else if (state === 'toast-sorted') o.toast({ title: ot('overlay.saved'), subtitle: ot('overlay.sortedInto', { category: 'AI & ML' }), action: { label: ot('overlay.undo'), onClick: noop }, duration: 600_000 });
  else if (state === 'toast-kept') o.toast({ title: ot('overlay.kept'), subtitle: ot('overlay.keptSub'), duration: 600_000 });
  else if (state === 'pill') o.showPill({ label: ot('overlay.inTwtdash', { count: 1284 }), onSync: noop, onOpen: noop, onDismiss: noop });
  else o.showSync(progressCard(task, { paused: false, stats, onStop: noop }));
} else
createRoot(document.getElementById('root')!).render(<StrictMode>{params.has('popup') ? <div className="p-6"><div className="w-fit overflow-hidden rounded-2xl border border-line shadow-pop"><PopupApp /></div></div> : <App />}</StrictMode>);
