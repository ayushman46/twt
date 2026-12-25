import { DEFAULT_CATEGORIES, FALLBACK_CATEGORY_ID, isKnownModel } from '@twtdash/shared';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { catName, t } from '@/i18n/core';
import { isLanguagePref } from '@/i18n/codes';
import { fmtDate } from './format';
import { db, defaultCategories, type Dismissed } from './db';
import { isFolderMark } from './dismissed';
import { computeFacets } from './facets';
import { invalidateCategories } from './ingest';
import { domainOf } from './parse';
import { DEFAULT_RECALL_PREFS, EMPTY_STATS, MAX_EASE, MAX_INTERVAL, MIN_EASE, normalizePrefs, recallPrefsItem, recallStatsItem, type RecallPrefs, type RecallStats } from './recall';
import { DEFAULT_SETTINGS, getSettings, settingsItem, updateSettings, type Settings } from './storage';
import type { Article, Author, Bookmark, Category, Collection, Facet, LinkCard, LinkRef, Media, Poll, QuotedTweet, RecallCard } from './types';

/* ------------------------------------------------------------------ */
/* Backup format                                                       */
/* ------------------------------------------------------------------ */

/** Preferences that travel in a backup. Never secrets: no NVIDIA key, no Pro license. */
export type BackupSettings = Partial<Pick<Settings, 'theme' | 'language' | 'defaultView' | 'density' | 'singleKeyShortcuts' | 'showSummaries' | 'showMetrics' | 'mirrorDeletions' | 'captureLikes' | 'toasts' | 'pageButton' | 'currency' | 'updateCheck'>> & {
  ai?: Partial<Pick<Settings['ai'], 'model' | 'summaries' | 'autoRun'>>;
};

export interface twtdashBackup {
  app: 'twtdash';
  version: 1;
  exportedAt: string;
  bookmarks: Bookmark[];
  collections: Collection[];
  categories: Category[];
  /** Recall progress for the posts in this file. */
  recall?: RecallCard[];
  /** Recall streaks and daily counts (full backups only). */
  recallStats?: RecallStats;
  recallPrefs?: RecallPrefs;
  /** Preferences without secrets (full backups only). */
  settings?: BackupSettings;
  /** Posts and X folders removed here but still on X, so a sync after a restore leaves them out (full backups only). */
  dismissed?: Dismissed[];
}

/** What a scoped export is about: names the file and titles the Markdown. */
export interface ExportContext {
  /** Collection, category, tag or view name, e.g. "Q4 campaigns". */
  name?: string;
  /** Collection description, shown under the Markdown title. */
  description?: string;
  /** Skip the "Exported N posts" toast. */
  silent?: boolean;
}

