import { FALLBACK_CATEGORY_ID, isKnownModel } from '@twtdash/shared';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { catName, t } from '@/i18n/core';
import { isLanguagePref } from '@/i18n/codes';
import { fmtDate } from './format';
import { db } from './db';
import { EMPTY_STATS, MAX_EASE, MAX_INTERVAL, MIN_EASE, normalizePrefs, recallPrefsItem, recallStatsItem, type RecallPrefs, type RecallStats } from './recall';
import { getSettings, updateSettings, type Settings } from './storage';
import type { Bookmark, Category, Collection, RecallCard } from './types';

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
  const backup: twtdashBackup = {
    app: 'twtdash',
    version: 1,
    exportedAt: new Date().toISOString(),
    bookmarks,
    collections: await db.collections.toArray(),
    categories: await db.categories.toArray(),
    recall,
  };
  if (!list) {
    backup.recallStats = await recallStatsItem.getValue().catch(() => EMPTY_STATS);
    backup.recallPrefs = normalizePrefs(await recallPrefsItem.getValue().catch(() => null));
    backup.settings = backupSettings(await getSettings());
  }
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

export const CSV_COLUMNS = ['post', 'author', 'handle', 'link', 'posted', 'saved', 'category', 'tags', 'collections', 'note', 'summary', 'starred', 'read', 'archived', 'likes', 'reposts', 'replies', 'views', 'links', 'images', 'id'] as const;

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
      b.media.map((m) => m.url).join('\n'),
      b.id,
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
  for (const m of b.media) if (m.url) lines.push(`![${altText(m.alt)}](${m.url})`);
  if (b.media.some((m) => m.url)) lines.push('');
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
    groups.set(g, [...(groups.get(g) ?? []), b]);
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

