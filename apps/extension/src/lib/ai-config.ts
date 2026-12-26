/**
 * Lightweight AI helpers for the startup bundle. The runner (`./ai`) is
 * loaded with a dynamic import only when AI actually runs.
 */
import { BRAND } from '@twtdash/shared';
import { browser, type Browser } from 'wxt/browser';
import { HAS_AI, HAS_PRO } from './build';
import { db } from './db';
import { getSettings, mergeSettings, settingsItem, type AiProvider, type Settings } from './storage';
import type { Bookmark } from './types';

export const API_BASE: string = (import.meta.env.WXT_API_BASE as string | undefined)?.replace(/\/$/, '') || BRAND.website;

export type AiErrorCode = 'auth' | 'license' | 'rate' | 'refusal' | 'network' | 'config' | 'other';

export class AiError extends Error {
  constructor(
    message: string,
    public code: AiErrorCode,
    public retryable = false,
    /** The server asked for this pause. */
    public retryAfterMs?: number,
  ) {
    super(message);
  }
}

export function aiReady(s: Settings): boolean {
  if (!HAS_AI) return false;
  if (s.ai.provider === 'byok') return !!s.ai.apiKey.trim();
  if (HAS_PRO && s.ai.provider === 'pro') return s.license?.status === 'active';
  return false;
}

/** Who may receive posts right now, or '' for nobody. */
function aiRecipient(s: Settings): string {
  if (!aiReady(s)) return '';
  return s.ai.provider === 'byok' ? `byok|${s.ai.apiKey.trim()}` : `pro|${s.license?.key}`;
}

/**
 * A signal for AI work started with `settings`. It aborts the moment AI is turned off, or the key or license in
 * use is removed, replaced or lapses (in any tab), and also when `signal` does. Nothing may be sent after that.
 * Call `end` when the work is over.
 */
export function whileAiAllowed(settings: Settings, signal?: AbortSignal): { signal: AbortSignal; end: () => void } {
  const recipient = aiRecipient(settings);
  const revoked = new AbortController();
  const end = settingsItem.watch((s) => {
    if (aiRecipient(mergeSettings(s)) !== recipient) revoked.abort();
  });
  return { signal: signal ? AbortSignal.any([signal, revoked.signal]) : revoked.signal, end };
}

const NVIDIA_ORIGIN = 'https://integrate.api.nvidia.com/*';

/**
 * What the browser must allow before anything goes to this provider: NVIDIA's address for your own key and, in
 * Firefox, its own consent for sending posts ("websiteContent"), the questions you write ("personalCommunications"; notes are never sent) and a key or license ("authenticationInfo").
 * Null when there is nothing to ask. Chrome rejects a request that names `data_collection`.
 */
export function aiPermissions(provider: AiProvider, firefox: boolean = import.meta.env.FIREFOX): Browser.permissions.Permissions | null {
  if (!HAS_AI || provider === 'off') return null;
  const origins = provider === 'byok' ? { origins: [NVIDIA_ORIGIN] } : null;
  const consent = firefox ? { data_collection: ['websiteContent', 'personalCommunications', 'authenticationInfo'] } : null;
  return origins || consent ? { ...origins, ...consent } : null;
}

/** Whether the browser allows it right now. Permissions can be taken back at any time. */
export async function hasAiAccess(provider: AiProvider): Promise<boolean> {
  const needed = aiPermissions(provider);
  if (!needed) return true;
  try {
    return await browser.permissions.contains(needed);
  } catch {
    return true; // No permissions API here (the preview): the request itself reports any problem.
  }
}

/** Ask for it. Call this first thing in a click / key handler: browsers only show the question then, and not again once it is granted. */
export async function requestAiAccess(provider: AiProvider): Promise<boolean> {
  const needed = aiPermissions(provider);
  if (!needed) return true;
  try {
    if (await browser.permissions.request(needed)) return true;
  } catch {
    /* not in a click, or no permissions API: what was granted before still counts */
  }
  return hasAiAccess(provider);
}

/** Small on-device state (localStorage, with a fallback for places that have none). Never throws. */
const memory = new Map<string, string>();

export function readLocal<T extends object>(key: string): Partial<T> {
  try {
    const raw = globalThis.localStorage ? globalThis.localStorage.getItem(key) : memory.get(key);
    const v: unknown = raw ? JSON.parse(raw) : null;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Partial<T>) : {};
  } catch {
    return {};
  }
}

export function writeLocal(key: string, value: object | null): void {
  try {
    if (!globalThis.localStorage) value ? memory.set(key, JSON.stringify(value)) : memory.delete(key);
    else if (value) globalThis.localStorage.setItem(key, JSON.stringify(value));
    else globalThis.localStorage.removeItem(key);
  } catch {
    /* storage full or blocked: this state is a courtesy to the server, not the user's data */
  }
}