function download(filename: string, content: BlobPart, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const stamp = () => format(Date.now(), 'yyyy-MM-dd');

/** "Q4 campaigns — Diwali & wedding season" → "q4-campaigns-diwali-wedding-season". Keeps Indian scripts. */
export function slugify(name: string | undefined): string {
  if (!name) return '';
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
}

/** twtdash-<scope>-<date>.<ext>; the whole library is "all-bookmarks", an unnamed list "bookmarks". */
export function exportFileName(ext: string, ctx: ExportContext | undefined, whole: boolean, prefix = ''): string {
  const scope = slugify(ctx?.name) || (whole ? 'all-bookmarks' : 'bookmarks');
  return `twtdash-${prefix}${scope}-${stamp()}.${ext}`;
}

function done(count: number, ctx?: ExportContext) {
  if (!ctx?.silent) toast.success(t('export.done', { count }));
}

function backupSettings(s: Settings): BackupSettings {
  // An explicit allow-list, so a future secret field can never leak into a file.
  return {
    theme: s.theme,
    language: s.language,
    defaultView: s.defaultView,
    density: s.density,
    singleKeyShortcuts: s.singleKeyShortcuts,
    showSummaries: s.showSummaries,
    showMetrics: s.showMetrics,
    mirrorDeletions: s.mirrorDeletions,
    captureLikes: s.captureLikes,
    toasts: s.toasts,
    pageButton: s.pageButton,
    currency: s.currency,
    updateCheck: s.updateCheck,
    ai: { model: s.ai.model, summaries: s.ai.summaries, autoRun: s.ai.autoRun },
  };
}

export async function exportJson(list?: Bookmark[], ctx?: ExportContext) {
  const bookmarks = list ?? (await db.bookmarks.toArray());
  const ids = list ? new Set(list.map((b) => b.id)) : null;
  const recall = (await db.recall.toArray()).filter((c) => !ids || ids.has(c.id));
  const collections = await db.collections.toArray();
  const categories = await db.categories.toArray();
  // A selection may be sent to someone else: only the collections and custom categories these posts use.
  const usedCollections = new Set(bookmarks.flatMap((b) => b.collections));
  const usedCategories = new Set(bookmarks.map((b) => b.category));
  const rest: Omit<twtdashBackup, 'bookmarks'> = {
    app: 'twtdash',
    version: 1,
    exportedAt: new Date().toISOString(),
    collections: list ? collections.filter((c) => usedCollections.has(c.id)) : collections,
    categories: list ? categories.filter((c) => !c.builtin && usedCategories.has(c.id)) : categories,
    recall,
  };
  if (!list) {
    rest.recallStats = await recallStatsItem.getValue().catch(() => EMPTY_STATS);
    rest.recallPrefs = normalizePrefs(await recallPrefsItem.getValue().catch(() => null));
    rest.settings = backupSettings(await getSettings());
    rest.dismissed = await db.dismissed.toArray();
  }
  // Posts last: a copy that gets cut short then still holds the collections and categories they belong to.
  const backup: twtdashBackup = { ...rest, bookmarks };
  download(list ? exportFileName('json', ctx, false, 'backup-') : `twtdash-backup-${stamp()}.json`, JSON.stringify(backup, null, 2), 'application/json');
  done(bookmarks.length, ctx);
}

/* ------------------------------------------------------------------ */
/* Spreadsheet                                                         */
/* ------------------------------------------------------------------ */

/** Spreadsheet apps run text cells starting with these as formulas (CSV injection). */
const FORMULA_START = /^[=+\-@\t\r]/;

function csvCell(v: unknown): string {
  let s = v === undefined || v === null ? '' : String(v);
  // Post text, names and notes are attacker-controlled: a leading quote makes them inert text.
  if (typeof v === 'string' && FORMULA_START.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Local date and time, the way people type it: 2026-10-16 18:39. */
const localTime = (ms: number) => (Number.isFinite(ms) ? format(ms, 'yyyy-MM-dd HH:mm') : '');

/** Sample posts use pictures that ship with twtdash: their address means nothing in another app. */
const webImages = (b: Bookmark) => b.media.filter((m) => isWebUrl(m.url));

type Cleaner = (url: string) => string;

/** Shelf's link cleaning (drops utm_*, fbclid, si, ref…); loaded only when exporting. */
async function linkCleaner(): Promise<Cleaner> {
  try {
    const { canonicalizeUrl } = await import('./resources');
    return (url) => canonicalizeUrl(url) ?? url;
  } catch {
    return (url) => url;
  }
}

/** No post ID column: spreadsheets round 19-digit numbers, and the link already ends in the exact ID. */
export const CSV_COLUMNS = ['post', 'author', 'handle', 'link', 'posted', 'saved', 'category', 'tags', 'collections', 'note', 'summary', 'starred', 'read', 'archived', 'likes', 'reposts', 'replies', 'views', 'links', 'images'] as const;

export async function buildCsv(bookmarks: readonly Bookmark[]): Promise<string> {
  const cats = new Map((await db.categories.toArray()).map((c) => [c.id, catName(c)]));
  const cols = new Map((await db.collections.toArray()).map((c) => [c.id, c.name]));
  const clean = await linkCleaner();
  const yes = t('export.yes');
  const no = t('export.no');
  const flag = (v: 0 | 1 | undefined) => (v ? yes : no);
  const header = CSV_COLUMNS.map((c) => t(`export.col.${c}`));
  const rows = bookmarks.map((b) =>
    [
      b.text,
      b.author.name,
      // No leading "@": spreadsheets read a cell that starts with one as a formula.
      b.author.handle,
      b.url,
      localTime(b.createdAt),
      localTime(b.savedAt),
      cats.get(b.category) ?? b.category,
      b.tags.join(', '),
      b.collections.map((c) => cols.get(c) ?? c).join(', '),
      b.note,
      b.summary ?? '',
      flag(b.starred),
      flag(b.read),
      flag(b.archived),
      b.metrics.likes,
      b.metrics.retweets,
      b.metrics.replies,
      b.metrics.views,
      b.links.map((l) => clean(l.url)).join('\n'),
      webImages(b).map((m) => m.url).join('\n'),
    ]
      .map(csvCell)
      .join(','),
  );
  // BOM so Excel opens UTF-8 (Hindi, emoji) correctly.
  return '﻿' + [header.map(csvCell).join(','), ...rows].join('\r\n');
}

export async function exportCsv(list?: Bookmark[], ctx?: ExportContext) {
  const bookmarks = list ?? (await db.bookmarks.toArray());
  download(exportFileName('csv', ctx, !list), await buildCsv(bookmarks), 'text/csv;charset=utf-8');
  done(bookmarks.length, ctx);
}

/* ------------------------------------------------------------------ */
/* Markdown (Notion, Obsidian, any notes app)                          */
/* ------------------------------------------------------------------ */

/**
 * Quote a post: every line prefixed. A line that would turn into a heading, a nested quote or a
 * divider is escaped so it stays text; lists the author typed ("1. …", "- …") stay lists.
 */
function quote(s: string): string {
  return s
    .split(/\r?\n/)
    .map((line) => `> ${line.replace(/^(\s*)(#{1,6}(?=\s|$)|>|(?:[-=*_][ \t]*){3,}$)/, '$1\\$2')}`)
    .join('\n');
}

/** "16 Nov 2026" / "16 नवंबर 2026": the date the way the reader's language writes it. */
const postDate = (ms: number) => (Number.isFinite(ms) ? fmtDate(ms, { day: 'numeric', month: 'short', year: 'numeric' }) : '');

const altText = (s: string | undefined) => (s ?? '').replace(/[[\]\s]+/g, ' ').trim();
const mdTag = (tag: string) => `#${tag.trim().replace(/\s+/g, '-')}`;

interface MdLookups {
  cols: Map<string, string>;
  clean: Cleaner;
}

/** One post as Markdown blocks: author line, quote, images, links, note. */
function postBlocks(b: Bookmark, { cols, clean }: MdLookups, heading = '###'): string[] {
  const lines: string[] = [];
  lines.push(`${heading} ${b.author.name || b.author.handle} (@${b.author.handle}) · ${postDate(b.createdAt)}`, '');
  lines.push(quote(b.text || t('export.mediaPost')), '');
  const images = webImages(b);
  for (const m of images) lines.push(`![${altText(m.alt)}](${m.url})`);
  if (images.length) lines.push('');
  if (b.quoted) lines.push(`> **${t('export.quoting', { handle: b.quoted.author.handle })}** ${b.quoted.text.replace(/\r?\n/g, ' ')}`, '');
  if (b.summary) lines.push(`**${t('export.summary')}:** ${b.summary}`, '');
  const meta: string[] = [`[${t('export.openOnX')}](${b.url})`];
  if (b.tags.length) meta.push(b.tags.map(mdTag).join(' '));
  if (b.collections.length) meta.push(`${t('export.collections')}: ${b.collections.map((c) => cols.get(c) ?? c).join(', ')}`);
  lines.push(meta.join(' · '), '');
  const links = [...new Set(b.links.map((l) => clean(l.url)))];
  for (const l of links) lines.push(`- ${l}`);
  if (links.length) lines.push('');
  if (b.note.trim()) lines.push(`**${t('export.note')}:** ${b.note.trim().replace(/\r?\n/g, '  \n')}`, '');
  return lines;
}

export async function buildMarkdown(list: readonly Bookmark[], ctx?: ExportContext, now = Date.now()): Promise<string> {
  const bookmarks = [...list].sort((a, b) => b.savedAt - a.savedAt);
  const categories = (await db.categories.toArray()).sort((a, b) => a.order - b.order);
  const lookups: MdLookups = { cols: new Map((await db.collections.toArray()).map((c) => [c.id, c.name])), clean: await linkCleaner() };
  const lines: string[] = [`# ${ctx?.name?.trim() || t('export.mdTitle')}`, ''];
  if (ctx?.description?.trim()) lines.push(ctx.description.trim(), '');
  lines.push(`_${t('export.mdExported', { date: format(now, 'yyyy-MM-dd'), count: bookmarks.length })}_`, '');
  // Group by category; posts whose category no longer exists go with "Other".
  const known = new Set(categories.map((c) => c.id));
  const groupOf = (b: Bookmark) => (known.has(b.category) ? b.category : FALLBACK_CATEGORY_ID);
  const groups = new Map<string, Bookmark[]>();
  for (const b of bookmarks) {
    const g = groupOf(b);
    const group = groups.get(g);
    if (group) group.push(b);
    else groups.set(g, [b]);
  }
  const order = [...categories.map((c) => c.id), ...[...groups.keys()].filter((k) => !known.has(k))];
  for (const id of order) {
    const items = groups.get(id);
    if (!items?.length) continue;
    const cat = categories.find((c) => c.id === id);
    lines.push(`## ${cat ? catName(cat) : t('export.uncategorized')} (${items.length})`, '');
    for (const b of items) lines.push(...postBlocks(b, lookups), '---', '');
  }
  return lines.join('\n');
}

export async function exportMarkdown(list?: Bookmark[], ctx?: ExportContext) {
  const bookmarks = list ?? (await db.bookmarks.toArray());
  download(exportFileName('md', ctx, !list), await buildMarkdown(bookmarks, ctx), 'text/markdown;charset=utf-8');
  done(bookmarks.length, ctx);
}

/** The clipboard API first; where the browser refuses it (page not focused, an older browser), the classic copy command. */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    /* fall through to the copy command */
  }
  try {
    const back = document.activeElement as HTMLElement | null;
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.setAttribute('aria-hidden', 'true');
    area.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    back?.focus?.({ preventScroll: true });
    return ok;
  } catch {
    return false;
  }
}

/**
 * "Copy for Notion": the same Markdown, on the clipboard. Notion, Obsidian,
 * Google Docs (with Markdown paste) and most notes apps turn it into blocks.
 * Returns false (after a toast) when the clipboard is unavailable.
 */
export async function copyMarkdown(list?: Bookmark[], ctx?: ExportContext): Promise<boolean> {
  const bookmarks = list ?? (await db.bookmarks.toArray());
  const md = await buildMarkdown(bookmarks, ctx);
  if (!(await writeClipboard(md))) {
    if (!ctx?.silent) toast.error(t('export.copyFailed'));
    return false;
  }
  if (!ctx?.silent) toast.success(t('export.copied', { count: bookmarks.length }), { description: t('export.copiedHint') });
  return true;
}

/* ------------------------------------------------------------------ */
/* Obsidian vault (.zip, one note per post)                            */
/* ------------------------------------------------------------------ */

/** Obsidian tags: letters, numbers, "_", "-" and "/"; at least one non-digit. */
export function obsidianTag(tag: string): string | null {
  const s = tag
    .normalize('NFC')
    .trim()
    .replace(/^#+/, '')
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{M}\p{N}_\-/]/gu, '')
    .replace(/^\/+|\/+$/g, '');
  return s && !/^\d+$/.test(s) ? s : null;
}