/** Messages meant for people: they are shown in a toast as they are. */
const notABackup = () => new Error(t('settings.importNotBackup'));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;
const isRow = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isCount = (v: unknown): v is number => isNum(v) && v >= 0 && Number.isInteger(v);
const isStrs = (v: unknown) => Array.isArray(v) && v.every(isStr);
/** A time `Date` can represent (every export formats dates). */
const isTime = (v: unknown): v is number => isNum(v) && Math.abs(v) <= 8.64e15;
const isFlag = (v: unknown) => v === 0 || v === 1;
const isDay = (v: unknown): v is string => isStr(v) && /^\d{4}-\d{2}-\d{2}$/.test(v);
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => isStr(v) && (list as readonly string[]).includes(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const METRICS = ['likes', 'retweets', 'replies', 'quotes', 'views', 'bookmarks'];

/** Rows the library can show, search and export; anything else in a file is skipped. */
function isBookmark(b: unknown): b is Bookmark {
  return (
    isRow(b) &&
    isStr(b.id) &&
    b.id !== '' &&
    isStr(b.url) &&
    isStr(b.text) &&
    isStr(b.note) &&
    isStr(b.category) &&
    isRow(b.author) &&
    isStr(b.author.handle) &&
    isStr(b.author.name) &&
    isRow(b.metrics) &&
    METRICS.every((k) => isNum(b.metrics[k])) &&
    isTime(b.createdAt) &&
    isTime(b.savedAt) &&
    Array.isArray(b.media) &&
    Array.isArray(b.links) &&
    isStrs(b.tags) &&
    isStrs(b.collections) &&
    isStrs(b.sources) &&
    isStrs(b.facets) &&
    isFlag(b.starred) &&
    isFlag(b.read) &&
    isFlag(b.archived)
  );
}

const isCollection = (c: unknown): c is Collection => isRow(c) && isStr(c.id) && c.id !== '' && isStr(c.name) && isNum(c.order);
const isCategory = (c: unknown): c is Category => isCollection(c) && isStr((c as Row).keywords);

const RECALL_STATES = ['new', 'learning', 'review', 'done'] as const;
const RATINGS = ['again', 'good', 'mastered', 'notUseful'] as const;

/** A fresh, clean Recall card from a file row (null when it can't be trusted). */
function readRecallCard(c: unknown): RecallCard | null {
  if (!isRow(c) || !isStr(c.id) || !c.id || !isTime(c.due) || !isNum(c.interval) || !isNum(c.ease) || !isCount(c.reps) || !isCount(c.lapses) || !oneOf(c.state, RECALL_STATES)) return null;
  const card: RecallCard = { id: c.id, due: c.due, interval: clamp(c.interval, 0, MAX_INTERVAL), ease: clamp(c.ease, MIN_EASE, MAX_EASE), reps: c.reps, lapses: c.lapses, state: c.state };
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

export async function importJson(file: File): Promise<ImportResult> {
  let data: Row;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw notABackup();
  }
  if (!isRow(data) || data.app !== 'twtdash' || !Array.isArray(data.bookmarks)) throw notABackup();
  const valid = data.bookmarks.filter(isBookmark);
  if (data.bookmarks.length && !valid.length) throw new Error(t('settings.importUnreadable'));
  const collections = Array.isArray(data.collections) ? data.collections.filter(isCollection) : [];
  const categories = Array.isArray(data.categories) ? data.categories.filter(isCategory) : [];
  const cards = Array.isArray(data.recall) ? data.recall.map(readRecallCard).filter((c): c is RecallCard => !!c) : [];
  const stats = readRecallStats(data.recallStats);
  const prefs = isRow(data.recallPrefs) ? normalizePrefs(data.recallPrefs) : null;
  const prefsPatch = readSettings(data.settings);
  let added = 0;
  let recall = 0;
  await db.transaction('rw', [db.bookmarks, db.collections, db.categories, db.recall], async () => {
    const existing = new Map((await db.bookmarks.bulkGet(valid.map((b) => b.id))).filter((b): b is Bookmark => !!b).map((b) => [b.id, b]));
    const now = Date.now();
    const merged = valid.map((b) => {
      const prev = existing.get(b.id);
      if (!prev) {
        added++;
        return { ...b, updatedAt: now };
      }
      return {
        ...prev,
        ...b,
        tags: [...new Set([...prev.tags, ...b.tags])],
        collections: [...new Set([...prev.collections, ...b.collections])],
        note: b.note || prev.note,
        updatedAt: now,
      };
    });
    await db.bookmarks.bulkPut(merged);
    await db.collections.bulkPut(collections);
    if (categories.length) {
      const have = new Set((await db.categories.toArray()).map((c) => c.id));
      // Keep local edits to built-ins; add custom categories from the backup.
      await db.categories.bulkPut(categories.filter((c) => !have.has(c.id) || !c.builtin));
    }
    if (cards.length) {
      // Only cards for posts that exist; keep whichever side was reviewed more recently.
      const inLibrary = new Set((await db.bookmarks.bulkGet(cards.map((c) => c.id))).filter((b): b is Bookmark => !!b).map((b) => b.id));
      const mine = new Map((await db.recall.bulkGet(cards.map((c) => c.id))).filter((c): c is RecallCard => !!c).map((c) => [c.id, c]));
      const take = cards.filter((c) => inLibrary.has(c.id) && (mine.get(c.id)?.lastReviewedAt ?? -Infinity) < (c.lastReviewedAt ?? 0));
      await db.recall.bulkPut(take);
      recall = take.length;
    }
  });
  // Storage-backed state outside IndexedDB: merged after the posts are in.
  if (stats) await recallStatsItem.setValue(mergeRecallStats(readRecallStats(await recallStatsItem.getValue()) ?? EMPTY_STATS, stats));
  if (prefs) await recallPrefsItem.setValue(prefs);
  const restored = Object.keys(prefsPatch.prefs).length + Object.keys(prefsPatch.ai).length > 0;
  if (restored) await updateSettings((s) => ({ ...prefsPatch.prefs, ai: { ...s.ai, ...prefsPatch.ai } }));
  return { bookmarks: valid.length, added, updated: valid.length - added, collections: collections.length, recall, settings: restored };
}
