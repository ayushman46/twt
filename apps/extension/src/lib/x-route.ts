/** What an address on X shows, in the old site and in the rebuilt one. The one place that knows X's addresses. */
import type { Source } from './types';

export type XRoute = 'bookmark' | 'folder' | 'like' | 'signedOut' | 'locked';

/** `path`: without the query, which can hold a language and more. */
export function routeKind(path: string): XRoute | undefined {
  if (/^\/i\/(?:history\/)?bookmarks\/\d+\/?$/.test(path)) return 'folder';
  if (/^\/i\/(?:history(?:\/bookmarks)?|bookmarks(?:\/all)?)\/?$/.test(path)) return 'bookmark';
  if (/^\/i\/history\/likes\/?$/.test(path) || /^\/\w{1,15}\/likes\/?$/.test(path)) return 'like';
  if (/^\/i\/(?:flow\/(?:login|signup)|jf\/onboarding)(?:\/|$)|^\/(?:login|logout)(?:\/|$)/.test(path)) return 'signedOut';
  if (/^\/account\/access(?:\/|$)/.test(path)) return 'locked';
  return undefined;
}

/** The folder whose list this address shows. */
export const folderOfRoute = (path: string): string | undefined => path.match(/^\/i\/(?:history\/)?bookmarks\/(\d+)\/?$/)?.[1];

export const X_ORIGIN = 'https://x.com';
/** X sends the new site's users on to /i/history; the old site needs this one. */
export const BOOKMARKS_PATH = '/i/bookmarks';
/** Of the new site, where profiles have no likes any more. */
export const LIKES_PATH = '/i/history/likes';
/** Of the old site. */
export const profileLikesPath = (handle: string) => `/${handle}/likes`;

export const listPath = (source: Source): string => (source === 'like' ? LIKES_PATH : BOOKMARKS_PATH);
/** X's login page, coming back to the list afterwards. Both versions know this address. */
export const loginPath = (back: string) => `/i/flow/login?redirect_after_login=${encodeURIComponent(back)}`;

/** An address as a kind of place, without the names and numbers in it: for reports. */
export function routePattern(path: string): string {
  const kind = routeKind(path);
  if (kind === 'folder') return path.replace(/\d+/, '<id>');
  if (kind === 'like' && !path.startsWith('/i/')) return '/<handle>/likes';
  // What follows these can be anything.
  if (kind === 'signedOut' || kind === 'locked') return path.match(/^\/(?:i\/(?:flow\/(?:login|signup)|jf\/onboarding)|login|logout|account\/access)/)![0];
  return kind ? path : /^\/home\/?$/.test(path) ? '/home' : 'other';
}