/** A file name Obsidian, Windows and macOS all accept. */
function noteName(b: Bookmark): string {
  const words = (b.text || t('export.mediaPost'))
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[\\/:*?"<>|#^[\]\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 8)
    .join(' ')
    .slice(0, 60)
    .replace(/[^\p{L}\p{M}\p{N}]+$/u, '');
  return `${format(b.createdAt, 'yyyy-MM-dd')} @${b.author.handle.replace(/[^\w]/g, '')}${words ? ` ${words}` : ''}`;
}

const yamlStr = (s: string) => JSON.stringify(s);

function noteFor(b: Bookmark, cat: string, lookups: MdLookups): string {
  const tags = [...new Set(b.tags.map(obsidianTag).filter((x): x is string => !!x))];
  const collections = b.collections.map((c) => lookups.cols.get(c) ?? c);
  const front = [
    '---',
    `author: ${yamlStr(b.author.name || b.author.handle)}`,
    `handle: ${yamlStr(`@${b.author.handle}`)}`,
    `url: ${yamlStr(b.url)}`,
    `posted: ${format(b.createdAt, 'yyyy-MM-dd')}`,
    `saved: ${format(b.savedAt, 'yyyy-MM-dd')}`,
    `category: ${yamlStr(cat)}`,
    `tags: [${tags.map(yamlStr).join(', ')}]`,
    `collections: [${collections.map(yamlStr).join(', ')}]`,
    `starred: ${b.starred ? 'true' : 'false'}`,
    `read: ${b.read ? 'true' : 'false'}`,
    '---',
    '',
  ];
  return [...front, ...postBlocks(b, lookups, '#')].join('\n');
}

export async function buildVault(list: readonly Bookmark[], ctx?: ExportContext, now = Date.now()): Promise<Uint8Array> {
  const { zipStore } = await import('./zip');
  const categories = await db.categories.toArray();
  const cats = new Map(categories.map((c) => [c.id, catName(c)]));
  const lookups: MdLookups = { cols: new Map((await db.collections.toArray()).map((c) => [c.id, c.name])), clean: await linkCleaner() };
  const root = slugify(ctx?.name) ? `twtdash ${ctx!.name!.replace(/[\\/:*?"<>|]+/g, ' ').trim()}` : 'twtdash';
  const used = new Set<string>();
  const files: Array<{ name: string; data: string; mtime?: number }> = [];
  const index: string[] = [`# ${ctx?.name?.trim() || t('export.mdTitle')}`, ''];
  if (ctx?.description?.trim()) index.push(ctx.description.trim(), '');
  index.push(`_${t('export.mdExported', { date: format(now, 'yyyy-MM-dd'), count: list.length })}_`, '');
  for (const b of [...list].sort((a, z) => z.savedAt - a.savedAt)) {
    let name = noteName(b);
    if (used.has(name.toLowerCase())) name = `${name} ${b.id}`;
    used.add(name.toLowerCase());
    const cat = cats.get(b.category) ?? cats.get(FALLBACK_CATEGORY_ID) ?? b.category;
    files.push({ name: `${root}/${t('export.postsFolder')}/${name}.md`, data: noteFor(b, cat, lookups), mtime: b.savedAt });
    index.push(`- [[${name}]] · ${cat}`);
  }
  files.unshift({ name: `${root}/${t('export.indexNote')}.md`, data: index.join('\n') + '\n', mtime: now });
  return zipStore(files);
}

/** Obsidian-ready vault: one Markdown note per post with front-matter, plus an index note. */
export async function exportObsidian(list?: Bookmark[], ctx?: ExportContext) {
  const bookmarks = list ?? (await db.bookmarks.toArray());
  const zip = await buildVault(bookmarks, ctx);
  download(exportFileName('zip', ctx, !list, 'obsidian-'), zip as BlobPart, 'application/zip');
  done(bookmarks.length, ctx);
}

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

export interface ImportResult {
  /** Valid posts in the file. */
  bookmarks: number;
  /** Posts that were not in the library yet. */
  added: number;
  /** Posts that were already here and got merged. */
  updated: number;
  collections: number;
  /** Recall cards restored. */
  recall: number;
  /** Preferences were restored. */
  settings: boolean;
}

const PARTS = ['bookmarks', 'collections', 'categories', 'recall', 'dismissed'] as const;
/** What in a damaged file cannot be read. */
export type BackupDamage = Record<(typeof PARTS)[number], number> & {
  /** Links of the unreadable posts, where at least that survived. */
  links: string[];
  /** The end of the file is missing. */
  cut: boolean;
};

/** A damaged backup, refused with nothing changed. `restoreReadable` restores the rest of it. */
export class DamagedBackupError extends Error {
  constructor(
    message: string,
    /** Posts in the file that can be read. */
    readonly readable: number,
    readonly damage: BackupDamage,
    readonly restoreReadable: () => Promise<ImportResult>,
  ) {
    super(message);
  }
}

/** Messages meant for people: they are shown in a toast as they are. */
const notABackup = () => new Error(t('settings.importNotBackup'));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
type Guard = (v: unknown) => boolean;
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isCount = (v: unknown): v is number => isNum(v) && v >= 0 && Number.isInteger(v);
const isStrs = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);
/** A time `Date` can represent (every export formats dates). */
const isTime = (v: unknown): v is number => isNum(v) && Math.abs(v) <= 8.64e15;
const isFlag = (v: unknown): v is 0 | 1 => v === 0 || v === 1;
const isDay = (v: unknown): v is string => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => isStr(v) && (list as readonly string[]).includes(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const METRICS = ['likes', 'retweets', 'replies', 'quotes', 'views', 'bookmarks'] as const;

const isWebUrl = (v: unknown): v is string => isStr(v) && /^https?:\/\//i.test(v);
/** Links and pictures end up in `href` and `src`: nothing that runs or renders code (browsers ignore blanks inside a scheme). */
const isSafeUrl = (v: unknown): v is string => {
  if (!isStr(v)) return false;
  // eslint-disable-next-line no-control-regex
  const s = v.slice(0, 200).replace(/[\u0000-\u0020]+/g, '').toLowerCase();
  return !/^(javascript|vbscript|data|blob|file):/.test(s) || /^data:image\//.test(s);
};

/**
 * Two kinds of trouble in a file:
 *  - what a post copied from X can lose without losing anyone's work (a null
 *    picture, half a poll, a field older versions did not have) is repaired;
 *  - anything else of the wrong type is damage: the file is refused, unless the user asks for its readable rows.
 */
class Damaged extends Error {}
/** One shared instance: a hostile file can hold 50,000 bad rows, and a stack trace for each is slow. */
const DAMAGED = new Damaged();

/** A field that older versions may not have written: absent gives the default, a wrong type is damage. */
function field<T>(v: unknown, guard: (v: unknown) => v is T, fallback: T): T {
  if (v === undefined || v === null) return fallback;
  if (!guard(v)) throw DAMAGED;
  return v;
}

function need<T>(v: unknown, guard: (v: unknown) => v is T): T {
  if (!guard(v)) throw DAMAGED;
  return v;
}

const isId = (v: unknown): v is string => isStr(v) && v !== '';

/** Copy of a row without the optional fields that have the wrong type (or keys that could pollute a prototype). */
function tidy(row: Row, optional: Record<string, Guard>): Row {
  const out: Row = { ...row };
  for (const k of ['__proto__', 'constructor', 'prototype']) if (Object.hasOwn(out, k)) delete out[k];
  for (const [k, guard] of Object.entries(optional)) if (Object.hasOwn(out, k) && !guard(out[k])) delete out[k];
  return out;
}

const listOf = <T>(v: unknown, read: (x: unknown) => T | null): T[] => (Array.isArray(v) ? v.map(read).filter((x): x is T => x !== null) : []);

/** Read an embedded piece of a post, or give up on that piece alone. */
function attempt<T>(read: () => T): T | null {
  try {
    return read();
  } catch (e) {
    if (e instanceof Damaged) return null;
    throw e;
  }
}

function readAuthor(v: unknown): Author {
  const a = need(v, isRow);
  const handle = need(a.handle, isStr);
  return {
    ...tidy(a, { followers: isNum }),
    id: field(a.id, isStr, ''),
    handle,
    name: field(a.name, isStr, handle),
    avatar: field(a.avatar, isStr, ''),
    verified: field(a.verified, isBool, false),
  };
}

function readMedia(v: unknown): Media | null {
  if (!isRow(v) || !oneOf(v.type, ['photo', 'video', 'gif'] as const) || !isSafeUrl(v.url)) return null;
  return tidy(v, { width: isNum, height: isNum, alt: isStr, videoUrl: isSafeUrl, durationMs: isNum }) as Media;
}

function readLink(v: unknown): LinkRef | null {
  if (!isRow(v) || !isSafeUrl(v.url)) return null;
  return { ...tidy(v, {}), url: v.url, display: isStr(v.display) ? v.display : v.url, domain: isStr(v.domain) ? v.domain : domainOf(v.url) };
}

function readCard(v: unknown): LinkCard {
  const c = need(v, isRow);
  need(c.url, isSafeUrl);
  return tidy(c, { title: isStr, description: isStr, image: isSafeUrl, domain: isStr }) as LinkCard;
}

function readPoll(v: unknown): Poll {
  const p = need(v, isRow);
  const options = listOf(p.options, (o) => (isRow(o) && isStr(o.label) && isNum(o.votes) ? (tidy(o, {}) as Poll['options'][number]) : null));
  if (!options.length) throw DAMAGED;
  return { ...tidy(p, { endsAt: isTime }), options };
}

function readArticle(v: unknown): Article {
  const a = need(v, isRow);
  need(a.title, isStr);
  return tidy(a, { preview: isStr, cover: isSafeUrl }) as Article;
}

function readQuoted(v: unknown): QuotedTweet {
  const q = need(v, isRow);
  return { ...tidy(q, {}), id: need(q.id, isStr), url: need(q.url, isWebUrl), text: need(q.text, isStr), createdAt: need(q.createdAt, isTime), author: readAuthor(q.author), media: listOf(q.media, readMedia) };
}

const CATEGORY_SOURCES = ['rule', 'author', 'ai', 'user'] as const;

/** A post the library can show, search and export. */
function readBookmark(v: unknown): Bookmark {
  const b = need(v, isRow);
  const metrics = need(b.metrics, isRow);
  const savedAt = field(b.savedAt, isTime, field(b.createdAt, isTime, NaN));
  const strings = (x: unknown) => listOf(x, (s) => (isStr(s) ? s : null));
  const out = tidy(b, { replyTo: isStr, conversationId: isStr, sortIndex: isStr, summary: isStr, aiAt: isTime, partial: isBool, removedFromX: isTime, aiTags: isStrs });
  const embeds = { card: readCard, poll: readPoll, article: readArticle, quoted: readQuoted };
  for (const [k, read] of Object.entries(embeds)) {
    const piece = b[k] === undefined ? null : attempt<unknown>(() => read(b[k]));
    if (piece) out[k] = piece;
    else delete out[k];
  }
  const post = {
    ...out,
    id: need(b.id, isId),
    url: need(b.url, isWebUrl),
    text: need(b.text, isStr),
    lang: field(b.lang, isStr, 'und'),
    author: readAuthor(b.author),
    createdAt: field(b.createdAt, isTime, savedAt),
    savedAt: need(savedAt, isTime),
    capturedAt: field(b.capturedAt, isTime, savedAt),
    updatedAt: field(b.updatedAt, isTime, 0),
    metrics: { ...tidy(metrics, {}), ...Object.fromEntries(METRICS.map((k) => [k, field(metrics[k], isNum, 0)])) },
    media: listOf(b.media, readMedia),
    links: listOf(b.links, readLink),
    hashtags: strings(b.hashtags),
    mentions: strings(b.mentions),
    isReply: field(b.isReply, isBool, false),
    isNote: field(b.isNote, isBool, false),
    sources: field(b.sources, isStrs, ['bookmark']),
    category: field(b.category, isStr, FALLBACK_CATEGORY_ID),
    categorySource: oneOf(b.categorySource, CATEGORY_SOURCES) ? b.categorySource : 'rule',
    tags: field(b.tags, isStrs, []),
    collections: field(b.collections, isStrs, []),
    note: field(b.note, isStr, ''),
    starred: field(b.starred, isFlag, 0),
    read: field(b.read, isFlag, 0),
    archived: field(b.archived, isFlag, 0),
  } as Bookmark;
  post.facets = field(b.facets, isStrs, computeFacets(post)) as Facet[];
  return post;
}

function readCollection(v: unknown): Collection {
  const c = need(v, isRow);
  return {
    ...tidy(c, { icon: isStr, description: isStr, xFolderId: isId, xFolderName: isStr }),
    id: need(c.id, isId),
    name: need(c.name, isStr),
    emoji: field(c.emoji, isStr, ''),
    color: field(c.color, isStr, ''),
    createdAt: field(c.createdAt, isTime, 0),
    order: field(c.order, isNum, 0),
  };
}

function readCategory(v: unknown): Category {
  const c = need(v, isRow);
  const id = need(c.id, isId);
  return {
    ...tidy(c, {}),
    id,
    name: need(c.name, isStr),
    emoji: field(c.emoji, isStr, ''),
    color: field(c.color, isStr, ''),
    description: field(c.description, isStr, ''),
    keywords: field(c.keywords, isStr, ''),
    // Decided here, not by the file: a "built-in" category could never be deleted.
    builtin: DEFAULT_CATEGORIES.some((d) => d.id === id),
    enabled: field(c.enabled, isBool, true),
    order: field(c.order, isNum, 0),
  };
}

function readDismissed(v: unknown): Dismissed {
  const d = need(v, isRow);
  const id = need(d.id, isId);
  const sources = need(d.sources, isStrs).filter((s) => s === 'bookmark' || s === 'like');
  if (!sources.length && !isFolderMark(id)) throw DAMAGED;
  const out: Dismissed = { id, sources, at: need(d.at, isTime) };
  // Compared as a number to notice a post bookmarked again.
  if (isStr(d.sortIndex) && /^\d{1,40}$/.test(d.sortIndex)) out.sortIndex = d.sortIndex;
  return out;
}

const RECALL_STATES = ['new', 'learning', 'review', 'done'] as const;
const RATINGS = ['again', 'good', 'mastered', 'notUseful'] as const;

function readRecallCard(v: unknown): RecallCard {
  const c = need(v, isRow);
  if (!oneOf(c.state, RECALL_STATES)) throw DAMAGED;
  const card: RecallCard = {
    id: need(c.id, isId),
    due: need(c.due, isTime),
    interval: clamp(need(c.interval, isNum), 0, MAX_INTERVAL),
    ease: clamp(need(c.ease, isNum), MIN_EASE, MAX_EASE),
    reps: need(c.reps, isCount),
    lapses: need(c.lapses, isCount),
    state: c.state,
  };
  if (isTime(c.lastReviewedAt)) card.lastReviewedAt = c.lastReviewedAt;
  if (oneOf(c.lastRating, RATINGS)) card.lastRating = c.lastRating;
  if (isTime(c.firstReviewedAt)) card.firstReviewedAt = c.firstReviewedAt;
  if (isCount(c.reviews)) card.reviews = c.reviews;
  return card;
}

function readRecallStats(s: unknown): RecallStats | null {
  if (!isRow(s)) return null;
  const daily: Record<string, number> = {};
  if (isRow(s.daily)) for (const [k, v] of Object.entries(s.daily)) if (isDay(k) && isCount(v)) daily[k] = v;
  return {
    totalReviews: isCount(s.totalReviews) ? s.totalReviews : 0,
    longest: isCount(s.longest) ? s.longest : 0,
    activeDays: Array.isArray(s.activeDays) ? s.activeDays.filter(isDay) : [],
    restDays: Array.isArray(s.restDays) ? s.restDays.filter(isDay) : [],
    daily,
  };
}

/** Union of two histories: nothing earned on either device is lost, and re-importing changes nothing. */
export function mergeRecallStats(a: RecallStats, b: RecallStats): RecallStats {
  const activeDays = [...new Set([...a.activeDays, ...b.activeDays])].sort().slice(-1200);
  const active = new Set(activeDays);
  const restDays = [...new Set([...a.restDays, ...b.restDays])].filter((d) => !active.has(d)).sort().slice(-1200);
  const daily: Record<string, number> = { ...a.daily };
  for (const [k, v] of Object.entries(b.daily)) daily[k] = Math.max(daily[k] ?? 0, v);
  const keys = Object.keys(daily).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - 400))) delete daily[k];
  return { totalReviews: Math.max(a.totalReviews, b.totalReviews), longest: Math.max(a.longest, b.longest), activeDays, restDays, daily };
}

