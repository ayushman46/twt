import { parseHTML } from 'linkedom';
import { act, createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NoteEditor } from '@/components/DetailPanel';
import { TweetCard } from '@/components/TweetCard';
import { TweetText, cutAtWord, highlightRegex, postSummary } from '@/components/TweetText';
import { shareLabel, sharePost, shareWords, whatsappUrl } from '@/lib/share-post';
import type { Bookmark } from '@/lib/types';

const marks = (term: string, text: string) => text.match(highlightRegex([term])!) ?? [];

describe('what a search marks', () => {
  it('a short Latin word only as a whole word', () => {
    expect(marks('ai', 'Pairs of trains, training AI and #ai: AI-first')).toEqual(['AI', 'ai', 'AI']);
    expect(marks('ai', 'aim, email')).toEqual([]);
    expect(marks('c++', 'C++ and Objective-C++, not abc++')).toEqual(['C++', 'C++']);
    expect(marks('10', '10 of 100, 210')).toEqual(['10']);
  });
  it('a word with any kind of hyphen', () => {
    expect(marks('gpt-4', 'GPT-4, GPT\u20104, GPT\u20114, GPT\u22124, GPT 4')).toEqual(['GPT-4', 'GPT\u20104', 'GPT\u20114', 'GPT\u22124']);
    expect(marks('gpt\u20114', 'GPT-4')).toEqual(['GPT-4']);
  });
  it('a longer one where a word begins', () => {
    expect(marks('fund', 'Fund, funding, #fund, refund, mutual_fund')).toEqual(['Fund', 'fund', 'fund']);
    expect(marks('padhai', 'Padhai karo, padhaiwala')).toEqual(['Padhai', 'padhai']);
  });
  it('any match in an Indian script or in Chinese', () => {
    expect(marks('योजना', 'महायोजना और योजनाएं')).toEqual(['योजना', 'योजना']);
    expect(marks('設計', '建築設計図')).toEqual(['設計']);
  });
  it('the longest of several words first, and nothing for single letters', () => {
    expect('design systems'.match(highlightRegex(['design', 'design systems'])!)).toEqual(['design systems']);
    expect(highlightRegex(['a', ' '])).toBeNull();
  });
});

describe('a post that was found by its note', () => {
  const b = { id: '1', url: 'https://x.com/a/status/1', text: 'Harbour at noon', note: 'Call the lighthouse keeper', author: { handle: 'a', name: 'Ann', avatar: '' }, media: [], links: [], hashtags: [], mentions: [], metrics: {}, tags: [], collections: [], facets: [], sources: [], savedAt: 1, createdAt: 1 } as unknown as Bookmark;
  const drawn = async (el: ReactElement) => {
    const { window, document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
    const matchMedia = () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} });
    Object.assign(window, { matchMedia });
    for (const [name, value] of Object.entries({ window, document, matchMedia, location: { hash: '' }, HTMLElement: window.HTMLElement, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true })) vi.stubGlobal(name, value);
    try {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(document.getElementById('root')!);
      await act(async () => root.render(el));
      const html = document.getElementById('root')!.innerHTML;
      await act(async () => root.unmount());
      return html;
    } finally {
      vi.unstubAllGlobals();
    }
  };
  it('has the words marked on its card', async () => {
    const html = await drawn(createElement(TweetCard, { b, collections: new Map(), highlight: ['lighthouse'], onOpen: () => {}, onToggleSelect: () => {} } as unknown as Parameters<typeof TweetCard>[0]));
    expect(html).toContain('Call the <mark>lighthouse</mark> keeper');
  });
  it('with the word in view, in a line of its own, when the note folds before it', async () => {
    const note = 'First line of the note\nSecond line\nThird line about something\nAsk the lighthouse keeper';
    const html = await drawn(createElement(TweetCard, { b: { ...b, note }, collections: new Map(), highlight: ['lighthouse'], onOpen: () => {}, onToggleSelect: () => {} } as unknown as Parameters<typeof TweetCard>[0]));
    // About 45 characters fit on the line.
    expect(html).toMatch(/… [^<]{0,20}<mark>lighthouse<\/mark> keeper/);
  });
  it('and in its panel, behind the field it is written in', async () => {
    const editor = (highlight?: string[]) => drawn(createElement(NoteEditor, { b, highlight, textareaRef: { current: null } }));
    expect(await editor(['lighthouse'])).toMatch(/aria-hidden[^>]*>Call the <mark[^>]*>lighthouse<\/mark> keeper/);
    expect(await editor(['noon'])).not.toContain('<mark');
    expect(await editor()).not.toContain('<mark');
  });
});

