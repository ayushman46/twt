import type { Facet, TweetData } from './types';

/** Only spaces before the "1/", never line breaks: `^\s*` tries every blank line again from each one, seconds of work on a long post. */
const THREAD_RE = /🧵|\(1\/\d+\)|^[^\S\r\n\u2028\u2029]*1\s*[/.)]\s|^[^\S\r\n\u2028\u2029]*1\/\d*\s/im;

/**
 * The word itself counts only where it announces one, not in "the main thread" or "great thread by Paul":
 * "Thread:" and "A short thread on pricing" at the start of a line, "(a thread)", ", a thread" at the end of one, "thread 👇".
 */
const THREAD_WORD_RE = new RegExp(
  [
    '^ {0,3}(?:an? )?(?:(?:short|quick|little|mini|long|big) )?thread(?: {0,2}(?::|[-\u2013\u2014] )| (?:on|about)\\b|[ .!\u2026]{0,4}$)',
    '[(\\[](?:an? )?(?:(?:short|quick|little|mini|long|big) )?thread[)\\]]',
    '[.,:;!?\u2026\u2013\u2014-] {1,2}(?:an? )?(?:(?:short|quick|little|mini|long|big) )?thread[ .:!\u2026]{0,4}$',
    '\\ba (?:(?:short|quick|little|mini|long|big) )?thread {0,2}:$',
    '\\bthread[ .:!\u2026]{0,4}(?:\u{1F447}|\u2b07|\u2193)',
  ].join('|'),
  'imu',
);

export function isThread(t: TweetData): boolean {
  if (t.isReply && t.replyTo && t.replyTo.toLowerCase() === t.author.handle.toLowerCase()) return true;
  return THREAD_RE.test(t.text) || THREAD_WORD_RE.test(t.text);
}

export function computeFacets(t: TweetData): Facet[] {
  const f = new Set<Facet>();
  if (t.media.length) f.add('media');
  if (t.media.some((m) => m.type === 'photo')) f.add('image');
  if (t.media.some((m) => m.type === 'video')) f.add('video');
  if (t.media.some((m) => m.type === 'gif')) f.add('gif');
  if (t.links.length || t.card) f.add('link');
  if (t.poll) f.add('poll');
  if (t.quoted) f.add('quote');
  if (t.isReply) f.add('reply');
  if (t.article) f.add('article');
  if (t.isNote || t.text.length > 600 || t.article) f.add('long');
  if (isThread(t)) f.add('thread');
  return [...f];
}

export const FACET_LABELS: Record<Facet, string> = {
  media: 'Media',
  image: 'Images',
  video: 'Videos',
  gif: 'GIFs',
  link: 'Links',
  thread: 'Threads',
  long: 'Long reads',
  article: 'Articles',
  poll: 'Polls',
  quote: 'Quotes',
  reply: 'Replies',
};