const THEMES = ['system', 'light', 'dark'] as const;
const VIEWS = ['grid', 'list', 'table', 'gallery'] as const;
const DENSITIES = ['comfortable', 'compact'] as const;
const CURRENCIES = ['auto', 'inr', 'usd'] as const;
const FLAGS = ['singleKeyShortcuts', 'showSummaries', 'showMetrics', 'mirrorDeletions', 'captureLikes', 'toasts', 'pageButton', 'updateCheck'] as const;

/** Only known, well-typed preferences; secrets in a file (key, license, AI mode) are ignored. */
function readSettings(s: unknown): { prefs: Partial<Omit<Settings, 'ai'>>; ai: Partial<Settings['ai']> } {
  const out: Partial<Omit<Settings, 'ai'>> = {};
  const ai: Partial<Settings['ai']> = {};
  if (!isRow(s)) return { prefs: out, ai };
  if (oneOf(s.theme, THEMES)) out.theme = s.theme;
  if (isLanguagePref(s.language)) out.language = s.language;
  if (oneOf(s.defaultView, VIEWS)) out.defaultView = s.defaultView;
  if (oneOf(s.density, DENSITIES)) out.density = s.density;
  if (oneOf(s.currency, CURRENCIES)) out.currency = s.currency;
  for (const k of FLAGS) if (isBool(s[k])) out[k] = s[k];
  if (isRow(s.ai)) {
    if (isStr(s.ai.model) && isKnownModel(s.ai.model)) ai.model = s.ai.model;
    if (isBool(s.ai.summaries)) ai.summaries = s.ai.summaries;
    if (isBool(s.ai.autoRun)) ai.autoRun = s.ai.autoRun;
  }
  return { prefs: out, ai };
}

