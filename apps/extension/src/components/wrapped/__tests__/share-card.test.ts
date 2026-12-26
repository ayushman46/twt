/** The share studio never claims an image it could not make, and one bad connection does not cost an account its avatar. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drawShareCard, loadAvatar, ShareStudio } from '@/components/ShareCard';
import { CategoriesSlide } from '@/components/wrapped/slides';
import { en } from '@/i18n/en';
import type { Bookmark } from '@/lib/types';
import { computeWrapped } from '@/lib/wrapped';

const { toast, clicks } = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  clicks: new Map<string, () => void>(),
}));
vi.mock('sonner', () => ({ toast }));
// No DOM here: keep each button's handler, so a test can press it.
vi.mock('@/components/ui/primitives', async (original) => ({
  ...(await original<typeof import('@/components/ui/primitives')>()),
  Button: (p: { 'aria-label'?: string; children?: unknown; onClick?: () => void }) => {
    const label = p['aria-label'] ?? [p.children].flat().find((c) => typeof c === 'string' && c.trim());
    if (p.onClick) clicks.set(String(label).trim(), p.onClick);
    return null;
  },
}));

beforeEach(() => {
  clicks.clear();
  vi.clearAllMocks();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('Share on X and WhatsApp', () => {
  const open = vi.fn();
  const anchor = { click: vi.fn(), remove: vi.fn() };
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (o, k: string) => o[k] ?? (k === 'measureText' ? () => ({ width: 10 }) : () => undefined),
    has: () => true,
  });

  /** A browser with no image clipboard, whose canvas gives `blob`. */
  function press(label: string, blob: Blob | null) {
    vi.stubGlobal('window', { open });
    vi.stubGlobal('Path2D', class {});
    vi.stubGlobal('document', {
      documentElement: {},
      body: { appendChild: () => undefined },
      createElement: (tag: string) => (tag === 'canvas' ? { getContext: () => ctx, toBlob: (cb: (b: Blob | null) => void) => cb(blob) } : anchor),
    });
    renderToStaticMarkup(createElement(ShareStudio, { stats: computeWrapped([], { period: 'all', now: Date.UTC(2026, 11, 1), timeZone: 'UTC' }) }));
    clicks.get(label)!();
  }

  it.each([en['wrapped.shareOnX'], en['wrapped.shareOnWhatsApp']])('%s: says the image failed when there is none', async (label) => {
    press(label, null);
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(toast.error).toHaveBeenCalledWith(en['wrapped.createFailed']);
    expect(toast.success).not.toHaveBeenCalled();
    expect(anchor.click).not.toHaveBeenCalled();
  });

  it('says it was downloaded when it was', async () => {
    press(en['wrapped.shareOnX'], new Blob(['x'], { type: 'image/png' }));
    await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(en['wrapped.xDownloaded'], expect.anything());
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe('"Other" among the categories', () => {
  const at = Date.UTC(2026, 10, 1);
  const post = (category: string, i: number) => ({ id: String(i), url: '', text: '', author: { id: '1', name: 'Ada', handle: 'ada', avatar: '', verified: false }, sources: ['bookmark'], createdAt: at, savedAt: at + i, capturedAt: at + 1e9, category, read: 0 }) as unknown as Bookmark;
  const stats = (...categories: string[]) => computeWrapped(categories.map(post), { period: 'all', now: at + 1e10, timeZone: 'UTC' });
  const mixed = stats('other', 'other', 'other', 'other', 'sports', 'sports', 'news');

  /** Everything the card writes. */
  function drawn(s: ReturnType<typeof stats>) {
    vi.stubGlobal('Path2D', class {});
    const words: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (o, k: string) => o[k] ?? (k === 'measureText' ? () => ({ width: 10 }) : k === 'fillText' ? (text: string) => words.push(text) : () => undefined),
      has: () => true,
    });
    drawShareCard({ getContext: () => ctx } as unknown as HTMLCanvasElement, s, { format: 'feed', theme: 'dark', hideAuthors: false });
    return words;
  }

  it('is not ranked on the image, and leaves no empty list behind', () => {
    const words = drawn(mixed);
    expect(words).toContain(en['wrapped.slide.categories']);
    expect(words).toContain('Sports');
    expect(words).not.toContain('Other');
    const none = drawn(stats('other', 'other', 'other', 'other', 'other'));
    expect(none).not.toContain(en['wrapped.slide.categories']);
    expect(none).toContain(en['wrapped.cardTopAccounts']);
  });

  it('comes last on the slide, without a number, and no bar is wider than its track', () => {
    const html = renderToStaticMarkup(createElement(CategoriesSlide, { s: mixed, reduced: true }));
    const rows = html.split('<li').slice(1);
    expect(rows.map((r) => /tabular-nums">(\d*)<\/span>/.exec(r)?.[1])).toEqual(['1', '2', '']);
    expect(rows[2]).toContain('Other');
    const widths = [...html.matchAll(/width:([\d.]+)%/g)].map((m) => Number(m[1]));
    expect(widths).toEqual([50, 25, 100]);
  });
});

describe('avatars', () => {
  const bitmap = {} as ImageBitmap;
  const image = () => ({ ok: true, blob: async () => new Blob(['x'], { type: 'image/png' }) });
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('createImageBitmap', async () => bitmap);
  });

  it('tries again after a network error, then keeps the picture', async () => {
    const url = 'https://pbs.example/a_normal.png';
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue(image());
    expect(await loadAvatar(url)).toBeNull();
    expect(await loadAvatar(url)).toBe(bitmap);
    expect(await loadAvatar(url)).toBe(bitmap);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not ask again for a removed avatar', async () => {
    const url = 'https://pbs.example/gone_normal.png';
    fetchMock.mockResolvedValue({ ok: false });
    expect(await loadAvatar(url)).toBeNull();
    expect(await loadAvatar(url)).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('gives up on a body that stalls after the headers', async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(async (_url: string, init: { signal: AbortSignal }) => ({
      ok: true,
      blob: () => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted')))),
    }));
    const done = vi.fn();
    void loadAvatar('https://pbs.example/slow_normal.png').then(done);
    await vi.advanceTimersByTimeAsync(2600);
    expect(done).toHaveBeenCalledWith(null);
  });
});
