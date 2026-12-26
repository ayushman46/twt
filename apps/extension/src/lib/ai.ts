/**
 * AI categorization runner. Two providers share one prompt (packages/shared):
 *  - "byok": calls NVIDIA's free API directly from the browser with the user's own key
 *  - "pro":  calls the hosted twtdash API with the user's license key
 */
import {
  AI_BATCH_SIZE,
  AiCallError,
  aiRetryHint,
  abortableSleep,
  apiCallError,
  API_PATHS,
  backoffDelay,
  CATEGORIZE_LIMITS,
  DAY_MS,
  FALLBACK_CATEGORY_ID,
  INSTANCE_HEADER,
  requestCategorization,
  sanitizeAiResults,
  sliceText,
  verifyApiKey,
  type AiCategoryInput,
  type AiResult,
  type AiTweetInput,
  type CategorizeApiRequest,
} from '@twtdash/shared';
import { replaceAiTags } from './actions';
import { db } from './db';
import { AI_RUN_KEY, AiError, aiReady, aiSetup, aiStoppedUntil, API_BASE, fingerprint, hasAiAccess, isSkipped, mayAutoSend, readLocal, resumeAutoAi, whileAiAllowed, writeLocal, type AiRunState } from './ai-config';
import { AskError, accessError, toAskError } from './ai-errors';
import { HAS_PRO } from './build';
import { getSettings, mergeSettings, settingsItem, type LicenseInfo } from './storage';
import type { Bookmark, Category } from './types';
import { changeTime } from './ingest';
import { onWipe } from './wipe-signal';

export { AiError, aiReady, API_BASE, pendingAiCount, type AiErrorCode } from './ai-config';

export function toAiTweet(b: Bookmark): AiTweetInput {
  const mediaCounts = b.media.reduce<Record<string, number>>((acc, m) => ((acc[m.type] = (acc[m.type] ?? 0) + 1), acc), {});
  const media = Object.entries(mediaCounts)
    .map(([type, n]) => `${n} ${type === 'photo' ? 'image' : type}${n > 1 ? 's' : ''}`)
    .join(', ');
  return {
    id: b.id,
    author: `@${b.author.handle} (${b.author.name})`,
    text: [b.article?.title, b.text].filter(Boolean).join('\n'),
    links: b.links.map((l) => l.display || l.domain).filter(Boolean),
    quoted: b.quoted ? `@${b.quoted.author.handle}: ${b.quoted.text}` : undefined,
    media: media || undefined,
    cardTitle: b.card?.title,
  };
}

export function toAiCategories(cats: Category[]): AiCategoryInput[] {
  return cats
    .filter((c) => c.enabled)
    .sort((a, b) => a.order - b.order)
    .map((c) => ({
      id: c.id,
      name: c.name,
      description: c.keywords.trim() ? `${c.description} Keywords: ${c.keywords.trim()}.` : c.description,
    }));
}

