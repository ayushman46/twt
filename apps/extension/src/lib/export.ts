import { DEFAULT_CATEGORIES, FALLBACK_CATEGORY_ID, isKnownModel } from '@twtdash/shared';
import { format } from 'date-fns';
import type { EntityTable } from 'dexie';
import { toast } from 'sonner';
import type { WxtStorageItem } from 'wxt/utils/storage';
import { catName, t } from '@/i18n/core';
import { isLanguagePref } from '@/i18n/codes';
import { fmtDate, isValidTime, isXMedia } from './format';
import { HAS_AI, HAS_UPDATE_CHECK } from './build';
import { db, defaultCategories, type Dismissed, type LinkMark } from './db';
import { demoPicture } from './demo-images';
import { isFolderMark, usablePosition } from './dismissed';
import { computeFacets } from './facets';
import { authorName, isFromFile, isLinkOnly, wordless } from './from-file';
import { changeTime, invalidateCategories } from './ingest';
import { everyPost, settled } from './journal';
import { mergeNote, takeNote } from './note-time';
import { withRightDates } from './old-dates';
import { bookmarkTimeFromSortIndex, domainOf, placeOf, positionTime, snowflakeToMs, tweetUrl } from './parse';
import { DEFAULT_RECALL_PREFS, EMPTY_STATS, MAX_DAILY_KEPT, MAX_DAYS_KEPT, MAX_EASE, MAX_INTERVAL, MIN_EASE, normalizePrefs, normalizeStats, recallPrefsItem, recallStatsItem, withDaysAhead, type RecallPrefs, type RecallStats } from './recall';
import { mergeSaved, readSavedSearches, savedSearchesItem, type SavedSearch } from './saved-searches';
import { DEFAULT_SETTINGS, getSettings, updateSettings, type Settings } from './storage';
import type { Article, Author, Bookmark, Category, Collection, Facet, LinkCard, LinkRef, Media, Poll, QuotedTweet, RecallCard } from './types';
import { pushUndo } from './undo';

/* ------------------------------------------------------------------ */
/* Backup format                                                       */
/* ------------------------------------------------------------------ */

/** Preferences that travel in a backup. Never secrets: no NVIDIA key, no Pro license. */
export type BackupSettings = Partial<Pick<Settings, 'theme' | 'moreContrast' | 'language' | 'defaultView' | 'density' | 'singleKeyShortcuts' | 'showSummaries' | 'showMetrics' | 'mirrorDeletions' | 'captureLikes' | 'toasts' | 'pageButton' | 'currency' | 'updateCheck'>> & {
  ai?: Partial<Pick<Settings['ai'], 'model' | 'summaries' | 'autoRun'>>;
};

export interface twtdashBackup {
  app: 'twtdash';
  version: 1;
  exportedAt: string;
  /** Some posts, perhaps sent to someone else: a restore only adds those that are missing. Absent: a full backup, or a file from an older version. */
  scope?: 'selection';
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
  /** Links marked read on the Shelf (full backups only). */
  linkMarks?: LinkMark[];
  /** Searches saved in Smart views (full backups only). */
  savedSearches?: SavedSearch[];
}

/** What a scoped export is about: names the file and titles the Markdown. */
export interface ExportContext {
  /** Collection, category, tag or view name, e.g. "Q4 campaigns". */
  name?: string;
  /** Collection description, shown under the Markdown title. */
  description?: string;
  /** Skip the "Exported N posts" toast. */
  silent?: boolean;
  /**
   * The person's private notes go along. Files that people read, and copies, hold them only when this is true. A
   * backup keeps them unless this is false.
   */
  notes?: boolean;
}

export function download(filename: string, content: BlobPart, type: string) {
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

/** `own`: whether the notes are in the file, where the posts have any. */
function done(count: number, ctx?: ExportContext, own?: boolean) {
  if (!ctx?.silent) toast.success(t('export.done', { count }), { description: own === undefined ? undefined : t(own ? 'export.notesIn' : 'export.notesOut', { count }) });
}

/** The posts for a file that people read or for a copy: without the person's notes unless they were asked for. */
async function readable(list: readonly Bookmark[] | undefined, ctx: ExportContext | undefined): Promise<{ posts: Bookmark[]; own?: boolean }> {
  const posts = list ? [...list] : await everyPost();
  if (!posts.some((b) => b.note.trim())) return { posts };
  return ctx?.notes ? { posts, own: true } : { posts: withoutNotes(posts), own: false };
}
const withoutNotes = (posts: readonly Bookmark[]): Bookmark[] => posts.map((b) => (b.note || b.noteSum !== undefined ? { ...b, note: '', noteAt: undefined, noteSum: undefined } : b));

function backupSettings(s: Settings): BackupSettings {
  // An explicit allow-list, so a future secret field can never leak into a file.
  return {
    theme: s.theme,
    moreContrast: s.moreContrast,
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
    ...(HAS_UPDATE_CHECK ? { updateCheck: s.updateCheck } : {}),
    ai: { model: s.ai.model, summaries: s.ai.summaries, autoRun: s.ai.autoRun },
  };
}

export async function exportJson(list?: Bookmark[], ctx?: ExportContext) {
  // Which X accounts saved a post is nobody else's business; the next sync notes it again.
  const all = list?.map(({ savedBy: _, ...b }): Bookmark => b) ?? (await everyPost());
  const without = !!list && ctx?.notes === false && all.some((b) => b.note.trim());
  const bookmarks = without ? withoutNotes(all) : all;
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
    ...(list ? { scope: 'selection' as const } : {}),
    collections: list ? collections.filter((c) => usedCollections.has(c.id)) : collections,
    categories: list ? categories.filter((c) => !c.builtin && usedCategories.has(c.id)) : categories,
    recall,
  };
  if (!list) {
    rest.recallStats = await recallStatsItem.getValue().catch(() => EMPTY_STATS);
    rest.recallPrefs = normalizePrefs(await recallPrefsItem.getValue().catch(() => null));
    rest.settings = backupSettings(await getSettings());
    rest.dismissed = await db.dismissed.toArray();
    rest.savedSearches = readSavedSearches(await savedSearchesItem.getValue().catch(() => []));
    rest.linkMarks = await db.linkMarks.toArray();
  }
  // Posts last: a copy that gets cut short then still holds the collections and categories they belong to.
  const backup: twtdashBackup = { ...rest, bookmarks };
  download(list ? exportFileName('json', ctx, false, 'backup-') : `twtdash-backup-${stamp()}.json`, JSON.stringify(backup, null, 2), 'application/json');
  done(bookmarks.length, ctx, list && all.some((b) => b.note.trim()) ? !without : undefined);
}

