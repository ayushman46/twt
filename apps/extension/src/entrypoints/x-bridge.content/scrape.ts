import { snowflakeToMs, tweetUrl } from '@/lib/parse';
import type { Media, TweetData } from '@/lib/types';
import { routeKind } from '@/lib/x-route';

/**
 * Last-resort capture from the rendered page, used when a post was bookmarked
 * before we saw its data in a response. Stored as `partial` and refreshed on
 * the next sync.
 */
export function scrapeTweet(tweetId: string): TweetData | undefined {
  const anchor = document.querySelector<HTMLAnchorElement>(`article a[href*="/status/${tweetId}"]`);
  const article = anchor?.closest('article');
  if (!article) return undefined;

  const text = (article.querySelector<HTMLElement>('[data-testid="tweetText"]')?.innerText ?? '').trim();
  const userBox = article.querySelector('[data-testid="User-Name"]');
  const handleHref = userBox?.querySelector<HTMLAnchorElement>('a[href^="/"]')?.getAttribute('href') ?? '';
  const handle = handleHref.replace(/^\//, '').split('/')[0] ?? '';
  const name = (userBox?.querySelector('span')?.textContent ?? handle).trim();
  const avatar = article.querySelector<HTMLImageElement>('[data-testid="Tweet-User-Avatar"] img')?.src ?? '';
  const datetime = article.querySelector(`a[href*="/status/${tweetId}"] time`)?.getAttribute('datetime');
  const media: Media[] = Array.from(article.querySelectorAll<HTMLImageElement>('[data-testid="tweetPhoto"] img'))
    .map((img) => ({ type: 'photo' as const, url: img.src.replace(/name=\w+/, 'name=large') }))
    .filter((m) => m.url.startsWith('https://'));

  return {
    id: tweetId,
    url: tweetUrl(handle, tweetId),
    text,
    lang: 'und',
    createdAt: (datetime ? Date.parse(datetime) : NaN) || snowflakeToMs(tweetId) || Date.now(),
    author: { id: '', name, handle, avatar, verified: false },
    media,
    links: [],
    hashtags: Array.from(text.matchAll(/#([\p{L}\p{N}_]+)/gu), (m) => m[1]!),
    mentions: Array.from(text.matchAll(/@(\w{1,15})/g), (m) => m[1]!),
    metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
    isReply: false,
    isNote: false,
  };
}

/** The logged-in user's handle from X's navigation bar. The rebuilt site doesn't mark it there: then it is not known. */
export function findViewerHandle(): string | null {
  const href = document.querySelector<HTMLAnchorElement>('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute('href');
  const handle = href?.replace(/^\//, '').split('/')[0];
  return handle && /^\w{1,15}$/.test(handle) ? handle : null;
}

/** The number of the account, from X's cookie. It can stay there after a logout. */
export const accountNumber = (): string | undefined => document.cookie?.match(/(?:^|;\s*)twid=(?:"|%22)?u(?:=|%3D)(\d+)/i)?.[1];

/**
 * Somebody is logged in, though the page does not say who: the rebuilt site. X's cookie holds an account number, and this is
 * a page X shows to nobody else. (It can look so for a while on the way to the login page: ask more than once, and for longer
 * while there are no posts on it.)
 */
export function isLoggedIn(): boolean {
  if (siteVersion() !== 'rebuilt' || isLoggedOut()) return false;
  const kind = routeKind(location.pathname);
  return (kind === 'bookmark' || kind === 'folder' || kind === 'like' || location.pathname === '/home') && !!accountNumber();
}
export const showsPosts = (): boolean => !!document.querySelector('article');

export function isLoggedOut(): boolean {
  const p = location.pathname;
  if (routeKind(p) === 'signedOut') return true;
  if (document.querySelector('[data-testid="loginButton"], a[href="/login"][role="link"][data-testid]')) return true;
  // The rebuilt site can ask for the password at any address; in the settings it does so of people who are logged in.
  return !p.startsWith('/settings') && !!document.querySelector('input[type="password"]');
}

/** X wants its user to do something first: the account is locked, or it asks whether a person is there. twtdash leaves that to them. */
export function isHeldUp(): boolean {
  if (routeKind(location.pathname) === 'locked') return true;
  const asks = document.querySelector<HTMLElement>('#challenge-form, iframe[src*="arkoselabs.com"], iframe[src*="challenges.cloudflare.com"], iframe[id*="arkose"]');
  // X keeps such frames on ordinary pages too, out of sight.
  const box = asks?.getBoundingClientRect?.();
  return !!box && box.width > 50 && box.height > 50;
}

/** Something of X's own lies over the page: a question, a notice. Only its user can say what to do with it. */
export function isCovered(): boolean {
  return [...document.querySelectorAll<HTMLElement>('[aria-modal="true"], dialog[open]')].some((d) => {
    const box = d.getBoundingClientRect?.();
    return !!box && box.width > 200 && box.height > 100;
  });
}

/** Which of X's two sites this page is. Decided for each page: X moves accounts from one to the other, and back. */
export function siteVersion(): 'classic' | 'rebuilt' | 'unknown' {
  if (document.documentElement.hasAttribute?.('data-app-version')) return 'rebuilt';
  return document.querySelector('[data-testid="primaryColumn"]') ? 'classic' : 'unknown';
}

/**
 * X's button to load a failed page again. Its label is in the user's language, so with `failed` (the
 * last timeline request did fail) it is found by place: the only plain text button after the last post.
 * Anything with a menu, a label for screen readers or a test id is one of X's own controls.
 */
export function findRetryButton(failed = false): HTMLElement | null {
  const scope = document.querySelector('[data-testid="primaryColumn"]') ?? document.querySelector('main') ?? document;
  const candidates = [...scope.querySelectorAll<HTMLElement>('button, [role="button"]')];
  for (const b of candidates) {
    const t = (b.textContent ?? '').trim().toLowerCase();
    // A video that did not load has such a button too, inside its post.
    if ((t === 'retry' || t === 'try again') && !b.closest('article')) return b;
  }
  if (!failed) return null;
  const last = [...scope.querySelectorAll('article')].at(-1);
  const plain = candidates.filter(
    (b) =>
      (b.textContent ?? '').trim() &&
      !b.closest('article, nav, header, form, [role="tablist"], [role="menu"], [role="dialog"]') &&
      !['aria-haspopup', 'aria-label', 'data-testid', 'href'].some((a) => b.hasAttribute(a)) &&
      (!last || !!(last.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)),
  );
  return plain.length === 1 ? plain[0]! : null;
}
