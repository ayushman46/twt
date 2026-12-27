/**
 * Daily "is there a newer twtdash?" check. People install the extension from
 * a zip, so the browser never updates it for them. Once a day the dashboard
 * asks the website for the latest version number and Settings → About shows a
 * calm notice when it is newer than this build. It is a plain GET with no user
 * data; the browser adds the extension's id to it (the Origin header).
 * Any failure — offline, server down, odd reply — is silent.
 *
 * Each install has its own random time of day at which the next check becomes
 * due, and waits a random moment after opening, so a thousand browsers
 * starting at nine don't all ask at nine.
 */
import { abortableSleep, DAY_MS, parseRetryAfter, VERSION_URL } from '@twtdash/shared';
import { browser } from 'wxt/browser';
import { storage } from 'wxt/utils/storage';
import { getSettings } from './storage';

export interface VersionInfo {
  version: string;
  /** ISO date, e.g. "2026-11-03". */
  released?: string;
  notes?: string;
  /** The same in Hindi, when the release has it. */
  notesHi?: string;
  downloads?: { chrome?: string; firefox?: string };
}

export interface UpdateState {
  /** Last successful check, ms epoch. */
  checkedAt: number;
  latest: VersionInfo | null;
  /** Version whose notice the user dismissed, or read in Settings → About. */
  noticed?: string;
  /** Version whose notice has been on Home: it is there once, and the dot on Settings stays until it is noticed. */
  shown?: string;
  /** This install's place in the day, 0 to 1: random once, then fixed. */
  offset?: number;
  /** Failed checks in a row, and when to try again. */
  failures?: number;
  retryAt?: number;
}

export const EMPTY_UPDATE_STATE: UpdateState = { checkedAt: 0, latest: null };
export const updateStateItem = storage.defineItem<UpdateState>('local:updateCheck', { fallback: EMPTY_UPDATE_STATE });

export const CHECK_EVERY_MS = DAY_MS;
/** After a failed check, try again on a later open: after an hour or two at first, then less and less often. */
const RETRY_BASE_MS = 3_600_000;
const RETRY_CAP_MS = 12 * 3_600_000;
/** Automatic checks wait up to this long after the dashboard opens. */
export const STARTUP_SPREAD_MS = 60_000;

/** Due once per day, when this install's own time of day has passed since the last check. */
export function updateCheckDue(state: UpdateState, now: number): boolean {
  if (state.retryAt && state.retryAt > now && state.retryAt < now + 2 * CHECK_EVERY_MS) return false;
  if (state.checkedAt > now) return true; // the clock was set back
  const shift = (state.offset ?? 0) * CHECK_EVERY_MS;
  return Math.floor((now - shift) / CHECK_EVERY_MS) > Math.floor((state.checkedAt - shift) / CHECK_EVERY_MS);
}

async function readState(): Promise<UpdateState> {
  return { ...EMPTY_UPDATE_STATE, ...(await updateStateItem.getValue()) };
}

/** "1.0.1" / "v1.2" → [1, 0, 1] / [1, 2]; null for anything else. */
export function parseVersion(v: unknown): number[] | null {
  if (typeof v !== 'string') return null;
  const m = /^\s*v?(\d{1,6}(?:\.\d{1,6}){0,3})\s*$/i.exec(v);
  return m ? m[1]!.split('.').map(Number) : null;
}

/** Negative when a < b, 0 when equal ("1.0" = "1.0.0"), positive when a > b. Unparseable versions sort lowest. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) return pa ? 1 : pb ? -1 : 0;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

export function isNewer(latest: string, current: string): boolean {
  return !!parseVersion(latest) && compareVersions(latest, current) > 0;
}

const httpsUrl = (v: unknown): string | undefined => {
  if (typeof v !== 'string') return undefined;
  try {
    return new URL(v).protocol === 'https:' ? v : undefined;
  } catch {
    return undefined;
  }
};

/** Validate the endpoint's JSON; null when it isn't a usable version reply. */
export function parseVersionInfo(json: unknown): VersionInfo | null {
  if (!json || typeof json !== 'object' || Array.isArray(json)) return null;
  const o = json as Record<string, unknown>;
  if (!parseVersion(o.version)) return null;
  const info: VersionInfo = { version: String(o.version).trim().replace(/^v/i, '') };
  if (typeof o.released === 'string' && /^\d{4}-\d{2}-\d{2}/.test(o.released)) info.released = o.released.slice(0, 10);
  if (typeof o.notes === 'string' && o.notes.trim()) info.notes = o.notes.trim().slice(0, 500);
  if (typeof o.notesHi === 'string' && o.notesHi.trim()) info.notesHi = o.notesHi.trim().slice(0, 500);
  const d = o.downloads;
  if (d && typeof d === 'object' && !Array.isArray(d)) {
    const chrome = httpsUrl((d as Record<string, unknown>).chrome);
    const firefox = httpsUrl((d as Record<string, unknown>).firefox);
    if (chrome || firefox) info.downloads = { ...(chrome ? { chrome } : {}), ...(firefox ? { firefox } : {}) };
  }
  return info;
}

