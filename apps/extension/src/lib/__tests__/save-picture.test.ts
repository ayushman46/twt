/** Saving and copying a post's picture: what is asked of X, and what the file is called. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { MediaGrid } from '@/components/Media';
import { en } from '@/i18n/en';
import { copyPicture, originalUrl, pictureName, savePicture, type MediaPost } from '../save-picture';
import type { Media } from '../types';

const got = vi.hoisted(() => ({ files: [] as string[] }));
vi.mock('../export', () => ({ download: (name: string) => void got.files.push(name) }));
afterEach(() => {
  vi.unstubAllGlobals();
  got.files = [];
});

const a: Media = { type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' };
const b: Media = { type: 'photo', url: 'https://pbs.twimg.com/media/b.png' };
const post = (media: Media[], p: Partial<MediaPost> = {}): MediaPost => ({ id: '1', url: 'https://x.com/jane/status/1', createdAt: new Date(2026, 2, 14, 12).getTime(), author: { handle: 'jane_doe', name: 'J' }, media, ...p });

it('names the file after the author, the day and the picture', () => {
  expect(pictureName(post([a]), a)).toBe('jane_doe-2026-03-14.jpg');
  expect(pictureName(post([a, b]), b)).toBe('jane_doe-2026-03-14-2.png');
  // As it came, whatever its address says. Another object with the same address is the same picture.
  expect(pictureName(post([a, b]), { ...b, width: 5 }, 'image/jpeg')).toBe('jane_doe-2026-03-14-2.jpg');
  expect(pictureName(post([a], { createdAt: 0, author: { handle: '', name: '' } }), a)).toMatch(/^post(-1970-01-01)?\.jpg$/);
  expect(pictureName(post([a], { author: { handle: '../../x', name: '' } }), a)).toBe('x-2026-03-14.jpg');
});

it('asks for the original, without cookies, and takes the large one where there is none', async () => {
  const asked: Array<[string, RequestInit]> = [];
  vi.stubGlobal('fetch', async (u: string, o: RequestInit) => {
    asked.push([u, o]);
    return u.includes('name=orig') ? new Response('', { status: 404 }) : new Response(new Blob(['x'], { type: 'image/jpeg' }));
  });
  expect(await savePicture(post([a]), a)).toBe(true);
  expect(asked.map(([u]) => u)).toEqual(['https://pbs.twimg.com/media/a?format=jpg&name=orig', 'https://pbs.twimg.com/media/a?format=jpg&name=large']);
  expect(asked[0]![1]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
  expect(got.files).toEqual(['jane_doe-2026-03-14.jpg']);
});

it('says so when it cannot be had, and saves no error page as a picture', async () => {
  vi.stubGlobal('fetch', async () => new Response(new Blob(['<html>'], { type: 'text/html' })));
  expect(await savePicture(post([a]), a)).toBe(false);
  vi.stubGlobal('fetch', async () => Promise.reject(new TypeError('offline')));
  expect(await savePicture(post([a]), a)).toBe(false);
  expect(await copyPicture(a)).toBe(false);
  expect(got.files).toEqual([]);
});

it('asks nobody but X’s picture server, and twtdash itself for the sample pictures', async () => {
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (u: string) => {
    asked.push(u);
    return new Response(new Blob(['x'], { type: 'image/webp' }));
  });
  for (const url of ['https://evil.test/a.jpg', 'https://evil.test/pbs.twimg.com/a.jpg', 'https://pbs.twimg.com.evil.test/a.jpg', 'http://pbs.twimg.com/media/a.jpg', '//evil.test/a.jpg', 'data:image/png;base64,AA'])
    expect(await savePicture(post([a]), { ...a, url })).toBe(false);
  expect(asked).toEqual([]);
  expect(await savePicture(post([a]), { ...a, url: '/demo/type.webp' })).toBe(true);
  expect(asked).toEqual(['/demo/type.webp']);
});

it('a video opens as its file when X gave one', () => {
  expect(originalUrl({ ...a, type: 'video', videoUrl: 'https://video.twimg.com/v.mp4' })).toBe('https://video.twimg.com/v.mp4');
  expect(originalUrl({ ...a, type: 'video' })).toContain('name=orig');
});

it('the reader offers "Save picture" on the picture, outside the button that opens it; a card does not', () => {
  const html = (tools: boolean) => renderToStaticMarkup(createElement(MediaGrid, { media: [a], post: post([a]), tools }));
  expect(html(true)).toMatch(/<\/button><button[^>]*data-save-picture/);
  expect(html(true)).toContain(`aria-label="${en['media.save']}"`);
  expect(html(false)).not.toContain('data-save-picture');
});
