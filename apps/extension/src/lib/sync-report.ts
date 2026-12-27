/**
 * How a sync went, for people to send to twtdash when it went wrong or its numbers look wrong. It is made of names that X's
 * programmers gave, counts, versions and the kind of page: no post, no person, no address, no number that belongs to anyone.
 * Always English: the developer reads it. Pure.
 */
import type { Source, SyncReason } from './types';
import { isShapeLine, safeName } from './x-shape';

export interface ReportFacts {
  version: string;
  /** "Chrome 142": the browser and its main version, nothing more. */
  browser: string;
  site?: 'classic' | 'rebuilt' | 'unknown';
  /** From routePattern (lib/x-route). */
  place?: string;
  /** The language X's page says it is in. */
  language?: string;
  source: Source;
  mode: 'quick' | 'full';
  status: string;
  reason?: SyncReason;
  /** Missing, with all about pages below, when no page of X could tell. */
  firstPage?: 'read' | 'in the page' | 'missing' | 'none';
  pages?: number;
  entries?: number;
  read: number;
  unread: number;
  added?: number;
  /** Left out because the user had removed them from twtdash. */
  skipped?: number;
  /** Entries of posts that X no longer shows. */
  gone?: number;
  /** Pages that came and could not be read or stored at all. */
  failedPages?: number;
  /** Pages that came a second time. */
  again?: number;
  /** Posts on each page, in order. */
  sizes?: number[];
  /** Pages X asked for and never got. */
  unanswered?: number;
  /** By what the end was known. */
  end?: string;
  seconds?: number;
  /** Times it waited before trying again; of these, because X limited us. */
  waits?: number;
  limits?: number;
  covered?: boolean;
  offline?: boolean;
  requests?: Array<{ op: string; status: number; list?: string; embedded?: boolean }>;
  shape?: string[];
}

export function browserName(ua: string): string {
  const m = /\b(Firefox|Edg|OPR|Chrome)\/(\d{1,4})/.exec(ua.replace(/Chrome\/\S+(?=.*(?:Edg|OPR)\/)/, ''));
  return m ? `${{ Edg: 'Edge', OPR: 'Opera' }[m[1]!] ?? m[1]} ${m[2]}` : 'unknown';
}

const MAX_REPORT = 40_000;

/** 12,000: with no run of digits as long as in an account number (see readReport). */
const num = (n: number): string => String(Math.round(n)).replace(/\B(?=(?:\d{3})+$)/g, ',');
/** "3x20, 17, 0" */
function sizesText(sizes: number[]): string {
  const runs: Array<[size: number, times: number]> = [];
  for (const s of sizes) {
    const last = runs.at(-1);
    if (last?.[0] === s) last[1]++;
    else runs.push([s, 1]);
  }
  const text = runs.map(([s, n]) => (n > 1 ? `${num(n)}x${s}` : String(s)));
  return text.length > 60 ? [...text.slice(0, 30), '...', ...text.slice(-30)].join(', ') : text.join(', ');
}

export function syncReport(f: ReportFacts): string {
  const lines = [
    'twtdash sync report',
    `Version: ${/^[\d.]{1,20}$/.test(f.version) ? f.version : 'unknown'}`,
    `Browser: ${f.browser}`,
    ...(f.site ? [`X: ${f.site} site, page ${f.place}${/^[a-z]{2,3}(?:-[A-Za-z]{2,4})?$/.test(f.language ?? '') ? `, in ${f.language}` : ''}`] : []),
    `Sync: ${f.source === 'like' ? 'likes' : 'bookmarks'}, ${f.mode}, ${f.status}${f.reason ? ` (${f.reason})` : ''}`,
    ...(f.firstPage ? [`First page: ${f.firstPage}`, `Pages: ${num(f.pages ?? 0)}, of which failed: ${num(f.failedPages ?? 0)}, came twice: ${num(f.again ?? 0)}, never came: ${num(f.unanswered ?? 0)}`] : ['Pages: not known, the X page could not tell']),
    `${f.entries === undefined ? '' : `Entries: ${num(f.entries)}, `}posts read: ${num(f.read)}, posts not read: ${num(f.unread)}`,
    `New: ${num(f.added ?? 0)}, removed by you before and left out: ${num(f.skipped ?? 0)}${f.gone === undefined ? '' : `, no longer shown by X: ${num(f.gone)}`}`,
  ];
  if (f.sizes?.length) lines.push(`Posts on each page: ${sizesText(f.sizes)}`);
  if (f.end) lines.push(`End known by: ${f.end}`);
  if (f.seconds !== undefined) lines.push(`Took: ${num(f.seconds)} s${f.waits === undefined ? '' : `, waits: ${f.waits}, of which X limited: ${f.limits ?? 0}`}`);
  if (f.covered) lines.push('Something of X lay over the list');
  if (f.offline) lines.push('There was no network for a time');
  if (f.requests?.length) lines.push('', 'Requests of the page:', ...f.requests.slice(0, 60).map((r) => `${safeName(r.op)}: ${r.status}${r.list ? `, ${r.list} list` : ''}${r.embedded ? ', in the page' : ''}`));
  const shape = (f.shape ?? []).filter(isShapeLine);
  if (shape.length) {
    lines.push('', 'Fields of an answer with posts that could not be read:');
    // As many as fit: one that is too long would not be kept at all.
    let room = MAX_REPORT - 1000 - lines.join('\n').length;
    for (const line of shape) if ((room -= line.length + 1) > 0) lines.push(line);
  }
  return lines.join('\n');
}

/** A report that came through a page of X: only one that looks like ours is kept. */
export function readReport(v: unknown): string | undefined {
  if (typeof v !== 'string' || v.length > MAX_REPORT || !v.startsWith('twtdash sync report\n')) return undefined;
  return /https?:\/\/|[@"']|\d{5}/.test(v) ? undefined : v;
}
