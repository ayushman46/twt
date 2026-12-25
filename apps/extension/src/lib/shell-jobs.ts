/** Background jobs of the dashboard shell (App.tsx), kept out of React so they can be tested. */
import { AI_RUN_KEY, readLocal, type AiRunState } from './ai-config';
import type { LicenseInfo } from './storage';

/** Let imports and typing settle before an automatic AI run. */
const SETTLE_MS = 2_500;
/** Timers stand still while a laptop sleeps, so a long pause is looked at again this often. */
const RECHECK_MAX_MS = 3_600_000;

/** When the pause after a failed AI run ends, or null when there is none ahead. */
export function aiPausedUntil(now = Date.now()): number | null {
  const until = readLocal<AiRunState>(AI_RUN_KEY).blockedUntil;
  return typeof until === 'number' && until > now ? until : null;
}

export interface AutoAiDeps {
  /** Posts an automatic run may send now; 0 while paused. */
  pending: () => Promise<number>;
  pausedUntil?: () => number | null;
  run: () => void;
}

/**
 * Start an automatic AI run if there is anything to do; while automatic runs are paused, look again when
 * the pause ends and when the connection returns. Returns the cleanup.
 */
export function watchAutoAi({ pending, pausedUntil = aiPausedUntil, run }: AutoAiDeps): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let turn = 0;
  const schedule = (ms: number) => {
    clearTimeout(timer);
    turn++;
    timer = setTimeout(() => void check(), ms);
  };
  const check = async () => {
    // Without a connection a run can only fail and lengthen the pause; `online` brings us back.
    if (navigator.onLine === false) return;
    const mine = turn;
    const count = await pending().catch(() => 0);
    if (stopped || mine !== turn) return;
    if (count > 0) return run();
    const until = pausedUntil();
    if (until !== null) schedule(Math.min(Math.max(until - Date.now(), 0) + SETTLE_MS, RECHECK_MAX_MS));
  };
  const onOnline = () => schedule(SETTLE_MS);
  window.addEventListener('online', onOnline);
  schedule(SETTLE_MS);
  return () => {
    stopped = true;
    clearTimeout(timer);
    window.removeEventListener('online', onOnline);
  };
}

/** A license answer counts only for the license it was asked about: the key may have been changed or removed meanwhile. */
export function licenseAnswer(current: LicenseInfo | null, asked: LicenseInfo, answer: LicenseInfo): { license?: LicenseInfo } {
  return current && current.key === asked.key && current.instanceId === asked.instanceId ? { license: answer } : {};
}