/** Index just after the JSON value that starts at `i`, or -1 when the text ends first. */
function endOfValue(text: string, i: number): number {
  let depth = 0;
  for (; i < text.length; i++) {
    const c = text[i]!;
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      if (i >= text.length) return -1;
      if (!depth) return i + 1;
    } else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      if (!depth) return i; // the end of a number or word, and of what holds it
      if (!--depth) return i + 1;
    } else if (!depth && (c === ',' || /\s/.test(c))) return i;
  }
  return -1;
}

/**
 * A backup that is not valid JSON (cut short by a broken download, or with a few wrong bytes): every
 * top-level field, and every row of a list, that is still whole. Rows that are not become null.
 */
function salvage(text: string): { data: Row; cut: boolean } | null {
  const parse = (from: number, to: number): unknown => {
    try {
      return JSON.parse(text.slice(from, to));
    } catch {
      return null;
    }
  };
  const skip = (i: number) => {
    while (i < text.length && /[\s,]/.test(text[i]!)) i++;
    return i;
  };
  const data: Row = {};
  let i = skip(0);
  if (text[i] !== '{') return null;
  i++;
  const key = /"(\w{1,40})"\s*:\s*/y;
  for (;;) {
    i = skip(i);
    if (text[i] === '}') return { data, cut: false };
    key.lastIndex = i;
    const k = key.exec(text)?.[1];
    if (!k) return { data, cut: true };
    i = key.lastIndex;
    if (text[i] === '[') {
      const rows: unknown[] = [];
      data[k] = rows;
      for (i = skip(i + 1); text[i] !== ']'; i = skip(i)) {
        const end = endOfValue(text, i);
        if (end <= i) return { data, cut: true };
        rows.push(parse(i, end));
        i = end;
      }
      i++;
    } else {
      const end = endOfValue(text, i);
      if (end <= i) return { data, cut: true };
      data[k] = parse(i, end);
      i = end;
    }
  }
}

