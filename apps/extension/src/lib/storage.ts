import { storage } from 'wxt/utils/storage';
import { DEFAULT_AI_MODEL as SHARED_AI_MODEL, isKnownModel, type LicenseStatus } from '@twtdash/shared';
import { isLanguagePref, type LanguagePref } from '@/i18n/codes';
import { HAS_AI, HAS_PRO, HAS_UPDATE_CHECK, STORE } from './build';
import type { Frontier } from './sync-frontier';
import type { Source, SyncReason } from './types';

declare module './types' {
  interface SyncRun {
    /** Posts left out because the user had removed them from twtdash. */
    skipped?: number;
  }
}

export type ViewMode = 'grid' | 'list' | 'table' | 'gallery';
export type AiProvider = 'off' | 'pro' | 'byok';

export interface LicenseInfo {
  key: string;
  instanceId?: string;
  status: LicenseStatus;
  plan?: string;
  email?: string;
  name?: string;
  expiresAt?: string | null;
  validatedAt: number;
}

export interface Settings {
  theme: 'system' | 'light' | 'dark';
  /** Stronger words and edges, also when the device does not ask for them. */
  moreContrast: boolean;
  /** UI language; 'auto' follows the browser. */
  language: LanguagePref;
  defaultView: ViewMode;
  density: 'comfortable' | 'compact';
  /** Single-key shortcuts (j, k, s, e, g h …). Off for speech-input and screen-reader users who need it (WCAG 2.1.4). */
  singleKeyShortcuts: boolean;
  showSummaries: boolean;
  showMetrics: boolean;
  /** Remove a post from twtdash when it's un-bookmarked on X. */
  mirrorDeletions: boolean;
  /** Capture posts you like on X in real time. */
  captureLikes: boolean;
  /** Small confirmation toasts on x.com. */
  toasts: boolean;
  /** Floating twtdash pill on the X bookmarks page. */
  pageButton: boolean;
  ai: {
    provider: AiProvider;
    apiKey: string;
    model: string;
    summaries: boolean;
    autoRun: boolean;
  };
  license: LicenseInfo | null;
  onboarded: boolean;
  /** Currency for Pro prices; 'auto' shows rupees to Indian users (see lib/pricing). */
  currency: 'auto' | 'inr' | 'usd';
  /** Ask the website once a day whether a newer version exists. */
  updateCheck: boolean;
}

const DEFAULT_AI_MODEL = HAS_AI ? SHARED_AI_MODEL : '';

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  moreContrast: false,
  language: 'auto',
  defaultView: 'grid',
  density: 'comfortable',
  singleKeyShortcuts: true,
  showSummaries: true,
  showMetrics: true,
  mirrorDeletions: true,
  captureLikes: false,
  toasts: true,
  pageButton: true,
  ai: { provider: 'off', apiKey: '', model: DEFAULT_AI_MODEL, summaries: true, autoRun: true },
  license: null,
  onboarded: false,
  currency: 'auto',
  updateCheck: true,
};

export const settingsItem = storage.defineItem<Settings>('local:settings', { fallback: DEFAULT_SETTINGS });

export function mergeSettings(s: Partial<Settings> | null | undefined): Settings {
  const ai = { ...DEFAULT_SETTINGS.ai, ...s?.ai };
  // Earlier builds used Claude: retire stale model ids and Anthropic keys.
  if (HAS_AI ? !isKnownModel(ai.model) : ai.model) ai.model = DEFAULT_AI_MODEL;
  if (ai.apiKey.startsWith('sk-ant-')) ai.apiKey = '';
  // Earlier builds switched to Pro before a license existed; AI stays off until one is activated.
  if (ai.provider === 'pro' && !s?.license) ai.provider = 'off';
  const language = isLanguagePref(s?.language) ? s.language : DEFAULT_SETTINGS.language;
  const currency = s?.currency === 'inr' || s?.currency === 'usd' ? s.currency : 'auto';
  const merged: Settings = { ...DEFAULT_SETTINGS, ...s, ai, language, currency };
  // What this build does not have stays off, whatever another one stored.
  if (!HAS_AI || (!HAS_PRO && ai.provider === 'pro')) ai.provider = 'off';
  // No screen of a build without AI shows a key, or could remove one.
  if (!HAS_AI) ai.apiKey = '';
  // On the website's build a licence somebody has is kept, though nothing asks for it now.
  if (STORE) merged.license = null;
  if (!HAS_UPDATE_CHECK) merged.updateCheck = false;
  return merged;
}

export async function getSettings(): Promise<Settings> {
  return mergeSettings(await settingsItem.getValue());
}

let settingsQueue: Promise<unknown> = Promise.resolve();

