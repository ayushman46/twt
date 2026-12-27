/**
 * "Look up authors" on the Shelf: asks Crossref and DataCite, the two registries of papers, about the DOIs of the links the
 * person chose. Runs only when they press that button. A request has the DOI in its address and nothing else of ours:
 * no name, no email address, no cookies, not which page. What the browser adds to any request goes too: its name and
 * languages, and an Origin with the id of this extension.
 *
 * The answers stay in this browser (db.papers), "nothing found" too for a month, so a paper is not asked for twice.
 * They go with "Delete everything". They are not in a backup: anyone can ask for them again, the file would say which
 * papers were looked up, and a backup from someone else must not be able to put authors under a paper.
 */
import { db } from './db';
import { isArxivDoi, paperDoi, readCrossref, readDatacite, type PaperFacts } from './paper-facts';
import type { Resource } from './resources';
import { onWipe } from './wipe-signal';
import { wipedAtItem } from './wiped-at';

const CROSSREF = 'https://api.crossref.org/works/';
const DATACITE = 'https://api.datacite.org/dois/';

/** Crossref allows five requests a second. */
export const GAP_MS = 300;
const AT_ONCE = 2;
const TIMEOUT_MS = 15_000;
/** The largest answers are lists of thousands of authors with their addresses. */
const MAX_BYTES = 12_000_000;
/** A paper may be registered later than it is shared. */
const ASK_AGAIN_MS = 30 * 86_400_000;
/** So many in a row that did not come through: there is no use in going on. */
const GIVE_UP = 4;

export interface LookupResult {
  /** Papers that were not answered for: offline, too slow, refused, or never asked. */
  failed: number;
  cancelled: boolean;
  /** It ended because an answer could not be stored: mostly a full disk. */
  notKept?: true;
}

/** The DOIs of these links, each once. */
export const doisOf = (links: ReadonlyArray<Pick<Resource, 'subtype' | 'id'>>): string[] => [...new Set(links.flatMap((r) => paperDoi(r) ?? []))];

/** What is remembered of these papers. */
export async function knownPapers(dois: readonly string[]): Promise<Map<string, PaperFacts>> {
  const rows = await db.papers.bulkGet([...dois]);
  return new Map(rows.flatMap((p) => (p ? [[p.id, p] as const] : [])));
}

/** All that is remembered: the keys of citations are made of it (shelf-cite.ts), so that a paper has the same one in every file. */
export const allPapers = async (): Promise<Map<string, PaperFacts>> => new Map((await db.papers.toArray()).map((p) => [p.id, p]));

/** Not asked for yet, or nothing was found and that is a while ago. */
export const toAsk = (dois: readonly string[], known: ReadonlyMap<string, PaperFacts>, now = Date.now()) =>
  dois.filter((id) => {
    const p = known.get(id);
    return !p || (!p.authors.length && now - p.at > ASK_AGAIN_MS);
  });

/** The slash after the prefix stays; everything else that means something in an address is escaped. */
const inPath = (doi: string) => {
  const at = doi.indexOf('/') + 1;
  return doi.slice(0, at) + encodeURIComponent(doi.slice(at));
};

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done, stop) => {
    if (signal.aborted) return stop(signal.reason as Error);
    const end = () => {
      clearTimeout(timer);
      stop(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', end);
      done();
    }, ms);
    signal.addEventListener('abort', end, { once: true });
  });

/** When the next request may start (performance.now: nobody can set that clock), and the requests waiting for it, one behind the other. */
let next = 0;
let line: Promise<unknown> = Promise.resolve();
function turn(signal: AbortSignal): Promise<void> {
  const mine = line.then(async () => {
    signal.throwIfAborted();
    // Counted from when the last one really started: a late timer must not bring two close together.
    for (let wait; (wait = next - performance.now()) > 0; ) await pause(wait, signal);
    next = performance.now() + GAP_MS;
  });
  line = mine.catch(() => undefined);
  return mine;
}