/** Confirm a freshly entered key works (one tiny request). */
export async function testApiKey(apiKey: string, model: string): Promise<void> {
  try {
    await verifyApiKey(apiKey, model, { signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw toAskError(err, model) ?? err;
  }
}

/** Trim to what the hosted API accepts: one oversized field would reject the whole batch, every time. */
function fitRequest(categories: AiCategoryInput[], tweets: AiTweetInput[]): { categories: AiCategoryInput[]; tweets: AiTweetInput[] } {
  const L = CATEGORIZE_LIMITS;
  const cap = (s: string | undefined, n: number) => (s === undefined ? undefined : sliceText(s, n));
  const other = categories.filter((c) => c.id === FALLBACK_CATEGORY_ID);
  const rest = categories.filter((c) => c.id !== FALLBACK_CATEGORY_ID);
  return {
    categories: [...rest.slice(0, L.categories - other.length), ...other].map((c) => ({ ...c, name: sliceText(c.name.trim() || c.id, L.categoryName), description: sliceText(c.description, L.categoryDescription) })),
    tweets: tweets.map((x) => ({
      ...x,
      author: sliceText(x.author, L.author),
      text: sliceText(x.text, L.text),
      links: x.links?.slice(0, L.links).map((l) => sliceText(l, L.link)),
      quoted: cap(x.quoted, L.quoted),
      cardTitle: cap(x.cardTitle, L.cardTitle),
    })),
  };
}

/** The same batch always gets the same id, also after a restart (see `CategorizeApiRequest.requestId`). */
async function requestIdFor(body: CategorizeApiRequest): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(body)));
  return Array.from(new Uint8Array(digest).slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A little over the server's own limit, so a request it is still working on isn't sent (and counted) again. */
const PRO_TIMEOUT_MS = 130_000;
const BYOK_TIMEOUT_MS = 90_000;

async function callPro(license: LicenseInfo, allCategories: AiCategoryInput[], allTweets: AiTweetInput[], summaries: boolean, signal: AbortSignal): Promise<AiResult[]> {
  const { categories, tweets } = fitRequest(allCategories, allTweets);
  const body: CategorizeApiRequest = { categories, tweets, summaries };
  const payload = JSON.stringify({ ...body, requestId: await requestIdFor(body) });
  let res: Response;
  try {
    res = await fetch(API_BASE + API_PATHS.categorize, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${license.key}`,
        [INSTANCE_HEADER]: license.instanceId ?? '',
      },
      body: payload,
      signal,
    });
  } catch {
    throw new AiCallError(signal.aborted ? 'The AI service took too long to respond.' : 'Could not reach the AI service.', 'network');
  }
  if (!res.ok) throw await apiCallError(res);
  let data: unknown;
  try {
    data = await res.json();
  } catch {
    throw new AiCallError(signal.aborted ? 'The AI service took too long to respond.' : 'Could not reach the AI service.', 'network');
  }
  const rows = (data as { results?: unknown } | null)?.results;
  return sanitizeAiResults(
    Array.isArray(rows) ? rows : [],
    tweets,
    categories.map((c) => c.id),
  );
}

export interface AiProgress {
  done: number;
  total: number;
  failed: number;
  /** Ended early: Stop was pressed, or AI was turned off or its key removed. */
  stopped?: true;
}

export interface AiRunOptions {
  /** Specific posts; defaults to everything not yet processed. */
  ids?: string[];
  /** Re-process posts that already have AI results. */
  force?: boolean;
  /** Started by the app, not by a person: sends only what the person agreed to (see `AiScope`), and nothing after Stop was pressed. */
  auto?: boolean;
  signal?: AbortSignal;
  onProgress?: (p: AiProgress) => void;
}

/** Two requests in flight keeps things quick without tripping rate limits. */
const WORKERS = 2;
/** Tries per batch: about a minute of growing random waits, two at most. */
const MAX_ATTEMPTS = 6;
const RETRY_BASE_MS = 4_000;
const RETRY_CAP_MS = 60_000;
/** Told to wait longer than this, the run ends; finished posts are kept and the rest wait for a later run. */
const MAX_WAIT_MS = 5 * 60_000;
/** Answers in a row without a single usable result before giving up (each one may cost quota). */
const MAX_USELESS = 8;
/** Refused batches split in one run to find the post at fault; a provider that refuses everything must not use up the quota. */
const MAX_REFUSAL_SPLITS = 30;
/** Requests in a row the server calls invalid before giving up. */
const MAX_REJECTED = 3;
const MAX_SKIPPED = 5_000;
const RERUN_TTL_MS = 7 * DAY_MS;

/**
 * Sort posts with AI. Every finished batch is saved at once and posts are
 * looked up again right before they are sent, so a run can stop at any point
 * (error, closed browser) and the next one carries on without repeating work.
 * One run at a time across all dashboard tabs: a second tab waits, then finds
 * the work done.
 *
 * Sending ends at once, waiting runs included, when AI is turned off, the key
 * or license is removed or replaced, or Stop is pressed, in this tab or another.
 * An automatic run also ends when automatic sorting is switched off.
 */
export async function runAiCategorization(opts: AiRunOptions = {}): Promise<AiProgress> {
  const settings = await getSettings();
  if (!aiReady(settings)) throw new AskError('app.aiSetup', undefined, 'config');
  const elsewhere = new AbortController();
  const forget = onWipe(() => elsewhere.abort());
  const before = aiStoppedUntil();
  const onStorage = (e: StorageEvent) => {
    if (e.key !== AI_RUN_KEY) return;
    const until = aiStoppedUntil();
    if (until !== null && until !== before) elsewhere.abort();
  };
  const tab = typeof window === 'undefined' ? undefined : window;
  tab?.addEventListener('storage', onStorage);
  const unwatchAuto = opts.auto
    ? settingsItem.watch((s) => {
        if (!mergeSettings(s).ai.autoRun) elsewhere.abort();
      })
    : undefined;
  const allowed = whileAiAllowed(settings, opts.signal ? AbortSignal.any([opts.signal, elsewhere.signal]) : elsewhere.signal);
  try {
    return await oneAtATime({ ...opts, signal: allowed.signal });
  } finally {
    allowed.end();
    unwatchAuto?.();
    forget();
    tab?.removeEventListener('storage', onStorage);
  }
}

type ActiveRun = AiRunOptions & { signal: AbortSignal };

async function oneAtATime(opts: ActiveRun): Promise<AiProgress> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return run(opts);
  let started = false;
  try {
    return await locks.request('twtdash:ai-run', { signal: opts.signal }, () => {
      started = true;
      return run(opts);
    });
  } catch (err) {
    if (!started && opts.signal.aborted) return { done: 0, total: 0, failed: 0, stopped: true };
    throw err;
  }
}

/** The categories on offer right now, always with a fallback. */
async function currentCategories(): Promise<AiCategoryInput[]> {
  const cats = await db.categories.toArray();
  const categories = toAiCategories(cats);
  if (!categories.some((c) => c.id === FALLBACK_CATEGORY_ID)) {
    const other = cats.find((c) => c.id === FALLBACK_CATEGORY_ID);
    if (other) categories.push({ id: other.id, name: other.name, description: other.description });
  }
  return categories;
}

async function run(opts: ActiveRun): Promise<AiProgress> {
  if (opts.signal.aborted) return { done: 0, total: 0, failed: 0, stopped: true };
  if (opts.auto) {
    // Stop may have been pressed in another tab while this run waited its turn.
    if (aiStoppedUntil() !== null) return { done: 0, total: 0, failed: 0 };
  } else resumeAutoAi();
  const settings = await getSettings();
  if (!aiReady(settings)) throw new AskError('app.aiSetup', undefined, 'config');
  // Automatic sorting may have been switched off while this run waited its turn.
  if (opts.auto && !settings.ai.autoRun) return { done: 0, total: 0, failed: 0 };
  const { model, summaries } = settings.ai;
  const provider = HAS_PRO && settings.ai.provider === 'pro' ? 'pro' : 'byok';
  if (!(await hasAiAccess(provider))) {
    if (opts.auto) return { done: 0, total: 0, failed: 0 };
    throw accessError(provider);
  }
  const setup = aiSetup(settings);
  const state = readLocal<AiRunState>(AI_RUN_KEY);
  const skip: AiRunState['skip'] = { ...state.skip };

  // "Re-run all" carries on where an unfinished one stopped, unless something that changes the answers was edited.
  const rerunSetup = fingerprint(JSON.stringify([provider, model, summaries, await currentCategories()]));
  let startedAt = Date.now();
  let rerun: AiRunState['rerun'] | undefined = state.rerun;
  if (opts.force && !opts.ids) {
    if (rerun?.setup === rerunSetup && rerun.at <= startedAt && startedAt - rerun.at < RERUN_TTL_MS) startedAt = rerun.at;
    else rerun = { at: startedAt, setup: rerunSetup };
  }
  let wiped = false;
  const forget = onWipe(() => (wiped = true));
  const saveState = (patch: Partial<AiRunState>) => {
    // The library was deleted during this run: its post ids must not come back.
    if (wiped) return;
    const entries = Object.entries(skip);
    const kept = entries.length > MAX_SKIPPED ? entries.sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_SKIPPED) : entries;
    writeLocal(AI_RUN_KEY, { ...state, rerun, skip: Object.fromEntries(kept), stoppedUntil: readLocal<AiRunState>(AI_RUN_KEY).stoppedUntil, ...patch });
  };
  saveState({});

  const redo = !!opts.force;
  const needsAi = (b: Bookmark | undefined): b is Bookmark => !!b && !b.partial && (redo ? !b.aiAt || b.aiAt < startedAt : !b.aiAt);

  let targets: Bookmark[];
  if (opts.ids) targets = (await db.bookmarks.bulkGet([...new Set(opts.ids)])).filter(needsAi);
  else targets = await db.bookmarks.filter(needsAi).toArray();
  if (opts.auto) targets = targets.filter(mayAutoSend(settings));
  if (!redo) {
    // Posts the AI already declined wait their turn, unless they are all that's left and someone pressed the button.
    const fresh = targets.filter((b) => !isSkipped(state, b.id, startedAt));
    if (fresh.length || opts.auto) targets = fresh;
  }
  targets.sort((a, b) => b.savedAt - a.savedAt);

  const progress: AiProgress = { done: 0, total: targets.length, failed: 0 };
  const report = () => opts.onProgress?.({ ...progress });
  report();

  const queue: string[][] = [];
  for (let i = 0; i < targets.length; i += AI_BATCH_SIZE) queue.push(targets.slice(i, i + AI_BATCH_SIZE).map((b) => b.id));

  /** Wakes a waiting worker when the user stops the run or the other worker hits a dead end. */
  const halt = new AbortController();
  const onStop = () => halt.abort();
  opts.signal.addEventListener('abort', onStop, { once: true });
  if (opts.signal.aborted) halt.abort();
  /** A "slow down" is meant for all of this user's requests, so both workers wait. */
  let pausedUntil = 0;
  let useless = 0;
  let rejected = 0;
  let refusalSplits = 0;

  const giveUp = (ids: string[]) => {
    const now = Date.now();
    for (const id of ids) {
      const times = Math.min((skip[id]?.[0] ?? 0) + 1, 6);
      skip[id] = [times, now + DAY_MS * 2 ** (times - 1)];
    }
    progress.failed += ids.length;
    saveState({});
    report();
  };

  const splitBatch = (ids: string[]) => {
    const mid = Math.ceil(ids.length / 2);
    queue.unshift(ids.slice(0, mid), ids.slice(mid));
  };

  const send = async (posts: Bookmark[]): Promise<AiResult[]> => {
    // Read for every batch: a run can take minutes, and categories may be edited or deleted meanwhile.
    const categories = await currentCategories();
    const tweets = posts.map(toAiTweet);
    const limit = (ms: number) => AbortSignal.any([opts.signal, AbortSignal.timeout(ms)]);
    if (HAS_PRO && provider === 'pro') return callPro(settings.license!, categories, tweets, summaries, limit(PRO_TIMEOUT_MS));
    return requestCategorization({ apiKey: settings.ai.apiKey.trim(), model, categories, tweets, summaries, signal: limit(BYOK_TIMEOUT_MS) }).then((r) => r.results);
  };

  const runBatch = async (ids: string[]): Promise<void> => {
    for (let attempt = 1; ; attempt++) {
      while (pausedUntil > Date.now()) await abortableSleep(pausedUntil - Date.now() + Math.random() * 1_000, halt.signal);
      if (halt.signal.aborted) return;
      // Look again right before sending: posts may be gone, or sorted already.
      const posts = (await db.bookmarks.bulkGet(ids)).filter(needsAi);
      if (attempt === 1) progress.total -= ids.length - posts.length;
      if (!posts.length || halt.signal.aborted) return;
      const sent = posts.map((b) => b.id);
      try {
        const results = await send(posts);
        const saved = await applyResults(results, startedAt, summaries);
        for (const id of saved) delete skip[id];
        progress.done += saved.length;
        rejected = 0;
        useless = saved.length ? 0 : useless + 1;
        const missing = sent.filter((id) => !saved.includes(id));
        if (missing.length) giveUp(missing);
        else report();
        if (useless >= MAX_USELESS) throw new AskError('app.aiUnreadable', undefined, 'other');
        return;
      } catch (err) {
        if (opts.signal.aborted) return;
        if (!(err instanceof AiCallError)) throw err;
        if (err.kind === 'refusal') {
          // Often one post is the reason: split the batch, so the others still get sorted.
          if (sent.length <= 1 || ++refusalSplits > MAX_REFUSAL_SPLITS) return giveUp(sent);
          return splitBatch(sent);
        }
        if (err.kind === 'truncated' || err.kind === 'invalid_output') {
          // Smaller open models occasionally garble a long batch: split it and try again.
          if (++useless >= MAX_USELESS) throw new AskError('app.aiUnreadable', undefined, 'other');
          if (sent.length <= 1) return giveUp(sent);
          return splitBatch(sent);
        }
        if (err.kind === 'http' && (err.status === 400 || err.status === 413 || err.status === 422)) {
          // Something in these posts, not the service: leave them and go on, unless everything is turned down.
          if (++rejected >= MAX_REJECTED) throw err;
          return giveUp(sent);
        }
        const { retry, afterMs = 0 } = aiRetryHint(err);
        if (!retry || attempt >= MAX_ATTEMPTS || afterMs > MAX_WAIT_MS || halt.signal.aborted) throw err;
        pausedUntil = Math.max(pausedUntil, Date.now() + backoffDelay(attempt, { baseMs: RETRY_BASE_MS, capMs: RETRY_CAP_MS, retryAfterMs: afterMs }));
      }
    }
  };

  let failure: { err: unknown } | undefined;
  const worker = async () => {
    try {
      for (let ids = queue.shift(); ids && !halt.signal.aborted; ids = queue.shift()) await runBatch(ids);
    } catch (err) {
      // The first failure ends the run. The other worker's request in flight still finishes and is saved.
      if (!opts.signal.aborted && !halt.signal.aborted) failure = { err };
      halt.abort();
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));
  opts.signal.removeEventListener('abort', onStop);
  forget();

  if (failure) {
    const err = toAskError(failure.err, model, provider) ?? new AskError('ask.error.generic', undefined, 'other');
    const failures = Math.min((state.failures ?? 0) + 1, 8);
    saveState({ failures, blockedSetup: setup, blockedUntil: Date.now() + cooldown(err, failures) });
    throw err;
  }
  if (opts.signal.aborted) return { ...progress, stopped: true };
  if (opts.force && !opts.ids) rerun = undefined;
  saveState({ failures: 0, blockedUntil: 0 });
  return progress;
}

/** How long automatic runs stay quiet after a failure. The "Sort now" button always works. */
function cooldown(err: AiError, failures: number): number {
  // Nothing changes until the user fixes the key, model or license (which lifts the pause at once).
  if (err.code === 'auth' || err.code === 'config' || err.code === 'license') return DAY_MS;
  const base = Math.min(6 * 3_600_000, 5 * 60_000 * 2 ** (failures - 1));
  return (err.retryAfterMs ?? 0) + base * (0.5 + Math.random() / 2);
}

/** Save one batch; returns the ids that were really stored. */
async function applyResults(results: AiResult[], startedAt: number, summaries: boolean): Promise<string[]> {
  if (!results.length) return [];
  const byId = new Map(results.map((r) => [r.id, r]));
  const saved: string[] = [];
  await db.transaction('rw', db.bookmarks, db.categories, async () => {
    // A category may have been deleted while the request was on its way.
    const known = new Set(await db.categories.toCollection().primaryKeys());
    const now = Math.max(Date.now(), startedAt);
    const updatedAt = await changeTime();
    await db.bookmarks
      .where('id')
      .anyOf([...byId.keys()])
      .modify((b) => {
        const r = byId.get(b.id)!;
        if (b.categorySource !== 'user' && known.has(r.category)) {
          b.category = r.category;
          b.categorySource = 'ai';
        }
        replaceAiTags(b, r.tags);
        // With summaries switched off none was asked for: keep the one the post has.
        if (summaries) b.summary = r.summary || undefined;
        b.aiAt = now;
        b.updatedAt = updatedAt;
        saved.push(b.id);
      });
  });
  return saved;
}