/** Short one-way fingerprint (FNV-1a), for comparing keys without storing them again and for stable per-install offsets. */
export function fingerprint(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** What automatic runs remember between sessions, so reopening the browser never means hammering the server. */
export interface AiRunState {
  /** Automatic runs stay off until this time (after a failed run)… */
  blockedUntil: number;
  /** …unless the provider, key, model or license changed since. */
  blockedSetup: number;
  /** The user pressed Stop: nothing is sent on its own until then. "Sort now" lifts it. */
  stoppedUntil: number;
  /** Failed runs in a row. */
  failures: number;
  /** Posts the AI declined or skipped: id → [times, not again before]. */
  skip: Record<string, [number, number]>;
  /** An unfinished "Re-run all": posts sorted since `at` are done. */
  rerun: { at: number; setup: number };
}

export const AI_RUN_KEY = 'twtdash:ai-run';

/** How long automatic runs stay off after someone pressed Stop. */
const STOPPED_MS = 86_400_000;

/** When the pause after pressing Stop ends, or null when there is none. */
export function aiStoppedUntil(now = Date.now()): number | null {
  const until = readLocal<AiRunState>(AI_RUN_KEY).stoppedUntil;
  // The upper bound guards against a computer clock that was once set far ahead.
  return typeof until === 'number' && until > now && until <= now + STOPPED_MS ? until : null;
}

export function pauseAutoAi(now = Date.now()): void {
  writeLocal(AI_RUN_KEY, { ...readLocal<AiRunState>(AI_RUN_KEY), stoppedUntil: now + STOPPED_MS });
}

export function resumeAutoAi(): void {
  const state = readLocal<AiRunState>(AI_RUN_KEY);
  if (state.stoppedUntil) writeLocal(AI_RUN_KEY, { ...state, stoppedUntil: 0 });
}

/** Identifies the AI setup a failure belongs to. */
export function aiSetup(s: Settings): number {
  return fingerprint(s.ai.provider === 'byok' ? `byok|${s.ai.apiKey.trim()}|${s.ai.model}` : `${s.ai.provider}|${s.license?.key}|${s.license?.instanceId}|${s.license?.validatedAt}`);
}

export function isSkipped(state: Partial<AiRunState>, id: string, now: number): boolean {
  const until = state.skip?.[id]?.[1];
  return typeof until === 'number' && until > now;
}

/** What automatic sorting may send, as the person chose for this provider. No `choice` yet: nothing. */
export interface AiScope {
  for: AiProvider;
  /** Every post without an AI result, or only those added after `since`. */
  choice: 'all' | 'new';
  since: number;
}

export const AI_SCOPE_KEY = 'twtdash:ai-scope';

export const aiScope = (): Partial<AiScope> => readLocal<AiScope>(AI_SCOPE_KEY);

export function chooseAiScope(provider: AiProvider, choice: AiScope['choice'], now = Date.now()): void {
  writeLocal(AI_SCOPE_KEY, { for: provider, choice, since: now } satisfies AiScope);
}

/**
 * A choice holds for one provider, until AI is turned off. `sorted`: the library has posts sorted by AI. Up to
 * version 1.2.2 nobody was asked; people whose posts were being sorted by then keep that.
 */
export function noteAiProvider(s: Settings, sorted: boolean): void {
  const known = aiScope().for;
  if (known === s.ai.provider) return;
  if (!known && sorted && s.ai.autoRun && aiReady(s)) chooseAiScope(s.ai.provider, 'all');
  else writeLocal(AI_SCOPE_KEY, { for: s.ai.provider });
}

/** May automatic sorting send this post? */
export function mayAutoSend(s: Settings): (b: Bookmark) => boolean {
  const scope = aiScope();
  if (scope.for !== s.ai.provider || !scope.choice) return () => false;
  const since = scope.since ?? Infinity;
  return scope.choice === 'all' ? () => true : (b) => b.capturedAt >= since;
}

/** Posts an automatic run may send right now. 0 after Stop and while backing off after a failed run. */
export async function pendingAiCount(now = Date.now()): Promise<number> {
  if (aiStoppedUntil(now) !== null) return 0;
  const settings = await getSettings();
  if (!(await hasAiAccess(settings.ai.provider))) return 0;
  const state = readLocal<AiRunState>(AI_RUN_KEY);
  // The upper bound guards against a computer clock that was once set far ahead.
  if (state.blockedUntil && state.blockedUntil > now && state.blockedUntil < now + 2 * 86_400_000 && state.blockedSetup === aiSetup(settings)) return 0;
  const allowed = mayAutoSend(settings);
  return db.bookmarks.filter((b) => allowed(b) && !b.aiAt && !b.partial && !isSkipped(state, b.id, now)).count();
}