/** Every row of a list in the file, counting the ones that cannot be read. */
function readRows<T>(v: unknown, read: (x: unknown) => T): { rows: T[]; damaged: number } {
  if (v === undefined || v === null) return { rows: [], damaged: 0 };
  if (!Array.isArray(v)) return { rows: [], damaged: 1 };
  const rows = listOf(v, (x) => attempt(() => read(x)));
  return { rows, damaged: v.length - rows.length };
}

const newerThan = (a: number | undefined, b: number | undefined) => (a ?? -Infinity) > (b ?? -Infinity);
const uniq = (a: readonly string[], b: readonly string[] = []) => [...new Set([...a, ...b])];

/** Post content that comes from X (the rest of a row is the user's or ours). */
const X_FIELDS = ['url', 'text', 'lang', 'createdAt', 'author', 'media', 'links', 'hashtags', 'mentions', 'card', 'poll', 'quoted', 'article', 'metrics', 'isReply', 'replyTo', 'conversationId', 'isNote', 'facets', 'sortIndex', 'partial'] as const;

const CATEGORY_RANK: Record<Bookmark['categorySource'], number> = { rule: 0, author: 0, ai: 1, user: 2 };

/**
 * A post that is in both places. `updatedAt` alone cannot decide: every sync
 * bumps it, so a library synced just before a restore looks newer than the
 * backup while holding none of the user's work. `capturedAt` tells the two
 * apart: it is set once, so equal values mean this row is the backup's own
 * later self, and what it says (even "not starred") is the user's last word.
 */
function mergeBookmark(mine: Bookmark, theirs: Bookmark): Bookmark {
  const laterSelf = mine.capturedAt === theirs.capturedAt && mine.updatedAt >= theirs.updatedAt;
  const next: Bookmark = { ...mine };
  if (mine.partial && !theirs.partial) {
    const from = theirs as unknown as Row;
    const to = next as unknown as Row;
    for (const k of X_FIELDS) {
      if (from[k] === undefined) delete to[k];
      else to[k] = from[k];
    }
  }
  next.tags = uniq(mine.tags, theirs.tags);
  // A tag is the AI's only while neither side holds it as the user's own.
  const byUser = (b: Bookmark, tag: string) => b.tags.includes(tag) && !b.aiTags?.includes(tag);
  const aiTags = next.tags.filter((tag) => !byUser(mine, tag) && !byUser(theirs, tag));
  if (aiTags.length) next.aiTags = aiTags;
  else delete next.aiTags;
  next.collections = uniq(mine.collections, theirs.collections);
  if (!mine.note.trim() && theirs.note) next.note = theirs.note;
  if (!laterSelf) {
    for (const k of ['starred', 'read', 'archived'] as const) next[k] = mine[k] || theirs[k];
    // Un-bookmarked on X since: the backup must not claim it is still there.
    if (!mine.removedFromX) next.sources = uniq(mine.sources, theirs.sources) as Bookmark['sources'];
  }
  // A category picked by hand beats AI, AI beats the rules; a later re-sort of this same row stands.
  const resorted = laterSelf && theirs.categorySource === 'ai' && mine.category !== FALLBACK_CATEGORY_ID;
  if (CATEGORY_RANK[theirs.categorySource] > CATEGORY_RANK[mine.categorySource] && !resorted) {
    next.category = theirs.category;
    next.categorySource = theirs.categorySource;
  }
  if (theirs.summary && (!mine.summary || newerThan(theirs.aiAt, mine.aiAt))) next.summary = theirs.summary;
  if (newerThan(theirs.aiAt, mine.aiAt)) next.aiAt = theirs.aiAt;
  return next;
}