/** What changed, in the app's language. In a language it was not written in there is no note, not an English one. */
export function notesIn(info: VersionInfo, locale: string): string | undefined {
  return locale === 'hi' ? info.notesHi : locale === 'en' ? info.notes : undefined;
}

/** The newer version, if the last check found one. */
export function availableUpdate(state: UpdateState | null | undefined, current: string): VersionInfo | null {
  const latest = state?.latest;
  return latest && isNewer(latest.version, current) ? latest : null;
}

/** The newer version, until it is noticed. Nothing with the check switched off, also not what an earlier check found. */
export function unseenUpdate(state: UpdateState | null | undefined, current: string, checking: boolean): VersionInfo | null {
  const newer = checking ? availableUpdate(state, current) : null;
  return newer && state?.noticed !== newer.version ? newer : null;
}

export function currentVersion(): string {
  try {
    return browser.runtime.getManifest?.()?.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

/** True on real extension pages; the preview harness and tests never call the network. */
export function canCheckForUpdates(): boolean {
  return typeof location !== 'undefined' && /^(chrome|moz|safari-web)-extension:$/.test(location.protocol);
}

export interface UpdateCheckOptions {
  force?: boolean;
  now?: number;
  fetch?: typeof fetch;
  timeoutMs?: number;
  /** Wait before an automatic check; by default a random part of a minute on real extension pages. */
  delayMs?: number;
}

let running: Promise<UpdateState> | null = null;

/**
 * Check at most once a day (or now, with `force`). Never throws; returns the
 * stored state, updated when the server answered with a valid version.
 * Automatic checks started twice (dashboard and Settings) share one request.
 */
export function checkForUpdate(opts: UpdateCheckOptions = {}): Promise<UpdateState> {
  if (opts.force) return runCheck(opts);
  running ??= runCheck(opts).finally(() => (running = null));
  return running;
}

async function runCheck(opts: UpdateCheckOptions): Promise<UpdateState> {
  let now = opts.now ?? Date.now();
  let state: UpdateState;
  try {
    state = await readState();
    if (state.offset === undefined) {
      state.offset = Math.random();
      await updateStateItem.setValue(state);
    }
    if (!opts.force) {
      if (!updateCheckDue(state, now)) return state;
      const delay = opts.delayMs ?? (canCheckForUpdates() ? Math.random() * STARTUP_SPREAD_MS : 0);
      if (delay > 0) {
        await abortableSleep(delay);
        now += delay;
        // Switched off during the wait: nothing is asked.
        if (!(await getSettings()).updateCheck) return state;
        // Another tab may have checked meanwhile.
        state = await readState();
        if (!updateCheckDue(state, now)) return state;
      }
    }
  } catch {
    return EMPTY_UPDATE_STATE;
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return state;
  const doFetch = opts.fetch ?? globalThis.fetch;
  let info: VersionInfo | null = null;
  let retryAfter = 0;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000);
    try {
      const res = await doFetch(VERSION_URL, { cache: 'no-store', credentials: 'omit', signal: controller.signal, headers: { accept: 'application/json' } });
      if (res.ok) info = parseVersionInfo(await res.json());
      else retryAfter = parseRetryAfter(res.headers.get('retry-after'), now) ?? 0;
    } finally {
      clearTimeout(timer);
    }
  } catch {
    /* offline or blocked: silent */
  }
  try {
    // Read again: the notice may have been dismissed while the request was out.
    const { failures = 0, retryAt: _, ...latest } = await readState();
    const wait = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** Math.min(failures, 6));
    state = info ? { ...latest, checkedAt: now, latest: info } : { ...latest, failures: failures + 1, retryAt: now + Math.max(retryAfter, wait) + Math.random() * wait };
    await updateStateItem.setValue(state);
  } catch {
    /* storage unavailable */
  }
  return state;
}

/** Remember that the notice for `version` was read or dismissed. */
export const markUpdateNoticed = (version: string) => patchState({ noticed: version });

/** Remember that the notice for `version` was on Home. */
export const markUpdateShown = (version: string) => patchState({ shown: version });

async function patchState(patch: Partial<UpdateState>): Promise<void> {
  try {
    await updateStateItem.setValue({ ...(await readState()), ...patch });
  } catch {
    /* storage unavailable */
  }
}
