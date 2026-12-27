import { Fragment, useMemo, type MouseEvent, type ReactNode } from 'react';
import { t } from '@/i18n';
import { isLinkOnly } from '@/lib/from-file';
import type { Bookmark } from '@/lib/types';
import { cn } from './ui/primitives';

const TOKEN_RE = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]'"])|(@\w{1,15})|(#(?=[\p{N}_]*\p{L})[\p{L}\p{N}_]+)|(\$[A-Za-z]{1,6}\b)/gu;

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const LETTER = '[\\p{L}\\p{N}_]';
/** Search takes these for one another (`foldText`), so a mark does too. */
const HYPHEN = /[-\u2010\u2011\u2212]/g;
const termRe = (w: string) => escapeRe(w).replace(HYPHEN, '[-\\u2010\\u2011\\u2212]');

/**
 * What to mark for these search words. A Latin word or a number is marked where a word begins ("fund" in "funding"
 * and "#fund", not in "refund"), and one of up to three characters only as a whole word: "ai" is not in "train".
 * Other scripts join words and endings in their own ways, so there every match counts.
 */
export function highlightRegex(terms: string[] | undefined): RegExp | null {
  const words = (terms ?? []).map((x) => x.trim()).filter((x) => x.length > 1);
  if (!words.length) return null;
  const parts = words.sort((a, b) => b.length - a.length).map((w) => (/^[\p{Script=Latin}0-9]/u.test(w) ? `(?<!${LETTER})${termRe(w)}${w.length <= 3 ? `(?!${LETTER})` : ''}` : termRe(w)));
  return new RegExp(`(${parts.join('|')})`, 'giu');
}

export function Highlight({ text, re }: { text: string; re: RegExp | null }) {
  if (!re) return <>{text}</>;
  const parts = text.split(re);
  return (
    <>
      {parts.map((p, i) => (i % 2 === 1 ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>))}
    </>
  );
}

/** About how much of a post stands before the word that was looked for. */
const LEAD_IN = 60;

/** A post on one line for a list of results, starting shortly before the first match so that the match is in view. `lead`: how much may stand before it. */
export function excerpt(text: string, re: RegExp | null, max = 280, lead = LEAD_IN): string {
  const line = text.replace(/\s+/g, ' ').trim();
  const at = re ? line.search(re) : -1;
  if (at <= lead) return line.slice(0, max);
  // Begin with a whole word; in a script without spaces, with a whole character.
  const space = line.indexOf(' ', at - lead);
  let from = space >= 0 && space < at ? space + 1 : at - lead;
  if (/[\udc00-\udfff]/.test(line[from]!)) from++;
  return `… ${line.slice(from, from + max)}`;
}

const CLOSING = /[.,;:!?']*([)\]])/y;

/** The address that starts with `url` at `at`, with the brackets at its end that belong to it: "…/Raft_(algorithm)" and "…/Apple_(Inc.)", but not the last one of "(see …/x)". */
export function wholeUrl(text: string, at: number, url: string): string {
  let out = url;
  for (;;) {
    CLOSING.lastIndex = at + out.length;
    const m = CLOSING.exec(text);
    if (!m) return out;
    const close = m[1]!;
    if (out.split(close === ')' ? '(' : '[').length <= out.split(close).length) return out;
    out += m[0];
  }
}

function displayUrl(url: string): string {
  const s = url.replace(/^https?:\/\/(www\.)?/, '');
  return s.length > 34 ? s.slice(0, 32) + '…' : s;
}

/** `text`, no longer than `max` characters, ending with a whole word. */
export function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max);
  const space = /\s/.test(text[max]!) ? max : head.search(/\s\S*$/);
  // An address, or a script without spaces: cut between characters, never inside one.
  const at = space > 0 && max - space <= 30 ? space : /[\ud800-\udbff]$/.test(head) ? max - 1 : max;
  return `${head.slice(0, at).replace(/[\s.,;:–—-]+$/, '')}…`;
}