/** Fill empty fields only. */
function fillCollection(mine: Collection, theirs: Collection): Collection {
  const next = { ...mine };
  // A name X gave the folder is nobody's work; one the user gave it in the backup is.
  const renamed = !!theirs.xFolderName && theirs.name !== theirs.xFolderName;
  if (!mine.name.trim() || (renamed && mine.name === mine.xFolderName)) next.name = theirs.name;
  if (!mine.color) next.color = theirs.color;
  if (!mine.description && theirs.description) next.description = theirs.description;
  if (!mine.icon && !mine.emoji) {
    next.emoji = theirs.emoji;
    if (theirs.icon) next.icon = theirs.icon;
  }
  return next;
}

/**
 * Collections to write, and the ids posts must use instead of the file's. An X
 * bookmark folder is the same collection whatever its id: each install makes
 * up its own.
 */
function mergeCollections(mine: readonly Collection[], theirs: readonly Collection[]): { put: Collection[]; ids: Map<string, string> } {
  const all = new Map(mine.map((c) => [c.id, c]));
  const folders = new Map<string, string>();
  for (const c of mine) if (c.xFolderId && !folders.has(c.xFolderId)) folders.set(c.xFolderId, c.id);
  const ids = new Map<string, string>();
  const put = new Map<string, Collection>();
  for (const c of theirs) {
    const id = all.has(c.id) ? c.id : ((c.xFolderId && folders.get(c.xFolderId)) || c.id);
    if (id !== c.id) ids.set(c.id, id);
    const here = all.get(id);
    const next = here ? fillCollection(here, c) : c;
    if (c.xFolderId && !folders.has(c.xFolderId)) {
      folders.set(c.xFolderId, id);
      if (!next.xFolderId) next.xFolderId = c.xFolderId;
    }
    all.set(id, next);
    put.set(id, next);
  }
  return { put: [...put.values()], ids };
}

const byOrder = (a: Category, b: Category) => a.order - b.order;

/** The whole category list after a restore (rows are new objects only where something changed). */
function mergeCategories(mine: readonly Category[], theirs: readonly Category[]): Category[] {
  const defaults = new Map(defaultCategories().map((c) => [c.id, c]));
  const here = new Map(mine.map((c) => [c.id, c]));
  const file = new Map(theirs.map((c) => [c.id, c]));
  const merged = new Map(here);
  for (const c of file.values()) {
    const own = here.get(c.id);
    if (!own) {
      merged.set(c.id, c);
      continue;
    }
    const def = defaults.get(c.id);
    const next = { ...own };
    if (def) {
      // Built-ins are seeded on every install, so "already here" says nothing: only an edited field is the user's.
      if (own.name === def.name) next.name = c.name;
      if (!own.keywords) next.keywords = c.keywords;
      if (own.name === def.name && !own.keywords && own.enabled === def.enabled) next.enabled = c.enabled;
    } else {
      if (!own.keywords) next.keywords = c.keywords;
      if (!own.description) next.description = c.description;
    }
    merged.set(c.id, next);
  }

  // Order. The file's wins while this list is still in its original order; then only what is missing is slotted in.
  const isOther = (c: Category) => c.id === FALLBACK_CATEGORY_ID;
  const current = [...mine].sort(byOrder).filter((c) => !isOther(c));
  const rank = [...defaults.keys()];
  const seeded = rank.filter((id) => here.has(id) && id !== FALLBACK_CATEGORY_ID);
  const untouched = seeded.every((id, i) => current[i]?.id === id);
  const adopt = untouched && theirs.some((c) => c.builtin);
  const base = adopt ? [...file.values()].sort(byOrder) : [...mine].sort(byOrder);
  const listed = new Set(base.map((c) => c.id));
  const missing = [...merged.values()].filter((c) => !listed.has(c.id)).sort(byOrder);
  const place = (id: string) => merged.get(id)!;
  if (!missing.length) return base.map((c) => (adopt && place(c.id).order !== c.order ? { ...place(c.id), order: c.order } : place(c.id)));

  const list = base.filter((c) => !isOther(c)).map((c) => c.id);
  for (const c of missing) {
    if (isOther(c)) continue;
    let at = list.length;
    if (c.builtin) {
      // A built-in the file predates goes after the one it follows by default.
      const before = rank.slice(0, rank.indexOf(c.id)).reverse().find((id) => list.includes(id));
      at = before ? list.indexOf(before) + 1 : 0;
    }
    list.splice(at, 0, c.id);
  }
  if (merged.has(FALLBACK_CATEGORY_ID)) list.push(FALLBACK_CATEGORY_ID);
  return list.map((id, order) => (place(id).order === order ? place(id) : { ...place(id), order }));
}

/** Preferences from the file, only where this device still has the default. */
function settingsPatch(now: Settings, file: ReturnType<typeof readSettings>): ReturnType<typeof readSettings> {
  const pick = <T extends object>(from: T, cur: object, def: object): T =>
    Object.fromEntries(Object.entries(from).filter(([k, v]) => (cur as Row)[k] === (def as Row)[k] && v !== (def as Row)[k])) as T;
  return { prefs: pick(file.prefs, now, DEFAULT_SETTINGS), ai: pick(file.ai, now.ai, DEFAULT_SETTINGS.ai) };
}

/** Same data, whatever the key order; `undefined` counts as absent. */
const same = (a: object, b: object) => {
  const flat = (o: object) => JSON.stringify(Object.entries(o).filter(([, v]) => v !== undefined).sort(([x], [y]) => (x < y ? -1 : 1)));
  return flat(a) === flat(b);
};

/**
 * Restore a backup. Adds what is missing and fills in what is empty; it never
 * replaces newer work. A file with damaged rows is refused with a
 * DamagedBackupError, which can restore the readable ones; a write that fails
 * leaves everything as it was.
 */