async function readJson(res: Response): Promise<unknown> {
  const reader = res.body?.getReader();
  if (!reader) throw new Error('an empty answer');
  const parts: Uint8Array[] = [];
  for (let size = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BYTES) {
      void reader.cancel().catch(() => undefined);
      throw new Error('an answer that is too long');
    }
    parts.push(value);
  }
  return JSON.parse(await new Blob(parts as BlobPart[]).text()) as unknown;
}

/** The answer, or null when the service does not know the paper. Throws when it could not be asked, or what came back is no answer. */
async function ask(url: string, signal: AbortSignal): Promise<unknown> {
  for (let again = false; ; again = true) {
    await turn(signal);
    const res = await fetch(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      // Not in the browser's cache either: "Delete everything" could not remove it there.
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
    });
    if (res.ok) return readJson(res);
    void res.body?.cancel().catch(() => undefined);
    if (res.status === 429 && !again) {
      // Too fast for them: everyone waits.
      const wait = Number(res.headers.get('retry-after'));
      next = Math.max(next, performance.now() + Math.min(wait > 0 ? wait * 1000 : 2000, 10_000));
      continue;
    }
    if (res.status === 404 || res.status === 410 || res.status === 400) return null;
    throw new Error(`HTTP ${res.status}`);
  }
}

async function lookUpOne(id: string, signal: AbortSignal): Promise<PaperFacts> {
  let facts: PaperFacts | undefined;
  if (!isArxivDoi(id)) facts = readCrossref(await ask(CROSSREF + inPath(id), signal), id, Date.now());
  // arXiv registers with DataCite, as do most places for data and software.
  facts ??= readDatacite(await ask(DATACITE + inPath(id), signal), id, Date.now());
  return facts ?? { id, at: Date.now(), authors: [], kind: 'other' };
}

/** Asks for these papers, and remembers each answer as it comes: what was found before a cancel stays. */
export async function lookUpPapers(dois: readonly string[], { signal, onProgress }: { signal: AbortSignal; onProgress?: (done: number, total: number) => void }): Promise<LookupResult> {
  const wiped = new AbortController();
  const offWipe = onWipe(() => wiped.abort());
  const giveUp = new AbortController();
  const stop = AbortSignal.any([signal, wiped.signal, giveUp.signal]);
  const started = Date.now();
  let answered = 0;
  let total = dois.length;
  let notKept = false;
  // After a cancel the window has moved on: a late word would bring the progress bar back.
  const say = (done: number) => void (stop.aborted || onProgress?.(done, total));

  const run = async () => {
    // Another tab may have asked for some of them meanwhile.
    const queue = toAsk(dois, await knownPapers(dois));
    total = queue.length;
    say(0);
    let missed = 0;
    let done = 0;
    const work = async () => {
      for (let id = queue.shift(); id && !stop.aborted; id = queue.shift()) {
        try {
          const facts = await lookUpOne(id, stop);
          if (stop.aborted) return;
          try {
            await db.papers.put(facts);
          } catch (err) {
            // The next ones would be asked for in vain.
            notKept = true;
            giveUp.abort();
            throw err;
          }
          // The library was deleted while this was on its way.
          if (wiped.signal.aborted || (await wipedAtItem.getValue().catch(() => 0)) >= started) {
            await db.papers.delete(id);
            wiped.abort();
            return;
          }
          answered++;
          missed = 0;
        } catch (err) {
          if (stop.aborted && !notKept) return;
          console.warn('[twtdash] a paper was not looked up', err instanceof Error ? err.message : err);
          if (++missed >= GIVE_UP) return giveUp.abort();
        }
        say(++done);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, work));
  };

  try {
    // One lookup at a time in all tabs, so that together they stay below the limit too.
    if (globalThis.navigator?.locks) await navigator.locks.request('twtdash:papers', { signal: stop }, run);
    else await run();
  } catch (err) {
    if (!stop.aborted) throw err;
  } finally {
    offWipe();
  }
  return { failed: total - answered, cancelled: signal.aborted || wiped.signal.aborted, ...(notKept ? { notKept } : {}) };
}
