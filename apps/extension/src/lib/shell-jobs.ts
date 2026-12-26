/** Background jobs of the dashboard shell (App.tsx), kept out of React so they can be tested. */
import { t } from '@/i18n/core';
import { AI_RUN_KEY, AiError, aiStoppedUntil, pauseAutoAi, readLocal, type AiRunState } from './ai-config';
import { HAS_PRO } from './build';
import type { LicenseInfo } from './storage';

/** Let imports and typing settle before an automatic AI run. */
const SETTLE_MS = 2_500;
/** Timers stand still while a laptop sleeps, so a long pause is looked at again this often. */
const RECHECK_MAX_MS = 3_600_000;

/** When the pause after a failed or stopped AI run ends, or null when there is none ahead. */
export function aiPausedUntil(now = Date.now()): number | null {
  const until = readLocal<AiRunState>(AI_RUN_KEY).blockedUntil;
  const blocked = typeof until === 'number' && until > now ? until : 0;
  return Math.max(blocked, aiStoppedUntil(now) ?? 0) || null;
}

/** The AI run of this tab, kept here so any Stop button can end it. */
let aiRun: AbortController | null = null;

export function beginAiRun(): AbortSignal {
  aiRun = new AbortController();
  return aiRun.signal;
}

/** Stop: cancels what is on its way, in every tab, and keeps automatic runs off for a day. */
export function stopAiRun(): void {
  pauseAutoAi();
  aiRun?.abort();
}

/**
 * What to say when an AI run breaks off with `done` posts sorted: how far it got, why, and where to go. `plain`: a run over
 * whatever is waiting, which "Sort now" takes up again, unless something has to be put right first.
 */
export function aiBroke(err: unknown, done: number, plain: boolean): { title: string; reason: string; description: string; settings?: string } {
  const code = err instanceof AiError ? err.code : undefined;
  const reason = err instanceof AiError ? err.message : t('ask.error.generic');
  const again = plain && (code === 'rate' || code === 'network' || code === 'other');
  return {
    title: done ? t('app.aiBroke', { count: done }) : t('app.aiFailed'),
    reason,
    description: again ? `${reason} ${t('app.aiBrokeNext')}` : reason,
    ...(code === 'auth' || code === 'license' || code === 'config' ? { settings: HAS_PRO && code === 'license' ? '#/settings/plan' : '#/settings/ai' } : {}),
  };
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
