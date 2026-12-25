/**
 * Lightweight AI helpers for the startup bundle. The runner (`./ai`) is
 * loaded with a dynamic import only when AI actually runs.
 */
import { BRAND } from '@twtdash/shared';
import { db } from './db';
import { getSettings, type Settings } from './storage';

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
  if (s.ai.provider === 'byok') return !!s.ai.apiKey.trim();
  if (s.ai.provider === 'pro') return s.license?.status === 'active';
  return false;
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
  /** Failed runs in a row. */
  failures: number;
  /** Posts the AI declined or skipped: id → [times, not again before]. */
  skip: Record<string, [number, number]>;
  /** An unfinished "Re-run all": posts sorted since `at` are done. */
  rerun: { at: number; setup: number };
}

export const AI_RUN_KEY = 'twtdash:ai-run';

/** Identifies the AI setup a failure belongs to. */
export function aiSetup(s: Settings): number {
  return fingerprint(s.ai.provider === 'byok' ? `byok|${s.ai.apiKey.trim()}|${s.ai.model}` : `${s.ai.provider}|${s.license?.key}|${s.license?.instanceId}|${s.license?.validatedAt}`);
}

export function isSkipped(state: Partial<AiRunState>, id: string, now: number): boolean {
  const until = state.skip?.[id]?.[1];
  return typeof until === 'number' && until > now;
}

/** Posts an automatic run may send right now. 0 while backing off after a failed run. */
export async function pendingAiCount(now = Date.now()): Promise<number> {
  const state = readLocal<AiRunState>(AI_RUN_KEY);
  // The upper bound guards against a computer clock that was once set far ahead.
  if (state.blockedUntil && state.blockedUntil > now && state.blockedUntil < now + 2 * 86_400_000 && state.blockedSetup === aiSetup(await getSettings())) return 0;
  return db.bookmarks.filter((b) => !b.aiAt && !b.partial && !isSkipped(state, b.id, now)).count();
}
