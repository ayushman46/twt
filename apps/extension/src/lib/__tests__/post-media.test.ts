/** Pictures and videos of a post: what a click on one does. */
import { parseHTML } from 'linkedom';
import { act, createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { MediaGrid } from '@/components/Media';
import { ArticleCard, LinkPreview, PollView, QuotedPost } from '@/components/TweetParts';
import { en } from '@/i18n/en';
import type { LinkCard, Media, QuotedTweet } from '../types';

// The dialog as plain elements: linkedom has no focus or layout for the real one.
vi.mock('radix-ui', async (original) => {
  const { createElement: h, Fragment } = await import('react');
  const box = ({ children, ...p }: Record<string, unknown>) => h('div', { 'data-lightbox': p['data-lightbox'] }, children as never);
  const Root = ({ open, children }: { open: boolean; children: never }) => (open ? h(Fragment, null, children) : null);
  return { ...(await original<typeof import('radix-ui')>()), Dialog: { Root, Portal: Fragment, Overlay: () => null, Content: box, Title: () => null, Description: () => null, Close: () => null } };
});
vi.mock('@/lib/menu-history', () => ({ useOverlayHistory: () => {} }));
afterEach(() => vi.unstubAllGlobals());

const photo: Media = { type: 'photo', url: 'https://pbs.twimg.com/media/a.jpg' };
const video: Media = { type: 'video', url: 'https://pbs.twimg.com/media/b.jpg', videoUrl: 'https://video.twimg.com/b.mp4' };
const noFile: Media = { type: 'video', url: 'https://pbs.twimg.com/media/c.jpg' };
const quote = (media: Media[]): QuotedTweet => ({ id: '1', url: 'https://x.com/a/status/1', text: 'Quoted words', createdAt: 0, author: { id: '1', name: 'A', handle: 'a', avatar: '' }, media }) as QuotedTweet;
const grid = (media: Media[]) => renderToStaticMarkup(createElement(MediaGrid, { media }));

it('the words and the media of a quoted post are outside the link to X', () => {
  const html = renderToStaticMarkup(createElement(QuotedPost, { q: quote([photo, video]) }));
  const links = html.match(/<a\b[\s\S]*?<\/a>/g)!;
  expect(links).toHaveLength(1);
  expect(links[0]).toContain('href="https://x.com/a/status/1"');
  expect(links[0]).toContain('@a');
  expect(links[0]).not.toContain('Quoted words');
  expect(links[0]).not.toContain('<button');
  expect(html).toContain('Quoted words');
  expect(html.match(/<button/g)).toHaveLength(2);
});

it('the reader shows all of a quoted post, a link and an article; a tile cuts them', () => {
  const q = quote([]);
  const card = { url: 'https://a.co', title: 'T', description: 'About it', domain: 'a.co', image: photo.url } as LinkCard;
  const article = { title: 'T', preview: 'Begins here' };
  const all = (full: boolean) => renderToStaticMarkup(createElement('div', null, createElement(QuotedPost, { q, full }), createElement(LinkPreview, { card, full }), createElement(ArticleCard, { article, url: q.url, full })));
  expect(all(true)).toContain('About it');
  expect(all(true)).toContain('Begins here');
  expect(all(true)).not.toContain('line-clamp');
  expect(all(false)).not.toContain('About it');
  expect(all(false)).toContain('line-clamp-5');
});

it.each([false, true])('a poll saved without votes shows its answers and no numbers (compact: %s)', (compact) => {
  const poll = (...votes: number[]) => renderToStaticMarkup(createElement(PollView, { compact, poll: { options: votes.map((n, i) => ({ label: `Answer ${'AB'[i]}`, votes: n })) } }));
  expect(poll(0, 0)).toContain('Answer B');
  expect(poll(0, 0)).not.toMatch(/%|vote|font-medium/);
  expect(poll(1, 0)).toContain('100%');
  expect(poll(1, 0).match(/font-medium/g)).toHaveLength(1);
  if (!compact) expect([poll(1, 0), poll(1, 1)].map((h) => h.match(/\d+ votes?/)![0])).toEqual(['1 vote', '2 votes']);
});

it.each([
  ['beside a photo and a video', [photo, video, noFile], 2],
  ['on its own', [noFile], 0],
  ['of a sample post', [noFile], 0],
])('a click on a video without a file opens its own still, and says why: %s', async (_, media, at) => {
  const sample = _.includes('sample');
  const post = { id: sample ? 'demo-001' : '1', url: 'https://x.com/a/status/1', createdAt: 0, author: { name: 'A', handle: 'a' }, media };
  const { window, document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  Object.assign(window, { innerHeight: 800, innerWidth: 1200, devicePixelRatio: 1 });
  for (const [name, value] of Object.entries({ window, document, HTMLElement: window.HTMLElement, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true })) vi.stubGlobal(name, value);
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root')!);
  await act(async () => root.render(createElement(MediaGrid, { media, post })));
  await act(async () => void document.querySelectorAll('button')[at]!.dispatchEvent(new window.Event('click', { bubbles: true, cancelable: true })));
  const shown = [...document.querySelectorAll('[data-lightbox] img')].map((i) => i.getAttribute('src'));
  const note = document.querySelector('[data-still-note]')!;
  expect(note.textContent).toContain(en[sample ? 'media.stillSample' : 'media.stillVideo']);
  expect(note.querySelector('a')?.getAttribute('href') ?? null).toBe(sample ? null : post.url);
  await act(async () => root.unmount());
  expect(shown.length).toBeGreaterThan(0);
  for (const src of shown) expect(src).toContain('/media/c');
});

it('a video without a file does not offer to play', () => {
  // What stands in the picture's corner is part of the name.
  expect(grid([noFile])).toMatch(new RegExp(`aria-label="${en['media.openImage']} [^"]+"`));
  expect(grid([noFile])).not.toContain(en['media.playVideo']);
  expect(grid([noFile])).not.toContain('lucide-play');
  expect(grid([video])).toContain(`aria-label="${en['media.playVideo']}`);
  expect(grid([video])).toContain('lucide-play');
});