export async function importJson(file: File, { skipDamaged = false } = {}): Promise<ImportResult> {
  const text = await file.text();
  let data: Row;
  let cut = false;
  try {
    data = JSON.parse(text);
  } catch {
    const saved = salvage(text);
    if (saved?.data.app !== 'twtdash') throw notABackup();
    ({ data, cut } = saved);
    data.bookmarks ??= [];
  }
  if (!isRow(data) || data.app !== 'twtdash' || !Array.isArray(data.bookmarks)) throw notABackup();
  const posts = readRows(data.bookmarks, readBookmark);
  if (!posts.rows.length && (cut || data.bookmarks.length)) throw new Error(t(cut ? 'settings.importCutEmpty' : 'settings.importUnreadable'));
  const cols = readRows(data.collections, readCollection);
  const cats = readRows(data.categories, readCategory);
  const recallRows = readRows(data.recall, readRecallCard);
  const removed = readRows(data.dismissed, readDismissed);
  const damage: BackupDamage = {
    bookmarks: posts.damaged,
    collections: cols.damaged,
    categories: cats.damaged,
    recall: recallRows.damaged,
    dismissed: removed.damaged,
    links: posts.damaged ? data.bookmarks.filter((b) => isRow(b) && isWebUrl(b.url) && !attempt(() => readBookmark(b))).map((b) => b.url as string) : [],
    cut,
  };
  const damaged = PARTS.reduce((n, k) => n + damage[k], 0);
  if ((damaged || cut) && !skipDamaged) {
    const message = cut ? t('settings.importCut') : t('settings.importDamaged', { count: damaged });
    throw new DamagedBackupError(message, posts.rows.length, damage, () => importJson(file, { skipDamaged: true }));
  }

  const theirStats = readRecallStats(data.recallStats);
  const theirPrefs = isRow(data.recallPrefs) ? normalizePrefs(data.recallPrefs) : null;
  const theirSettings = readSettings(data.settings);

  // Preferences and streaks live outside IndexedDB: written first, put back if the library can't be.
  const undo: Array<() => Promise<void>> = [];
  try {
    if (theirStats) {
      const was = await recallStatsItem.getValue();
      undo.push(() => recallStatsItem.setValue(was));
      await recallStatsItem.setValue(mergeRecallStats(readRecallStats(was) ?? EMPTY_STATS, theirStats));
    }
    if (theirPrefs) {
      const was = await recallPrefsItem.getValue();
      const mine = normalizePrefs(was);
      undo.push(() => recallPrefsItem.setValue(was));
      await recallPrefsItem.setValue({
        cardsPerDay: mine.cardsPerDay === DEFAULT_RECALL_PREFS.cardsPerDay ? theirPrefs.cardsPerDay : mine.cardsPerDay,
        categories: mine.categories.length ? mine.categories : theirPrefs.categories,
      });
    }
    const patch = settingsPatch(await getSettings(), theirSettings);
    const settings = Object.keys(patch.prefs).length + Object.keys(patch.ai).length > 0;
    if (settings) {
      const was = await settingsItem.getValue();
      undo.push(() => settingsItem.setValue(was));
      await updateSettings((s) => ({ ...patch.prefs, ai: { ...s.ai, ...patch.ai } }));
    }
    const library = await writeLibrary(posts.rows, cols.rows, cats.rows, recallRows.rows, removed.rows);
    invalidateCategories();
    return { ...library, settings };
  } catch (cause) {
    for (const back of undo.reverse()) await back().catch(() => undefined);
    throw new Error(t('common.importFailed'), { cause });
  }
}

function writeLibrary(posts: Bookmark[], collections: Collection[], categories: Category[], cards: RecallCard[], removed: Dismissed[]): Promise<Omit<ImportResult, 'settings'>> {
  return db.transaction('rw', [db.bookmarks, db.collections, db.categories, db.recall, db.dismissed], async () => {
    const cols = mergeCollections(await db.collections.toArray(), collections);
    await db.collections.bulkPut(cols.put);

    // The same post twice in a file is one post.
    const incoming = new Map<string, Bookmark>();
    for (const b of posts) {
      const post = cols.ids.size ? { ...b, collections: uniq(b.collections.map((c) => cols.ids.get(c) ?? c)) } : b;
      const twin = incoming.get(b.id);
      incoming.set(b.id, !twin ? post : post.updatedAt > twin.updatedAt ? mergeBookmark(post, twin) : mergeBookmark(twin, post));
    }
    const existing = new Map((await db.bookmarks.bulkGet([...incoming.keys()])).filter((b): b is Bookmark => !!b).map((b) => [b.id, b]));
    // Stamped so open screens pick the rows up; rows the backup doesn't change are not touched.
    const now = Date.now();
    const put: Bookmark[] = [];
    for (const b of incoming.values()) {
      const mine = existing.get(b.id);
      const next = mine ? mergeBookmark(mine, b) : b;
      if (!mine || !same(next, mine)) put.push({ ...next, updatedAt: now });
    }
    if (categories.length) await db.categories.bulkPut(mergeCategories(await db.categories.toArray(), categories));
    // A collection or category that could not be read must not leave posts pointing at nothing.
    const knownCols = new Set((await db.collections.toCollection().primaryKeys()) as string[]);
    const knownCats = new Set((await db.categories.toCollection().primaryKeys()) as string[]);
    for (const b of put) {
      if (b.collections.some((c) => !knownCols.has(c))) b.collections = b.collections.filter((c) => knownCols.has(c));
      if (knownCats.size && !knownCats.has(b.category)) Object.assign(b, { category: FALLBACK_CATEGORY_ID, categorySource: 'rule' });
    }
    await db.bookmarks.bulkPut(put);

    if (removed.length) {
      // Posts in the library win: whoever restores or saves a post wants it.
      const ids = removed.map((d) => d.id);
      const [here, known] = await Promise.all([db.bookmarks.bulkGet(ids), db.dismissed.bulkGet(ids)]);
      await db.dismissed.bulkPut(removed.filter((_, i) => !here[i] && !known[i]));
    }

    let recall = 0;
    if (cards.length) {
      // Only cards for posts that exist; keep whichever side was reviewed more recently.
      const ids = [...new Set(cards.map((c) => c.id))];
      const inLibrary = new Set((await db.bookmarks.where('id').anyOf(ids).primaryKeys()) as string[]);
      const mine = new Map((await db.recall.bulkGet(ids)).filter((c): c is RecallCard => !!c).map((c) => [c.id, c]));
      const take = cards.filter((c) => inLibrary.has(c.id) && (!mine.has(c.id) || newerThan(c.lastReviewedAt, mine.get(c.id)!.lastReviewedAt)));
      await db.recall.bulkPut(take);
      recall = take.length;
    }
    return { bookmarks: incoming.size, added: incoming.size - existing.size, updated: existing.size, collections: cols.put.length, recall };
  });
}