/** What a post says, for a screen reader: one line of at most `max` characters, each address as its site's name. */
export function postSummary(b: Pick<Bookmark, 'text' | 'card' | 'article' | 'quoted'>, max: number): string {
  const words = b.text || b.card?.title || b.article?.title || b.quoted?.text || t(isLinkOnly(b) ? 'card.linkOnly' : 'common.mediaPost');
  const line = words.replace(/https?:\/\/(?:www\.)?([^\s/?#]+)[^\s]*/gi, '$1').replace(/\s+/g, ' ').trim();
  return cutAtWord(line, max);
}

interface TweetTextProps {
  text: string;
  highlight?: string[];
  className?: string;
  /** Addresses in full, so that copied text has whole ones. */
  fullLinks?: boolean;
  /** Without it, hashtags are plain text: there is nothing for them to do. */
  onHashtag?: (tag: string) => void;
  onMention?: (handle: string) => void;
  /** The post's language from X ("und" when unknown), so screen readers use the right voice. */
  lang?: string;
}

/** A BCP 47 tag for the `lang` attribute, or undefined when X didn't know the language. */
export function postLang(lang: string | undefined): string | undefined {
  // X also uses private codes: qme (media only), qht (hashtags only), zxx (no text). Those aren't languages.
  if (!lang || /^(und|zxx|mis|mul|q[a-t][a-z])$/.test(lang)) return undefined;
  return /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(lang) ? lang : undefined;
}

/** Written from right to left. */
const RTL = /^(ar|he|iw|fa|ur|ps|sd|ug|yi|ckb|dv)(-|$)/;
/** The `dir` of a post's own words. "auto" goes by the first letter, and an Arabic post may open with a Latin name. */
export const postDir = (lang: string | undefined): 'rtl' | 'auto' => (lang && RTL.test(lang) ? 'rtl' : 'auto');

export function TweetText({ text, highlight, className, fullLinks, onHashtag, onMention, lang }: TweetTextProps) {
  const re = useMemo(() => highlightRegex(highlight), [highlight]);
  const nodes = useMemo(() => {
    const out: ReactNode[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    TOKEN_RE.lastIndex = 0;
    let i = 0;
    const stop = (e: MouseEvent) => e.stopPropagation();
    while ((m = TOKEN_RE.exec(text))) {
      if (m.index > last) out.push(<Highlight key={i++} text={text.slice(last, m.index)} re={re} />);
      let [token] = m;
      if (m[1]) {
        token = wholeUrl(text, m.index, token);
        TOKEN_RE.lastIndex = m.index + token.length;
        out.push(
          <a key={i++} href={token} target="_blank" rel="noreferrer noopener" onClick={stop} className="text-accent hover:underline" title={token}>
            <Highlight text={fullLinks ? token : displayUrl(token)} re={re} />
          </a>,
        );
      } else if (m[2]) {
        const handle = token.slice(1);
        out.push(
          <a
            key={i++}
            href={`https://x.com/${handle}`}
            target="_blank"
            rel="noreferrer noopener"
            onClick={(e) => {
              e.stopPropagation();
              // Ctrl, Cmd or Shift with a click opens the profile, as with any link.
              if (onMention && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                e.preventDefault();
                onMention(handle);
              }
            }}
            className="text-accent hover:underline"
          >
            <Highlight text={token} re={re} />
          </a>,
        );
      } else if (!onHashtag) {
        out.push(<Highlight key={i++} text={token} re={re} />);
      } else {
        out.push(
          <button
            key={i++}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onHashtag(token);
            }}
            className="cursor-pointer text-accent hover:underline"
          >
            <Highlight text={token} re={re} />
          </button>,
        );
      }
      last = m.index + token.length;
    }
    if (last < text.length) out.push(<Highlight key={i++} text={text.slice(last)} re={re} />);
    return out;
  }, [text, re, fullLinks, onHashtag, onMention]);

  return (
    <div lang={postLang(lang)} dir={postDir(lang)} className={cn('break-words whitespace-pre-wrap', className)}>
      {nodes}
    </div>
  );
}
