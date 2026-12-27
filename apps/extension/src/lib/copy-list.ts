/**
 * "Copy as list": saved posts the way they look right in an email, a document, Slack or Notion. Rich text and plain
 * text go on the clipboard together, and the app they are pasted into takes the one it knows.
 *
 * The posts keep the order they are given in. Names and words come from strangers, or from a file somebody made:
 * everything is escaped, the few tags are written here, and only http(s) addresses become links.
 */
import { toast } from 'sonner';
import { postDir, wholeUrl } from '@/components/TweetText';
import { t } from '@/i18n/core';
import { fullText, linksBeside, postUrl, writeClipboard } from './export';
import { plain } from './for-ai';
import { fmtDate, isXTime } from './format';
import type { Bookmark } from './types';

const ENTITY: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ENTITY[c]!);

const ADDRESS = /https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'"]/gi;

/** Words as HTML, with the addresses in them as links and their line breaks kept. */
function rich(s: string): string {
  let out = '';
  let last = 0;
  ADDRESS.lastIndex = 0;
  for (let m = ADDRESS.exec(s); m; m = ADDRESS.exec(s)) {
    // The brackets at its end are weighed one by one: a wall of them would take minutes.
    const url = wholeUrl(s.slice(m.index, m.index + 2048), 0, m[0]);
    ADDRESS.lastIndex = m.index + url.length;
    out += `${esc(s.slice(last, m.index))}<a href="${esc(url)}">${esc(url)}</a>`;
    last = m.index + url.length;
  }
  return (out + esc(s.slice(last))).replace(/\n/g, '<br>');
}

/** Half an emoji from a broken file, on which some apps refuse the whole paste. */
const whole = (s: string | undefined) => plain(s).replace(/\p{Surrogate}/gu, '\uFFFD').trim();
const line = (s: string | undefined) => whole(s).replace(/\s+/g, ' ');

const RTL_END = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}][^\p{L}]*$/u;

export interface PostList {
  text: string;
  html: string;
}

/** `notes`: the person's own note goes under each post. */
export function buildList(posts: readonly Bookmark[], { notes = false }: { notes?: boolean } = {}): PostList {
  const text: string[] = [];
  const html: string[] = [];
  for (const b of posts) {
    const handle = /^\w{1,15}$/.test(b.author.handle) ? `@${b.author.handle}` : '';
    const name = line(b.author.name);
    // A post known only by its link may have no name, and one from X can have its handle as its name.
    const who = name && name.replace(/^@/, '') !== b.author.handle ? name : handle;
    const beside = [who !== handle && handle ? ` (${handle})` : '', isXTime(b.createdAt) ? fmtDate(b.createdAt, { day: 'numeric', month: 'short', year: 'numeric' }) : ''];
    const date = beside[1] && who ? `, ${beside[1]}` : beside[1]!;
    const url = postUrl(b.url, b.author.handle, b.id);
    const said = whole(fullText(b)) || (b.media.length ? t('export.mediaPost') : '');
    const words = [said, ...linksBeside(b, said).map(line)].filter(Boolean).join('\n');
    const note = notes ? whole(b.note) : '';
    // Digits after a name in Arabic or Hebrew would be drawn on its other side: a mark ends its direction.
    const turned = RTL_END.test(who) && !beside[0] && date ? '\u200e' : '';
    text.push([`${who}${turned}${beside[0]}${date}`, words, url, note && `${t('export.note')}: ${note}`].filter(Boolean).join('\n'));
    html.push(
      [
        who || date ? `<p>${who ? `<strong>${turned ? `<bdi>${esc(who)}</bdi>` : esc(who)}</strong>` : ''}${esc(`${beside[0]}${date}`)}</p>` : '',
        words && `<blockquote dir="${postDir(b.lang)}">${words.split(/\n\s*\n/).map((p) => `<p>${rich(p)}</p>`).join('')}</blockquote>`,
        `<p><a href="${esc(url)}">${esc(url)}</a></p>`,
        note && `<p><strong>${esc(t('export.note'))}:</strong> ${rich(note)}</p>`,
      ].join(''),
    );
  }
  return { text: text.join('\n\n'), html: html.join('') };
}

/** Whether any of these posts has a note of the person's own. */
export const hasNotes = (posts: readonly Pick<Bookmark, 'note'>[]) => posts.some((b) => b.note.trim());

/** The posts in the order of the list on screen; those that are not in it come after, in the order they were chosen. */
export function asShown<T extends { id: string }>(chosen: readonly T[], list: readonly { id: string }[]): T[] {
  if (chosen.length < 2) return [...chosen];
  const left = new Map(chosen.map((b) => [b.id, b]));
  const out: T[] = [];
  for (const { id } of list) {
    const b = left.get(id);
    if (!b) continue;
    out.push(b);
    left.delete(id);
  }
  return [...out, ...left.values()];
}

/** Copy, and say what was copied and whether the notes went along. */
export async function copyAsList(posts: readonly Bookmark[], { notes = false }: { notes?: boolean } = {}): Promise<boolean> {
  const { text, html } = buildList(posts, { notes });
  if (!(await writeClipboard(text, html))) {
    toast.error(t('export.copyFailed'), { description: t('copyList.failedDesc') });
    return false;
  }
  const own = hasNotes(posts) ? t(notes ? 'export.notesIn' : 'export.notesOut', { count: posts.length }) : '';
  toast.success(t('forAi.copied', { count: posts.length }), { description: [t('copyList.hint'), own].filter(Boolean).join(' ') });
  return true;
}
