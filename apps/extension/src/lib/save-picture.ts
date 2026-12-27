import { format } from 'date-fns';
import { download } from './export';
import { isValidTime, mediaUrl } from './format';
import type { Author, Media } from './types';

/** The post a picture belongs to: what its file is named after, and where the original can be seen. */
export interface MediaPost {
  id: string;
  url: string;
  createdAt: number;
  author: Pick<Author, 'handle' | 'name'>;
  media: Media[];
}

/** "jane-2026-03-14-2.jpg": who, when, and which of the post's pictures (left out when there is one). */
export function pictureName(post: MediaPost, m: Media, type = ''): string {
  const at = post.media.length > 1 ? post.media.findIndex((x) => x.url === m.url) + 1 : 0;
  const who = post.author.handle.replace(/[^\w-]/g, '') || 'post';
  const ext = /image\/(png|webp|gif)/.exec(type)?.[1] ?? (type ? 'jpg' : (/(?:\.|format=)(png|webp|gif)\b/.exec(m.url)?.[1] ?? 'jpg'));
  return [who, isValidTime(post.createdAt) ? format(post.createdAt, 'yyyy-MM-dd') : '', at || ''].filter(Boolean).join('-') + `.${ext}`;
}

/** X's picture server, or the sample pictures that come with twtdash. */
const KNOWN = /^(?:https:\/\/pbs\.twimg\.com\/|\/demo\/)/;

/** The picture as it was posted. X's image server lets any page read it, so this needs no permission; it is sent no cookies. */
async function original(m: Media): Promise<Blob> {
  if (!KNOWN.test(m.url)) throw new Error('not from X');
  // Asked anew: what the page's own <img> left in the cache may lack the header that allows reading it.
  const get = (size: 'orig' | 'large') => fetch(mediaUrl(m.url, size), { cache: 'reload', credentials: 'omit', referrerPolicy: 'no-referrer' });
  let res = await get('orig');
  if (res.status === 404) res = await get('large');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const blob = await res.blob();
  if (!blob.type.startsWith('image/')) throw new Error('not a picture');
  return blob;
}

/** False: it could not be fetched. */
export async function savePicture(post: MediaPost, m: Media): Promise<boolean> {
  try {
    const blob = await original(m);
    download(pictureName(post, m, blob.type), blob, blob.type);
    return true;
  } catch {
    return false;
  }
}

export const canCopyPicture = () => typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write;

/** The clipboard takes PNG only. */
async function png(m: Media): Promise<Blob> {
  const blob = await original(m);
  if (blob.type === 'image/png') return blob;
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/png' });
}

export async function copyPicture(m: Media): Promise<boolean> {
  try {
    // A promise: the click still counts as the person's own while the picture loads.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png(m) })]);
    return true;
  } catch {
    return false;
  }
}

/** Where the picture, or the video when X gave its file, can be opened by itself. */
export const originalUrl = (m: Media) => (m.type !== 'photo' && m.videoUrl) || mediaUrl(m.url, 'orig');