describe('links in a post', () => {
  const html = (text: string, more = {}) => renderToStaticMarkup(createElement(TweetText, { text, ...more }));
  const hrefs = (text: string) => [...html(text).matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  const plain = (s: string) => s.replace(/<[^>]+>/g, '');

  it.each([
    ['https://en.wikipedia.org/wiki/Raft_(algorithm)', 'https://en.wikipedia.org/wiki/Raft_(algorithm)'],
    ['Read https://en.wikipedia.org/wiki/Raft_(algorithm).', 'https://en.wikipedia.org/wiki/Raft_(algorithm)'],
    ['(https://en.wikipedia.org/wiki/Apple_(Inc.)).', 'https://en.wikipedia.org/wiki/Apple_(Inc.)'],
    ['(see https://a.co/x)', 'https://a.co/x'],
    ['(https://en.wikipedia.org/wiki/Raft_(algorithm))', 'https://en.wikipedia.org/wiki/Raft_(algorithm)'],
    ['[https://a.co/x[1]] #go', 'https://a.co/x[1]'],
  ])('brackets at the end: %s', (text, url) => {
    expect(hrefs(text)).toEqual([url]);
    // Nothing of the post is lost or said twice.
    expect(plain(html(text, { fullLinks: true }))).toBe(text);
  });

  it('a long address is cut on a tile and whole in the reader', () => {
    const url = 'https://example.com/a/very/long/path/to/some/page';
    expect(plain(html(url))).toMatch(/…$/);
    expect(plain(html(url, { fullLinks: true }))).toBe(url);
  });

  it('a hashtag is a button only where it does something', () => {
    expect(html('#rust and $TSLA')).not.toContain('<button');
    expect(html('#rust and $TSLA', { onHashtag: () => {} }).match(/<button/g)).toHaveLength(2);
  });

  it('a click on a mention searches; with Ctrl, Cmd, Shift or Alt the browser opens the profile', async () => {
    const { window, document } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
    for (const [name, value] of Object.entries({ window, document, HTMLElement: window.HTMLElement, HTMLIFrameElement: class {}, IS_REACT_ACT_ENVIRONMENT: true })) vi.stubGlobal(name, value);
    try {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(document.getElementById('root')!);
      const onMention = vi.fn();
      await act(async () => root.render(createElement(TweetText, { text: 'by @maya', onMention })));
      const click = async (keys = {}) => {
        const e = Object.assign(new window.Event('click', { bubbles: true, cancelable: true }), keys);
        await act(async () => void document.querySelector('a')!.dispatchEvent(e));
        return e.defaultPrevented;
      };
      for (const key of ['ctrlKey', 'metaKey', 'shiftKey', 'altKey']) expect(await click({ [key]: true })).toBe(false);
      expect(onMention).not.toHaveBeenCalled();
      expect(await click()).toBe(true);
      expect(onMention).toHaveBeenCalledWith('maya');
      await act(async () => root.unmount());
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('a post in one line, for a screen reader', () => {
  const post = (over: Partial<Bookmark>) => ({ text: '', ...over }) as Bookmark;
  it('ends with a whole word and never exceeds the limit', () => {
    const text = 'The best interface is the one you stop noticing after a week, honestly.';
    for (let max = 10; max < 80; max++) {
      const out = postSummary(post({ text }), max);
      expect(out.length).toBeLessThanOrEqual(max + 1);
      if (out.endsWith('…')) expect(text.startsWith(out.slice(0, -1)) && !/\w/.test(text[out.length - 1]!), out).toBe(true);
      else expect(out).toBe(text);
    }
  });
  it('names an address by its site and joins the lines', () => {
    expect(postSummary(post({ text: 'Read this:\n\nhttps://www.example.com/a/b?c=1 now' }), 240)).toBe('Read this: example.com now');
  });
  it('never splits a character where there are no spaces', () => {
    expect(cutAtWord('😀'.repeat(30), 21)).toBe(`${'😀'.repeat(10)}…`);
  });
  it('without words, says what the post holds', () => {
    expect(postSummary(post({ card: { url: 'https://x.example', title: 'A page' } as Bookmark['card'] }), 240)).toBe('A page');
    expect(postSummary(post({}), 240)).toBe('Media post');
  });
});

describe('sharing a post', () => {
  afterEach(() => vi.unstubAllGlobals());
  const b = {
    text: `${'word '.repeat(60)}end`,
    author: { name: 'Maya Chen', handle: 'mayabuilds' },
    url: 'https://x.com/mayabuilds/status/1',
    note: 'SECRET NOTE',
    tags: ['private-tag'],
    category: 'finance',
    collections: ['col_1'],
    summary: 'an AI summary',
  } as unknown as Bookmark;

  it('at most 200 characters of the post, then its author', () => {
    const [words, name, ...rest] = shareWords(b).split('\n');
    expect(words!.length).toBeLessThanOrEqual(201);
    expect(words).toMatch(/word…$/);
    expect([name, rest.length]).toEqual(['Maya Chen', 0]);
    expect(shareWords({ ...b, text: '', author: { ...b.author, name: '' } })).toBe('@mayabuilds');
  });

  it('half an emoji, as a broken import can hold, does not stop the link', () => {
    const broken = { ...b, text: 'Nice \uD83D day 🚀' };
    expect(shareWords(broken)).toBe('Nice \uFFFD day 🚀\nMaya Chen');
    expect(decodeURIComponent(whatsappUrl(broken))).toContain('🚀');
  });

  it('nothing that was added here goes along, either way', async () => {
    const share = vi.fn(async (_: unknown) => undefined);
    vi.stubGlobal('navigator', { share });
    expect(shareLabel()).toBe('menu.share');
    await sharePost(b);
    expect(share).toHaveBeenCalledWith({ text: shareWords(b), url: b.url });
    const sent = JSON.stringify(share.mock.calls) + decodeURIComponent(whatsappUrl(b));
    for (const own of ['SECRET', 'private-tag', 'finance', 'col_1', 'summary']) expect(sent).not.toContain(own);
    expect(decodeURIComponent(whatsappUrl(b))).toContain(b.url);
  });

  it('closing the share sheet is silent; a refusal copies the link; without a sheet it is WhatsApp', async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal('navigator', { share: () => Promise.reject(new DOMException('', 'AbortError')), clipboard: { writeText } });
    await sharePost(b);
    expect(writeText).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { share: () => Promise.reject(new DOMException('', 'NotAllowedError')), clipboard: { writeText } });
    await sharePost(b);
    expect(writeText).toHaveBeenCalledWith(b.url);
    const open = vi.fn();
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('window', { open });
    expect(shareLabel()).toBe('wrapped.shareOnWhatsApp');
    await sharePost(b);
    expect(open).toHaveBeenCalledWith(whatsappUrl(b), '_blank', 'noopener');
  });
});
