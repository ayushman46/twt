/**
 * What went wrong in a sync, for people to send to twtdash when X has changed something. It is made of names that X's
 * programmers gave, counts, versions and the kind of page: no post, no person, no address, no number that belongs to anyone.
 * Always English: the developer reads it. Pure.
 */
import type { Source, SyncReason } from './types';
import { isShapeLine, safeName } from './x-shape';

export interface ReportFacts {
  version: string;
  /** "Chrome 142": the browser and its main version, nothing more. */
  browser: string;
  site: 'classic' | 'rebuilt' | 'unknown';
  /** From routePattern (lib/x-route). */
  place: string;
  source: Source;
  mode: 'quick' | 'full';
  status: string;
  reason?: SyncReason;
  firstPage: 'read' | 'in the page' | 'missing' | 'none';
  pages: number;
  entries: number;
  read: number;
  unread: number;
  /** Pages that came and could not be read or stored at all. */
  failedPages: number;
  requests: Array<{ op: string; status: number; list?: string; embedded?: boolean }>;
  shape: string[];
}

export function browserName(ua: string): string {
  const m = /\b(Firefox|Edg|OPR|Chrome)\/(\d{1,4})/.exec(ua.replace(/Chrome\/\S+(?=.*(?:Edg|OPR)\/)/, ''));
  return m ? `${{ Edg: 'Edge', OPR: 'Opera' }[m[1]!] ?? m[1]} ${m[2]}` : 'unknown';
}

export function syncReport(f: ReportFacts): string {
  const lines = [
    'twtdash sync report',
    `Version: ${/^[\d.]{1,20}$/.test(f.version) ? f.version : 'unknown'}`,
    `Browser: ${f.browser}`,
    `X: ${f.site} site, page ${f.place}`,
    `Sync: ${f.source === 'like' ? 'likes' : 'bookmarks'}, ${f.mode}, ${f.status}${f.reason ? ` (${f.reason})` : ''}`,
    `First page: ${f.firstPage}`,
    `Pages: ${f.pages}, of which failed: ${f.failedPages}`,
    `Entries: ${f.entries}, posts read: ${f.read}, posts not read: ${f.unread}`,
  ];
  if (f.requests.length) lines.push('', 'Requests of the page:', ...f.requests.slice(0, 60).map((r) => `${safeName(r.op)}: ${r.status}${r.list ? `, ${r.list} list` : ''}${r.embedded ? ', in the page' : ''}`));
  const shape = f.shape.filter(isShapeLine);
  if (shape.length) lines.push('', 'Fields of an answer with posts that could not be read:', ...shape);
  return lines.join('\n');
}

const MAX_REPORT = 40_000;
/** A report that came through a page of X: only one that looks like ours is kept. */
export function readReport(v: unknown): string | undefined {
  if (typeof v !== 'string' || v.length > MAX_REPORT || !v.startsWith('twtdash sync report\n')) return undefined;
  return /https?:\/\/|[@"']|\d{5}/.test(v) ? undefined : v;
}