/* ------------------------------------------------------------------ */
/* Spreadsheet                                                         */
/* ------------------------------------------------------------------ */

/** Spreadsheet apps run text cells starting with these as formulas (CSV injection), full-width forms and leading blanks included. */
const FORMULA_START = /^[\s']*[=+\-@＝＋－＠]|^'*[\t\r\n]/;
/**
 * In many countries a spreadsheet opens a file with ";" as the separator. Text after a ";", a tab or a line break is
 * then a cell of its own, also behind a quote. An apostrophe goes before what would run there: anything after "=", and a
 * call or a command after the other signs. ";-)" and "- a list (like this)" stay as they are.
 */
const SIGN_INSIDE = /([;\t\r\n](?:[^\S\t\r\n]|")*)('*)([=+\-@＝＋－＠])/g;

/** Adds that apostrophe, or takes it out again. Text with apostrophes of its own there gets one more, so that nothing of it is lost. */
function guardInside(s: string, add: boolean): string {
  let end = -1;
  /** Where the last call and the last command of this cell begin: all of it counts, however long. */
  let runs = -1;
  return s.replace(SIGN_INSIDE, (all: string, before: string, own: string, sign: string, at: number) => {
    const from = at + all.length - 1;
    if (from >= end) {
      const rest = s.slice(from);
      const stop = rest.search(/[;\r\n]/);
      const cell = stop < 0 ? rest : rest.slice(0, stop);
      end = from + cell.length;
      runs = from + cell.lastIndexOf('|', cell.lastIndexOf('!'));
      for (const call of cell.matchAll(/[\p{L}\p{N}_.]\(/gu)) runs = Math.max(runs, from + call.index);
    }
    if (!/[=＝]/.test(sign) && runs <= from) return all;
    return before + (add ? `'${own}` : own.slice(1)) + sign;
  });
}

/** The text of a cell without the apostrophes `csvCell` put in. */
export const unguarded = (s: string) => guardInside(s.startsWith("'") && FORMULA_START.test(s.slice(1)) ? s.slice(1) : s, false);

function csvCell(v: unknown): string {
  let s = v === undefined || v === null ? '' : String(v);
  // Post text, names and notes are attacker-controlled: a leading quote makes them inert text.
  if (typeof v === 'string') {
    if (FORMULA_START.test(s)) s = `'${s}`;
    s = guardInside(s, true);
  }
  return /[",;\t\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Local date and time, the way people type it: 2026-10-16 18:39. */
const localTime = (ms: number) => (isValidTime(ms) ? format(ms, 'yyyy-MM-dd HH:mm') : '');
const localDay = (ms: number) => (isValidTime(ms) ? format(ms, 'yyyy-MM-dd') : '');

/** Sample posts use pictures that ship with twtdash: their address means nothing in another app. */
const webImages = (b: Bookmark) => b.media.filter((m) => isWebUrl(m.url) && isXMedia(m.url));

type Cleaner = (url: string) => string;

/** Drops what Shelf knows as tracking (utm_*, fbclid, si, ref…); loaded only when exporting. */
export async function linkCleaner(): Promise<Cleaner> {
  try {
    return (await import('./resources')).stripTracking;
  } catch {
    return (url) => url;
  }
}

const bareUrl = (url: string) => url.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');

/**
 * The words of a post with its addresses in full. After a sync they are; in a post from another source the words may hold
 * the form X shows ("epa.gov/sdwa/drinking-wat…"), which leads nowhere.
 */
export function wholeLinks(b: Pick<Bookmark, 'text' | 'links'>): string {
  let { text } = b;
  for (const { url, display } of b.links) {
    const cut = /(?:…|\.\.\.)$/.exec(display)?.[0] ?? '';
    const shown = bareUrl(cut ? display.slice(0, -cut.length) : display);
    if (!isWebUrl(url) || !/\w\.\w/.test(shown) || text.includes(bareUrl(url))) continue;
    for (let at = text.indexOf(shown); at >= 0; at = text.indexOf(shown, at + 1)) {
      const end = at + shown.length + (text.startsWith('…', at + shown.length) ? 1 : 0);
      // Not part of another address or word.
      if (/[\w./:@-]/.test(text[at - 1] ?? '') || /[\w/]/.test(text[end] ?? '')) continue;
      text = text.slice(0, at) + url + text.slice(end);
      break;
    }
  }
  return text;
}

/** Addresses a post gave that are nowhere in these words. */
export const linksBeside = (b: Pick<Bookmark, 'links' | 'card'>, words: string): string[] =>
  [...new Set([...b.links.map((l) => l.url), b.card?.url ?? ''])].filter((u) => isWebUrl(u) && !/^https?:\/\/t\.co\//i.test(u) && !words.includes(bareUrl(u)));

/** The post with what X shows below it: the title and preview of an article, poll choices, the quoted post. */
export function fullText(b: Bookmark): string {
  const quoted = b.quoted && `${t('export.quoting', { handle: b.quoted.author.handle })} ${b.quoted.text}`;
  return [wholeLinks(b), b.article?.title, b.article?.preview, ...(b.poll?.options ?? []).map((o) => `- ${o.label}`), quoted].filter(Boolean).join('\n');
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
  const header = CSV_COLUMNS.map((c) => t(c === 'summary' && !HAS_AI ? 'export.summary' : `export.col.${c}`));
  const rows = bookmarks.map((b) =>
    [
      fullText(b),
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
  const { posts, own } = await readable(list, ctx);
  download(exportFileName('csv', ctx, !list), await buildCsv(posts), 'text/csv;charset=utf-8');
  done(posts.length, ctx, own);
}

/* ------------------------------------------------------------------ */
/* Markdown (Notion, Obsidian, any notes app)                          */
/* ------------------------------------------------------------------ */

/** Escapes what `special` matches, outside addresses. */
const escapeMd = (s: string, special: RegExp) =>
  s
    .split(/(https?:\/\/[^\s<>[\]`\\]+)/)
    .map((part, i) => (i % 2 ? part : part.replace(special, '\\$&').replace(/<%/g, '<\u200b%')))
    .join('');
/**
 * Text someone else wrote, as text: no links, pictures, HTML, code blocks or note embeds (Obsidian plugins run some
 * of those). Addresses stay as they are, so they still work; one ends at a backslash, which would undo the next escape.
 */
export function mdText(s: string): string {
  return escapeMd(s, /[\\`[\]<]|~{3,}/g);
}
/**
 * Also what would only change how the words look or hide them: *, _, ~~, ==, $ (a formula in Obsidian) and %% (a comment).
 * An underscore inside a word does nothing (some_name, #read_later), and a "* " that starts a line is a list.
 */
const STYLED = /[\\`[\]<$]|(?<!^[ \t]*)\*|\*(?![ \t])|(?<![\p{L}\p{M}\p{N}])_|_(?![\p{L}\p{M}\p{N}])|([~=%])(?=\1)|(?<=([~=%]))\2/gmu;
const mdPlain = (s: string) => escapeMd(s, STYLED);
/** The same for a name, on one line. */
const mdLine = (s: string) => mdPlain(s.replace(/\s+/g, ' ').trim()).replace(/^\*/, '\\*');
/** An address, without the characters that would end it or start something else. */
export const mdUrl = (s: string) => s.replace(/[\s<>[\]`\\]/g, encodeURIComponent);

/**
 * Quote a post: every line prefixed. A line that would turn into a heading, a nested quote or a
 * divider is escaped so it stays text; lists the author typed ("1. …", "- …") stay lists. Two spaces at the end keep
 * a line break that Markdown would otherwise turn into a space.
 */
function quote(s: string): string {
  return s
    .split(/\r\n?|\n/)
    .map((line, i, all) => {
      const text = line.replace(/^(\s*)(#{1,6}(?=\s|$)|>|(?:[-=*_][ \t]*){3,}$|\*[ \t]+(?:\\\*[ \t]*){2,}$)/, '$1\\$2');
      return `> ${text}${line.trim() && all[i + 1]?.trim() ? '  ' : ''}`;
    })
    .join('\n');
}

/** "16 Nov 2026" / "16 नवंबर 2026": the date the way the reader's language writes it. */
const postDate = (ms: number) => fmtDate(ms, { day: 'numeric', month: 'short', year: 'numeric' });

const altText = (s: string | undefined) => mdText((s ?? '').replace(/[[\]\s]+/g, ' ').trim());
const mdTag = (tag: string) => `#${mdText(tag.trim().replace(/\s+/g, '-'))}`;

interface MdLookups {
  cols: Map<string, string>;
  clean: Cleaner;
}

/** One post as Markdown blocks: author line, quote, images, links, note. */
function postBlocks(b: Bookmark, { cols, clean }: MdLookups, heading = '###'): string[] {
  const lines: string[] = [];
  const handle = b.author.handle ? ` (@${mdLine(b.author.handle)})` : '';
  lines.push(`${heading} ${mdLine(b.author.name || b.author.handle || authorName(b.author))}${handle} · ${postDate(b.createdAt)}`, '');
  const title = b.article?.title;
  const words = [quote(mdPlain(wholeLinks(b) || title || wordless(b, 'export.mediaPost')))];
  if (b.text && title) words.push(`> **${mdLine(title)}**`);
  if (b.article?.preview) words.push(quote(mdPlain(b.article.preview)));
  if (b.poll) words.push(b.poll.options.map((o) => `> - ${quote(mdLine(o.label)).slice(2)}`).join('\n'));
  lines.push(words.join('\n>\n'), '');
  const images = webImages(b);
  for (const m of images) lines.push(`![${altText(m.alt)}](${mdUrl(m.url)})`);
  if (images.length) lines.push('');
  if (b.quoted) lines.push(`> **${t('export.quoting', { handle: mdLine(b.quoted.author.handle) })}** ${mdLine(b.quoted.text)}`, '');
  if (b.summary) lines.push(`**${t('export.summary')}:** ${mdLine(b.summary)}`, '');
  const meta: string[] = [`[${t('export.openOnX')}](${mdUrl(b.url)})`];
  if (b.tags.length) meta.push(b.tags.map(mdTag).join(' '));
  if (b.collections.length) meta.push(`${t('export.collections')}: ${b.collections.map((c) => mdLine(cols.get(c) ?? c)).join(', ')}`);
  lines.push(meta.join(' · '), '');
  const links = [...new Set(b.links.map((l) => clean(l.url)))];
  for (const l of links) lines.push(`- ${mdUrl(l)}`);
  if (links.length) lines.push('');
  if (b.note.trim()) lines.push(`**${t('export.note')}:** ${b.note.trim().replace(/\r?\n/g, '  \n')}`, '');
  return lines;
}

export async function buildMarkdown(list: readonly Bookmark[], ctx?: ExportContext, now = Date.now()): Promise<string> {
  const bookmarks = [...list].sort((a, b) => b.savedAt - a.savedAt);
  const categories = (await db.categories.toArray()).sort((a, b) => a.order - b.order);
  const lookups: MdLookups = { cols: new Map((await db.collections.toArray()).map((c) => [c.id, c.name])), clean: await linkCleaner() };
  const lines: string[] = [`# ${mdLine(ctx?.name ?? '') || t('export.mdTitle')}`, ''];
  if (ctx?.description?.trim()) lines.push(mdText(ctx.description.trim()), '');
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
    lines.push(`## ${cat ? mdLine(catName(cat)) : t('export.uncategorized')} (${items.length})`, '');
    for (const b of items) lines.push(...postBlocks(b, lookups), '---', '');
  }
  return lines.join('\n');
}

export async function exportMarkdown(list?: Bookmark[], ctx?: ExportContext) {
  const { posts, own } = await readable(list, ctx);
  download(exportFileName('md', ctx, !list), await buildMarkdown(posts, ctx), 'text/markdown;charset=utf-8');
  done(posts.length, ctx, own);
}

/**
 * The clipboard API first; where the browser refuses it (page not focused, an older browser), the classic copy command.
 * `html`: the same as rich text. The app it is pasted into takes the one it knows.
 */
export async function writeClipboard(text: string, html?: string): Promise<boolean> {
  try {
    if (html === undefined) await navigator.clipboard.writeText(text);
    else await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
    return true;
  } catch {
    /* fall through to the copy command */
  }
  const both = (e: ClipboardEvent) => {
    if (html === undefined || !e.clipboardData) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', text);
    e.clipboardData.setData('text/html', html);
  };
  document.addEventListener('copy', both, true);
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
  } finally {
    document.removeEventListener('copy', both, true);
  }
}

/**
 * "Copy for Notion": the same Markdown, on the clipboard. Notion, Obsidian,
 * Google Docs (with Markdown paste) and most notes apps turn it into blocks.
 * Returns false (after a toast) when the clipboard is unavailable.
 */
export async function copyMarkdown(list?: Bookmark[], ctx?: ExportContext): Promise<boolean> {
  const { posts, own } = await readable(list, ctx);
  const md = await buildMarkdown(posts, ctx);
  if (!(await writeClipboard(md))) {
    if (!ctx?.silent) toast.error(t('export.copyFailed'), { description: t('export.copyFailedDesc') });
    return false;
  }
  if (!ctx?.silent) toast.success(t('export.copied', { count: posts.length }), { description: [t('export.copiedHint'), own === undefined ? '' : t(own ? 'export.notesIn' : 'export.notesOut', { count: posts.length })].filter(Boolean).join(' ') });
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
  const bare = (s = '') => s.replace(/https?:\/\/\S+/g, '').trim();
  const words = (bare(b.text) || bare(b.article?.title) || (b.text ? '' : isLinkOnly(b) ? b.id : t('export.mediaPost')))
    .replace(/[\\/:*?"<>|#^[\]\r\n\t`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .slice(0, 8)
    .join(' ')
    .slice(0, 60)
    .replace(/[^\p{L}\p{M}\p{N}]+$/u, '');
  const handle = b.author.handle.replace(/[^\w]/g, '');
  return `${localDay(b.createdAt)}${handle ? ` @${handle}` : ''}${words ? ` ${words}` : ''}`;
}

const yamlStr = (s: string) => JSON.stringify(s);

function noteFor(b: Bookmark, cat: string, lookups: MdLookups): string {
  const tags = [...new Set(b.tags.map(obsidianTag).filter((x): x is string => !!x))];
  const collections = b.collections.map((c) => lookups.cols.get(c) ?? c);
  const front = [
    '---',
    `author: ${yamlStr(b.author.name || b.author.handle)}`,
    `handle: ${yamlStr(b.author.handle && `@${b.author.handle}`)}`,
    `url: ${yamlStr(b.url)}`,
    `posted: ${localDay(b.createdAt)}`,
    `saved: ${localDay(b.savedAt)}`,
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
  const index: string[] = [`# ${mdLine(ctx?.name ?? '') || t('export.mdTitle')}`, ''];
  if (ctx?.description?.trim()) index.push(mdText(ctx.description.trim()), '');
  index.push(`_${t('export.mdExported', { date: format(now, 'yyyy-MM-dd'), count: list.length })}_`, '');
  for (const b of [...list].sort((a, z) => z.savedAt - a.savedAt)) {
    const base = noteName(b);
    let name = base;
    // The id comes from a file perhaps: nothing in it may act as a path.
    if (used.has(name.toLowerCase())) name = `${base} ${b.id.replace(/[^\w-]/g, '')}`;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    const cat = cats.get(b.category) ?? cats.get(FALLBACK_CATEGORY_ID) ?? b.category;
    files.push({ name: `${root}/${t('export.postsFolder')}/${name}.md`, data: noteFor(b, cat, lookups), mtime: b.savedAt });
    index.push(`- [[${name}]] · ${mdLine(cat)}`);
  }
  files.unshift({ name: `${root}/${t('export.indexNote')}.md`, data: index.join('\n') + '\n', mtime: now });
  return zipStore(files);
}

/** Obsidian-ready vault: one Markdown note per post with front-matter, plus an index note. */
export async function exportObsidian(list?: Bookmark[], ctx?: ExportContext) {
  const { posts, own } = await readable(list, ctx);
  const zip = await buildVault(posts, ctx);
  download(exportFileName('zip', ctx, !list, 'obsidian-'), zip as BlobPart, 'application/zip');
  done(posts.length, ctx, own);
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
  /** The undo entry of this restore, for the toast that reports it. */
  undoId?: number;
  /** Posts whose note here and in the file were joined, as neither is known to be the later one. */
  joinedNotes: number;
  /** Posts that syncing will leave out from now on, because the file lists them as removed. */
  removed: number;
}

const PARTS = ['bookmarks', 'collections', 'categories', 'recall', 'dismissed', 'linkMarks'] as const;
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
const oneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => isStr(v) && (list as readonly string[]).includes(v);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const METRICS = ['likes', 'retweets', 'replies', 'quotes', 'views', 'bookmarks'] as const;

const isWebUrl = (v: unknown): v is string => isStr(v) && /^https?:\/\//i.test(v);
/** A bookmark position; one from the future would hide the post for good once it is removed. */
const isPosition = (v: unknown): v is string => isStr(v) && (/^\d{1,14}$/.test(v) || usablePosition(v));

/** Sample posts of earlier versions loaded their pictures from picsum.photos; those pictures ship with twtdash now. */
const OLD_DEMO_PICTURE = /^https:\/\/picsum\.photos\/seed\/twtdash-((?:in-|card-)?\d+(?:-\d+)?)\//;
/** The address of a picture or video, or undefined when it is not on X: then the post is kept without it. */
function xMedia(v: unknown): string | undefined {
  const demo = isStr(v) ? OLD_DEMO_PICTURE.exec(v)?.[1] : undefined;
  const url = demo ? demoPicture(demo) : v;
  return isXMedia(url) ? url : undefined;
}

/** "Open on X" must open X, whatever the file says. Sample posts link to example.com. */
const POST_URL = /^https?:\/\/(?:(?:www\.|mobile\.)?(?:x|twitter)\.com\/\w+\/status\/[\w-]+|example\.com\/twtdash-demo\/[\w-]+)$/i;
export function postUrl(url: string, handle: string, id: string): string {
  if (POST_URL.test(url)) return url;
  return tweetUrl(/^\w{1,15}$/.test(handle) && /^\d+$/.test(id) ? handle : 'i', id.replace(/[^\w-]/g, ''));
}

/** The first time a post can really have: X opened in 2006, and clocks run at most a day ahead. */
const realTime = (...times: Array<number | undefined>): number => times.find((ms) => ms !== undefined && ms >= Date.UTC(2006, 0, 1) && ms <= Date.now() + 86_400_000) ?? Date.now();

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
    avatar: xMedia(field(a.avatar, isStr, '')) ?? '',
    verified: field(a.verified, isBool, false),
  };
}

function readMedia(v: unknown): Media | null {
  if (!isRow(v) || !oneOf(v.type, ['photo', 'video', 'gif'] as const)) return null;
  const url = xMedia(v.url);
  return url ? ({ ...tidy(v, { width: isNum, height: isNum, alt: isStr, videoUrl: isXMedia, durationMs: isNum }), url } as Media) : null;
}

function readLink(v: unknown): LinkRef | null {
  if (!isRow(v) || !isWebUrl(v.url)) return null;
  return { ...tidy(v, {}), url: v.url, display: isStr(v.display) ? v.display : v.url, domain: isStr(v.domain) ? v.domain : domainOf(v.url) };
}

function readCard(v: unknown): LinkCard {
  const c = need(v, isRow);
  need(c.url, isWebUrl);
  return tidy({ ...c, image: xMedia(c.image) }, { title: isStr, description: isStr, image: isStr, domain: isStr }) as LinkCard;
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
  return tidy(a, { preview: isStr, cover: isXMedia }) as Article;
}

function readQuoted(v: unknown): QuotedTweet {
  const q = need(v, isRow);
  const id = need(q.id, isStr);
  const author = readAuthor(q.author);
  return { ...tidy(q, {}), id, url: postUrl(need(q.url, isWebUrl), author.handle, id), text: need(q.text, isStr), createdAt: realTime(need(q.createdAt, isTime), snowflakeToMs(id)), author, media: listOf(q.media, readMedia) };
}

const CATEGORY_SOURCES = ['rule', 'author', 'ai', 'user'] as const;

/** A post the library can show, search and export. */
function readBookmark(v: unknown): Bookmark {
  const b = need(v, isRow);
  const metrics = need(b.metrics, isRow);
  const id = need(b.id, isId);
  const author = readAuthor(b.author);
  const created = field(b.createdAt, isTime, NaN);
  const saved = need(field(b.savedAt, isTime, created), isTime);
  const createdAt = realTime(created, snowflakeToMs(id), saved);
  const savedAt = realTime(saved, isPosition(b.sortIndex) ? (bookmarkTimeFromSortIndex(b.sortIndex, createdAt) ?? positionTime(b.sortIndex)) : undefined, createdAt);
  const strings = (x: unknown) => listOf(x, (s) => (isStr(s) ? s : null));
  const out = tidy(b, { replyTo: isStr, conversationId: isStr, sortIndex: isPosition, summary: isStr, aiAt: isTime, editedAt: isTime, noteAt: isTime, noteSum: isNum, partial: isBool, removedFromX: isTime, savedAtGuess: (x) => x === 1, aiTags: isStrs, imported: (x) => x === 1 });
  const embeds = { card: readCard, poll: readPoll, article: readArticle, quoted: readQuoted };
  for (const [k, read] of Object.entries(embeds)) {
    const piece = b[k] === undefined ? null : attempt<unknown>(() => read(b[k]));
    if (piece) out[k] = piece;
    else delete out[k];
  }
  const post = {
    ...out,
    id,
    url: postUrl(need(b.url, isWebUrl), author.handle, id),
    text: need(b.text, isStr),
    lang: field(b.lang, isStr, 'und'),
    author,
    createdAt,
    savedAt,
    // As it is, even from a clock that was wrong: it tells whether two rows are the same one (mergeBookmark).
    capturedAt: field(b.capturedAt, isTime, saved),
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
  // Bookmarking the post again must always bring it back: nothing here may lie in the future.
  const now = Date.now();
  const out: Dismissed = { id, sources, at: Math.min(need(d.at, isTime), now) };
  if (isStr(d.sortIndex) && placeOf(d.sortIndex, now - 86_400_000) !== undefined) out.sortIndex = d.sortIndex;
  return out;
}

function readLinkMark(v: unknown): LinkMark {
  const m = need(v, isRow);
  // The later of two marks counts: one from the future would win for good.
  return { id: need(m.id, isId), read: need(m.read, isFlag), at: Math.min(need(m.at, isTime), Date.now()) };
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
  if (c.postponed === true) card.postponed = true;
  return card;
}

function readRecallStats(s: unknown): RecallStats | null {
  if (!isRow(s)) return null;
  const stats = normalizeStats(s);
  // A streak is made of active days. Only once the oldest of those were dropped can it be longer than the list.
  return stats.activeDays.length < MAX_DAYS_KEPT ? { ...stats, longest: Math.min(stats.longest, stats.activeDays.length) } : stats;
}

/** Union of two histories: nothing earned on either device is lost, and re-importing changes nothing. */
export function mergeRecallStats(a: RecallStats, b: RecallStats): RecallStats {
  const activeDays = [...new Set([...a.activeDays, ...b.activeDays])].sort().slice(-MAX_DAYS_KEPT);
  const active = new Set(activeDays);
  const restDays = [...new Set([...a.restDays, ...b.restDays])].filter((d) => !active.has(d)).sort().slice(-MAX_DAYS_KEPT);
  const days = [...new Set([...Object.keys(a.daily), ...Object.keys(b.daily)])].sort().slice(-MAX_DAILY_KEPT);
  const daily = Object.fromEntries(days.map((d) => [d, Math.max(a.daily[d] ?? 0, b.daily[d] ?? 0)]));
  return { totalReviews: Math.max(a.totalReviews, b.totalReviews), longest: Math.max(a.longest, b.longest), activeDays, restDays, daily };
}

const THEMES = ['system', 'light', 'dark'] as const;
const VIEWS = ['grid', 'list', 'table', 'gallery'] as const;
const DENSITIES = ['comfortable', 'compact'] as const;
const CURRENCIES = ['auto', 'inr', 'usd'] as const;
const FLAGS = ['moreContrast', 'singleKeyShortcuts', 'showSummaries', 'showMetrics', 'mirrorDeletions', 'captureLikes', 'toasts', 'pageButton', 'updateCheck'] as const;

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
    if (HAS_AI && isStr(s.ai.model) && isKnownModel(s.ai.model)) ai.model = s.ai.model;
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

/** Is the file's time later than the one here? A time from the future proves nothing. */
const newerThan = (theirs: number | undefined, mine: number | undefined) => theirs !== undefined && theirs <= Date.now() + 86_400_000 && theirs > (mine ?? -Infinity);
const uniq = (a: readonly string[], b: readonly string[] = []) => [...new Set([...a, ...b])];

/** Post content that comes from X (the rest of a row is the user's or ours). */
const X_FIELDS = ['url', 'text', 'lang', 'createdAt', 'author', 'media', 'links', 'hashtags', 'mentions', 'card', 'poll', 'quoted', 'article', 'metrics', 'isReply', 'replyTo', 'conversationId', 'isNote', 'facets', 'sortIndex', 'partial'] as const;

const CATEGORY_RANK: Record<Bookmark['categorySource'], number> = { rule: 0, author: 0, ai: 1, user: 2 };

/** Captured once, on one device: rows with this time in common are copies of one row. */
const sameRow = (a: Bookmark, b: Bookmark) => a.capturedAt === b.capturedAt;

/**
 * A post that is in both places. `updatedAt` alone cannot decide: every sync
 * bumps it, so a library synced just before a restore looks newer than the
 * backup while holding none of the user's work. `capturedAt` tells the two
 * apart: it is set once, so equal values mean this row is the backup's own
 * later self, and what it says (even "not starred") is the user's last word.
 * Of two devices that both hold the row, the last word is where the user changed it last (`editedAt`).
 * The note has a time of its own: see lib/note-time.
 *
 * `shared`: the file is a selection of posts, perhaps from someone else. Unless this is the same row, it only adds
 * tags, collections and a missing note; a stranger's flags, category and summary are not the user's.
 */
function mergeBookmark(mine: Bookmark, theirs: Bookmark, shared = false): Bookmark {
  const laterRow = sameRow(mine, theirs) && mine.updatedAt >= theirs.updatedAt;
  // Older versions did not note when the user changed a row: then it was at the latest when anything did.
  // The same `editedAt` with other content comes from a restore that joined two rows: what it added counts too.
  const lastWord = theirs.editedAt === undefined ? (mine.editedAt ?? mine.updatedAt) >= theirs.updatedAt : (mine.editedAt ?? 0) > theirs.editedAt;
  const laterSelf = sameRow(mine, theirs) && lastWord;
  const next: Bookmark = { ...mine };
  next.tags = uniq(mine.tags, theirs.tags);
  // A tag is the AI's only while neither side holds it as the user's own.
  const byUser = (b: Bookmark, tag: string) => b.tags.includes(tag) && !b.aiTags?.includes(tag);
  const aiTags = next.tags.filter((tag) => !byUser(mine, tag) && !byUser(theirs, tag));
  if (aiTags.length) next.aiTags = aiTags;
  else delete next.aiTags;
  next.collections = uniq(mine.collections, theirs.collections);
  if (shared && !sameRow(mine, theirs)) {
    if (!mine.note.trim() && theirs.note.trim()) takeNote(next, theirs);
    return next;
  }
  mergeNote(next, mine, theirs, sameRow(mine, theirs) && !shared);
  if (mine.partial && !theirs.partial) {
    const from = theirs as unknown as Row;
    const to = next as unknown as Row;
    for (const k of X_FIELDS) {
      if (from[k] === undefined) delete to[k];
      else to[k] = from[k];
    }
  }
  // Both from a file of another tool: the one here may be a bare link.
  else if (isLinkOnly(mine) && isFromFile(theirs)) {
    next.text = theirs.text;
    next.facets = theirs.facets;
    if (!mine.author.handle && theirs.author.handle) [next.author, next.url] = [theirs.author, theirs.url];
  }
  if (newerThan(theirs.editedAt, mine.editedAt)) next.editedAt = theirs.editedAt;
  if (!laterSelf) {
    for (const k of ['starred', 'read', 'archived'] as const) next[k] = mine[k] || theirs[k];
    // Filed as read by a first import on both sides, opened on neither. One real opening settles it.
    const opened = (b: Bookmark) => b.read === 1 && b.imported !== 1;
    if (opened(mine) || opened(theirs)) delete next.imported;
    else if (mine.imported || theirs.imported) next.imported = 1;
  }
  // Un-bookmarked on X since: the backup must not claim it is still there.
  if (!laterRow && !mine.removedFromX) next.sources = uniq(mine.sources, theirs.sources) as Bookmark['sources'];
  // A category picked by hand beats AI, AI beats the rules; a later re-sort of this same row stands.
  const resorted = laterRow && theirs.categorySource === 'ai' && mine.category !== FALLBACK_CATEGORY_ID;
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
export const same = (a: object, b: object) => {
  const flat = (o: object) => JSON.stringify(Object.entries(o).filter(([, v]) => v !== undefined).sort(([x], [y]) => (x < y ? -1 : 1)));
  return flat(a) === flat(b);
};

/** The same all the way down: Chrome's storage gives objects back with their fields in the order of the alphabet. */
const sameDeep = (a: unknown, b: unknown) => {
  const sorted = (_: string, v: unknown) => (isRow(v) ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1))) : v);
  return JSON.stringify(a, sorted) === JSON.stringify(b, sorted);
};

/** Preferences a file never changes by itself: they decide what is saved, what is deleted, and whether updates are noticed. */
const ASK_FIRST = { captureLikes: 'settings.captureLikes', mirrorDeletions: 'settings.mirror', ...(HAS_UPDATE_CHECK ? { updateCheck: 'settings.checkUpdates' as const } : {}) } as const;
const TOAST_MS = 60_000;

/** Say which of those the file would change, and change them only when told to. */
function askAboutPrefs(prefs: Partial<Omit<Settings, 'ai'>>) {
  const what = Object.entries(ASK_FIRST).flatMap(([k, label]) => {
    const on = prefs[k as keyof typeof ASK_FIRST];
    return on === undefined ? [] : [t(on ? 'settings.importPrefOn' : 'settings.importPrefOff', { name: t(label) })];
  });
  if (!what.length) return;
  toast(t('settings.importAskPrefs'), {
    description: what.join(' · '),
    duration: TOAST_MS,
    action: { label: t('settings.importUsePrefs'), onClick: () => void updateSettings(prefs).catch(() => toast.error(t('settings.importPrefsFailed'))) },
  });
}

/** One row a restore wrote, and what was there before (nothing for a new one). */
export interface Change<T, A = T> {
  before?: T;
  after: A;
}
/** Every change to a post gives it a new `updatedAt`, so that is all Undo has to keep of a whole restored library. */
type PostStamp = Pick<Bookmark, 'id' | 'updatedAt'>;

/** Undo for one table: only rows that still are what the restore wrote, and no new row in `inUse`. */
async function putBack<T extends { id: string }, A extends { id: string }>(table: EntityTable<T, 'id'>, changes: Change<T, A>[], untouched: (row: T, after: A) => boolean, inUse: ReadonlySet<unknown> = new Set()): Promise<number> {
  const rows = (await table.bulkGet(changes.map((c) => c.after.id) as never)) as Array<T | undefined>;
  const still = changes.filter((c, i) => rows[i] && untouched(rows[i], c.after) && (c.before || !inUse.has(c.after.id)));
  await table.bulkPut(still.flatMap((c) => (c.before ? [c.before] : [])));
  await table.bulkDelete(still.filter((c) => !c.before).map((c) => c.after.id) as never);
  return still.length;
}

/** Everything a restore wrote to the library, by table. */
export interface LibraryChanges {
  posts: Change<Bookmark, PostStamp>[];
  collections: Change<Collection>[];
  categories: Change<Category>[];
  recall: Change<RecallCard>[];
  dismissed: Change<Dismissed>[];
  linkMarks: Change<LinkMark>[];
}

export async function undoLibrary(c: LibraryChanges): Promise<number> {
  await settled();
  const count = await db.transaction('rw', [db.bookmarks, db.collections, db.categories, db.recall, db.dismissed, db.linkMarks], async () => {
    // The new time makes open pages notice.
    const updatedAt = await changeTime();
    let n = await putBack(db.bookmarks, c.posts.map(({ before, after }) => ({ after, before: before && { ...before, updatedAt } })), (row, after) => row.updatedAt === after.updatedAt);
    n += await putBack(db.collections, c.collections, same, new Set(await db.bookmarks.orderBy('collections').uniqueKeys()));
    n += await putBack(db.categories, c.categories, same, new Set(await db.bookmarks.orderBy('category').uniqueKeys()));
    n += await putBack(db.recall, c.recall, same);
    n += await putBack(db.linkMarks, c.linkMarks, same);
    return n + (await putBack(db.dismissed, c.dismissed, same));
  });
  invalidateCategories();
  return count;
}

/**
 * Restore a backup. Adds what is missing and fills in what is empty; it never
 * replaces newer work, and Ctrl+Z takes it back. A file with damaged rows is refused with a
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
  // A backup made by version 1.2.4 or older brings the dates that version got wrong.
  posts.rows = withRightDates(posts.rows);
  if (!posts.rows.length && (cut || data.bookmarks.length)) throw new Error(t(cut ? 'settings.importCutEmpty' : 'settings.importUnreadable'));
  const cols = readRows(data.collections, readCollection);
  const cats = readRows(data.categories, readCategory);
  const recallRows = readRows(data.recall, readRecallCard);
  const removed = readRows(data.dismissed, readDismissed);
  const marks = readRows(data.linkMarks, readLinkMark);
  const damage: BackupDamage = {
    bookmarks: posts.damaged,
    collections: cols.damaged,
    categories: cats.damaged,
    recall: recallRows.damaged,
    dismissed: removed.damaged,
    linkMarks: marks.damaged,
    links: posts.damaged ? data.bookmarks.filter((b) => isRow(b) && isWebUrl(b.url) && !attempt(() => readBookmark(b))).map((b) => b.url as string) : [],
    cut,
  };
  const damaged = PARTS.reduce((n, k) => n + damage[k], 0);
  if ((damaged || cut) && !skipDamaged) {
    const message = cut ? t('settings.importCut') : t('settings.importDamaged', { count: damaged });
    throw new DamagedBackupError(message, posts.rows.length, damage, () => importJson(file, { skipDamaged: true }));
  }

  // Selections hold posts and what those posts use, nothing else.
  const shared = data.scope === 'selection';
  const theirStats = shared ? null : readRecallStats(data.recallStats);
  const theirPrefs = !shared && isRow(data.recallPrefs) ? normalizePrefs(data.recallPrefs) : null;
  const theirSettings = readSettings(shared ? null : data.settings);
  const theirSearches = shared ? [] : readSavedSearches(data.savedSearches);

  // Preferences and streaks live outside IndexedDB: written first, put back if the library can't be (or on Undo).
  const undo: Array<() => Promise<number>> = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const replace = async <T extends object>(item: WxtStorageItem<T, any>, was: T, next: T) => {
    if (same(was, next)) return;
    undo.push(async () => {
      if (!sameDeep(await item.getValue(), next)) return 0;
      await item.setValue(was);
      return 1;
    });
    await item.setValue(next);
  };
  try {
    if (theirStats) {
      const was = await recallStatsItem.getValue();
      await replace(recallStatsItem, was, withDaysAhead(mergeRecallStats(normalizeStats(was), theirStats), was));
    }
    if (theirPrefs) {
      const was = await recallPrefsItem.getValue();
      const mine = normalizePrefs(was);
      await replace(recallPrefsItem, was, {
        ...mine,
        cardsPerDay: mine.cardsPerDay === DEFAULT_RECALL_PREFS.cardsPerDay ? theirPrefs.cardsPerDay : mine.cardsPerDay,
        // A choice made here stays; with none, the backup's choice comes as a whole.
        ...(mine.categories.length || mine.everything ? {} : { categories: theirPrefs.categories, everything: theirPrefs.everything }),
        hideFirst: mine.hideFirst && theirPrefs.hideFirst,
      });
    }
    if (theirSearches.length) {
      const was = readSavedSearches(await savedSearchesItem.getValue());
      await replace(savedSearchesItem, was, mergeSaved(was, theirSearches, mergeCollections(await db.collections.toArray(), cols.rows).ids));
    }
    const was = await getSettings();
    const patch = settingsPatch(was, theirSettings);
    if (!HAS_UPDATE_CHECK) delete patch.prefs.updateCheck;
    const ask: Partial<Omit<Settings, 'ai'>> = {};
    for (const k of Object.keys(ASK_FIRST) as Array<keyof typeof ASK_FIRST>) {
      if (patch.prefs[k] !== undefined) ask[k] = patch.prefs[k];
      delete patch.prefs[k];
    }
    const settings = Object.keys(patch.prefs).length + Object.keys(patch.ai).length > 0;
    if (settings) {
      // Each preference on its own: one changed since stays.
      const back = <T extends object>(now: T, wrote: Partial<T>, old: T) => Object.fromEntries((Object.keys(wrote) as Array<keyof T>).filter((k) => now[k] === wrote[k]).map((k) => [k, old[k]])) as Partial<T>;
      undo.push(async () => {
        await updateSettings((s) => ({ ...back(s, patch.prefs, was), ai: { ...s.ai, ...back(s.ai, patch.ai, was.ai) } }));
        return 1;
      });
      await updateSettings((s) => ({ ...patch.prefs, ai: { ...s.ai, ...patch.ai } }));
    }
    await settled();
    const { changes, ...library } = await writeLibrary(posts.rows, cols.rows, cats.rows, recallRows.rows, shared ? [] : removed.rows, shared ? [] : marks.rows, shared);
    invalidateCategories();
    let undoId: number | undefined;
    if (undo.length || Object.values(changes).some((c) => c.length)) {
      const run = async () => {
        let n = await undoLibrary(changes);
        for (const back of undo) n += await back();
        return n;
      };
      undoId = pushUndo({ label: t('settings.backupRestored'), ids: [], run }).id;
    }
    // After the caller's own toast, so the question lies on top of the pile.
    setTimeout(() => {
      if (library.removed) toast(t('settings.importedRemoved', { count: library.removed }), { duration: 20_000 });
      askAboutPrefs(ask);
    });
    return { ...library, settings, undoId };
  } catch (cause) {
    for (const back of undo.reverse()) await back().catch(() => undefined);
    throw new Error(t('settings.importWriteFailed'), { cause });
  }
}

function writeLibrary(posts: Bookmark[], collections: Collection[], categories: Category[], cards: RecallCard[], removed: Dismissed[], marks: LinkMark[], shared: boolean): Promise<Omit<ImportResult, 'settings' | 'undoId'> & { changes: LibraryChanges }> {
  return db.transaction('rw', [db.bookmarks, db.collections, db.categories, db.recall, db.dismissed, db.linkMarks], async () => {
    /** What a write changes, for Undo. */
    const changed = <T extends { id: string }>(before: readonly (T | undefined)[], after: readonly T[]): Change<T>[] => {
      const was = new Map(before.flatMap((r) => (r ? [[r.id, r] as const] : [])));
      return after.map((r) => ({ before: was.get(r.id), after: r })).filter((c) => !c.before || !same(c.before, c.after));
    };
    const changes: LibraryChanges = { posts: [], collections: [], categories: [], recall: [], dismissed: [], linkMarks: [] };
    const myCols = await db.collections.toArray();
    const cols = mergeCollections(myCols, collections);
    await db.collections.bulkPut(cols.put);
    changes.collections = changed(myCols, cols.put);

    // The same post twice in a file is one post.
    const incoming = new Map<string, Bookmark>();
    for (const b of posts) {
      const post = cols.ids.size ? { ...b, collections: uniq(b.collections.map((c) => cols.ids.get(c) ?? c)) } : b;
      const twin = incoming.get(b.id);
      incoming.set(b.id, !twin ? post : post.updatedAt > twin.updatedAt ? mergeBookmark(post, twin) : mergeBookmark(twin, post));
    }
    const existing = new Map((await db.bookmarks.bulkGet([...incoming.keys()])).filter((b): b is Bookmark => !!b).map((b) => [b.id, b]));
    // Stamped so open screens pick the rows up; rows the backup doesn't change are not touched.
    const now = await changeTime();
    const put: Bookmark[] = [];
    let joinedNotes = 0;
    for (const b of incoming.values()) {
      const mine = existing.get(b.id);
      const next = mine ? mergeBookmark(mine, b, shared) : b;
      if (mine && next.note !== mine.note && next.note !== b.note) joinedNotes++;
      if (!mine || !same(next, mine)) put.push({ ...next, updatedAt: now });
    }
    if (categories.length) {
      const myCats = await db.categories.toArray();
      const merged = mergeCategories(myCats, categories);
      await db.categories.bulkPut(merged);
      changes.categories = changed(myCats, merged);
    }
    // A collection or category that could not be read must not leave posts pointing at nothing.
    const knownCols = new Set((await db.collections.toCollection().primaryKeys()) as string[]);
    const knownCats = new Set((await db.categories.toCollection().primaryKeys()) as string[]);
    for (const b of put) {
      if (b.collections.some((c) => !knownCols.has(c))) b.collections = b.collections.filter((c) => knownCols.has(c));
      if (knownCats.size && !knownCats.has(b.category)) Object.assign(b, { category: FALLBACK_CATEGORY_ID, categorySource: 'rule' });
    }
    await db.bookmarks.bulkPut(put);
    changes.posts = put.map((b) => ({ before: existing.get(b.id), after: { id: b.id, updatedAt: now } }));

    if (removed.length) {
      // Posts in the library win: whoever restores or saves a post wants it.
      const ids = removed.map((d) => d.id);
      const [here, known] = await Promise.all([db.bookmarks.bulkGet(ids), db.dismissed.bulkGet(ids)]);
      const news = removed.filter((_, i) => !here[i] && !known[i]);
      await db.dismissed.bulkPut(news);
      changes.dismissed = changed([], news);
    }

    if (marks.length) {
      // The last word on each link, whichever side it was said on.
      const latest = new Map<string, LinkMark>();
      for (const m of marks) if (m.at >= (latest.get(m.id)?.at ?? -Infinity)) latest.set(m.id, m);
      const mine = await db.linkMarks.bulkGet([...latest.keys()]);
      const take = [...latest.values()].filter((m, i) => m.at > (mine[i]?.at ?? -Infinity));
      await db.linkMarks.bulkPut(take);
      changes.linkMarks = changed(mine, take);
    }

    let recall = 0;
    if (cards.length) {
      // Only cards for posts that exist; keep whichever side was reviewed more recently.
      const ids = [...new Set(cards.map((c) => c.id))];
      const inLibrary = new Set((await db.bookmarks.where('id').anyOf(ids).primaryKeys()) as string[]);
      const mine = new Map((await db.recall.bulkGet(ids)).filter((c): c is RecallCard => !!c).map((c) => [c.id, c]));
      // From a selection, only for posts that are new or the very same row (see mergeBookmark).
      const wanted = (id: string) => !shared || !existing.has(id) || sameRow(existing.get(id)!, incoming.get(id) ?? existing.get(id)!);
      // "Not useful" archives a post, and taking it out of the archive takes that back (see unarchived in lib/actions).
      const after = new Map([...existing.values(), ...put].map((b) => [b.id, b]));
      const takenBack = (c: RecallCard) => c.state === 'done' && c.lastRating === 'notUseful' && after.get(c.id)?.archived === 0;
      const take = cards.filter((c) => inLibrary.has(c.id) && wanted(c.id) && !takenBack(c) && (!mine.has(c.id) || newerThan(c.lastReviewedAt, mine.get(c.id)!.lastReviewedAt)));
      await db.recall.bulkPut(take);
      changes.recall = changed([...mine.values()], take);
      recall = take.length;
    }
    return { bookmarks: incoming.size, added: incoming.size - existing.size, updated: existing.size, collections: changes.collections.length, recall, joinedNotes, removed: changes.dismissed.filter((c) => !isFolderMark(c.after.id)).length, changes };
  });
}