/** One change of the settings at a time, across all extension pages. Not re-entrant. */
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const locks = globalThis.navigator?.locks;
  if (locks) return locks.request('twtdash:settings', job) as Promise<T>;
  const run = settingsQueue.then(job);
  settingsQueue = run.catch(() => undefined);
  return run;
}

/**
 * Change some settings; the rest stays as stored at that moment. Call it from extension pages and the
 * background only: a content script has the locks of the site it runs on, not these.
 */
export function updateSettings(patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)): Promise<Settings> {
  return oneAtATime(async () => {
    const current = await getSettings();
    const next = mergeSettings({ ...current, ...(typeof patch === 'function' ? patch(current) : patch) });
    await settingsItem.setValue(next);
    return next;
  });
}

/** `paused`: the X tab is in the background, where X stops loading more posts. */
export type SyncStatus = 'idle' | 'starting' | 'running' | 'paused' | 'done' | 'stopped' | 'error';
export type SyncMode = 'quick' | 'full';
export type { SyncReason };

export interface SyncState {
  status: SyncStatus;
  runId?: string;
  source: Source;
  mode: SyncMode;
  tabId?: number;
  /** The X tab was opened by twtdash (safe to reuse or close). */
  ownTab?: boolean;
  startedAt?: number;
  finishedAt?: number;
  found: number;
  added: number;
  /** A Full resync the user asked for: posts they removed from twtdash come back. */
  restoreRemoved?: boolean;
  /** Why a run stopped or failed; the UI turns it into words. */
  reason?: SyncReason;
  /** The run scrolled to the very end of the timeline. */
  ended?: boolean;
  /** That end was silence, not a word of X (see SyncRun). */
  quiet?: boolean;
  /** … where X usually says more (see SyncRun). */
  doubt?: boolean;
  /** Posts left out because the user had removed them from twtdash. */
  skipped?: number;
  /** Posts X showed that could not be read, and are not in the library. */
  unread?: number;
  /** There is a report about this run in the sync history. */
  report?: boolean;
  /** This run brought the first posts of the user's own, and the sample posts made way for them: none is left. */
  samplesGone?: boolean;
  /** The run ended because nobody is logged in to X: logging in in the same tab starts it again (see `waitsForLogin`). */
  awaitingLogin?: boolean;
  /** Started by that login, not by a press. */
  resumed?: boolean;
  /** So many logins in a row have started it, and X was logged out again after each (see MAX_RESUMES). */
  resumes?: number;
  /** Legacy English text from older versions (newer runs use `reason`). */
  message?: string;
}

export const IDLE_SYNC: SyncState = { status: 'idle', source: 'bookmark', mode: 'quick', found: 0, added: 0 };

export const syncStateItem = storage.defineItem<SyncState>('local:syncState', { fallback: IDLE_SYNC });

/** The sync the popup was asked for while the browser asked about x.com: that question closes the popup, so the background goes on. */
export const wantedSyncItem = storage.defineItem<{ source: Source; mode: SyncMode; at: number } | null>('local:wantedSync', { fallback: null });

/** `handle`: missing while no page of X has said it. `account`: X's number for it. */
export const viewerItem = storage.defineItem<{ handle?: string; account?: string; seenAt: number } | null>('local:viewer', { fallback: null });

export const lastSyncItem = storage.defineItem<Record<Source, number | null>>('local:lastSync', {
  fallback: { bookmark: null, like: null },
});

/** Number of posts captured since the dashboard was last opened (toolbar badge). */
export const unseenItem = storage.defineItem<number>('local:unseen', { fallback: 0 });

/**
 * The first full import of each source. `completedAt` is set only when a sync
 * really reached the end of the timeline; until then the default Sync is a
 * full one and the app never says "up to date".
 */
export interface BackfillInfo {
  startedAt?: number;
  completedAt?: number;
  /** Everything on X at or below this has been read (see ./sync-frontier). */
  frontier?: Frontier;
  /** The version of twtdash that met posts it could not read: another one may, and looks at everything again. */
  unreadBy?: string;
}
export type Backfill = Partial<Record<Source, BackfillInfo>>;
export const backfillItem = storage.defineItem<Backfill>('local:backfill', { fallback: {} });

/** How long a login may take and still start the sync it was for. */
export const LOGIN_WAIT_MS = 15 * 60_000;
/** So often a login starts the same sync again; then it takes a press. */
export const MAX_RESUMES = 3;

/** The sync starts by itself once the user has logged in to X in its tab. */
export function waitsForLogin(s: SyncState, now = Date.now()): boolean {
  const since = now - (s.finishedAt ?? 0);
  return s.status === 'error' && !!s.awaitingLogin && since >= 0 && since < LOGIN_WAIT_MS;
}

export function isSyncActive(s: SyncState): boolean {
  return s.status === 'starting' || s.status === 'running' || s.status === 'paused';
}
