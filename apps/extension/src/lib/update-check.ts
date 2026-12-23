/**
 * Daily "is there a newer twtdash?" check. People install the extension from
 * a zip, so the browser never updates it for them. Once a day the dashboard
 * asks the website for the latest version number (a plain GET, no user data)
 * and Settings → About shows a calm notice when it is newer than this build.
 * Any failure — offline, server down, odd reply — is silent.
 */
import { VERSION_URL } from '@twtdash/shared';
import { browser } from 'wxt/browser';
import { storage } from 'wxt/utils/storage';

export interface VersionInfo {
  version: string;
  /** ISO date, e.g. "2026-11-03". */
  released?: string;
  notes?: string;
  downloads?: { chrome?: string; firefox?: string };
}

export interface UpdateState {
  /** Last successful (or given-up) check, ms epoch. */
  checkedAt: number;
  latest: VersionInfo | null;
  /** Version whose notice the user dismissed (or already saw). */
  noticed?: string;
}

export const EMPTY_UPDATE_STATE: UpdateState = { checkedAt: 0, latest: null };
export const updateStateItem = storage.defineItem<UpdateState>('local:updateCheck', { fallback: EMPTY_UPDATE_STATE });

export const CHECK_EVERY_MS = 24 * 3_600_000;
/** After a failed check, try again on a later open, but not more than hourly. */
const RETRY_AFTER_MS = 3_600_000;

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
  const d = o.downloads;
  if (d && typeof d === 'object' && !Array.isArray(d)) {
    const chrome = httpsUrl((d as Record<string, unknown>).chrome);
    const firefox = httpsUrl((d as Record<string, unknown>).firefox);
    if (chrome || firefox) info.downloads = { ...(chrome ? { chrome } : {}), ...(firefox ? { firefox } : {}) };
  }
  return info;
}

/** The newer version, if the last check found one. */
export function availableUpdate(state: UpdateState | null | undefined, current: string): VersionInfo | null {
  const latest = state?.latest;
  return latest && isNewer(latest.version, current) ? latest : null;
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

/**
 * Check at most once a day (or now, with `force`). Never throws; returns the
 * stored state, updated when the server answered with a valid version.
 */
export async function checkForUpdate(opts: { force?: boolean; now?: number; fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<UpdateState> {
  const now = opts.now ?? Date.now();
  let state: UpdateState;
  try {
    state = { ...EMPTY_UPDATE_STATE, ...(await updateStateItem.getValue()) };
  } catch {
    return EMPTY_UPDATE_STATE;
  }
  if (!opts.force && now - state.checkedAt < CHECK_EVERY_MS && state.checkedAt <= now) return state;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return state;
  const doFetch = opts.fetch ?? globalThis.fetch;
  let info: VersionInfo | null = null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000);
    try {
      const res = await doFetch(VERSION_URL, { cache: 'no-store', credentials: 'omit', signal: controller.signal, headers: { accept: 'application/json' } });
      if (res.ok) info = parseVersionInfo(await res.json());
    } finally {
      clearTimeout(timer);
    }
  } catch {
    /* offline or blocked: silent */
  }
  const next: UpdateState = info ? { ...state, checkedAt: now, latest: info } : { ...state, checkedAt: now - CHECK_EVERY_MS + RETRY_AFTER_MS };
  try {
    await updateStateItem.setValue(next);
  } catch {
    /* storage unavailable */
  }
  return next;
}

/** Remember that the notice for `version` was shown or dismissed. */
export async function markUpdateNoticed(version: string): Promise<void> {
  try {
    const state = { ...EMPTY_UPDATE_STATE, ...(await updateStateItem.getValue()) };
    await updateStateItem.setValue({ ...state, noticed: version });
  } catch {
    /* storage unavailable */
  }
}
