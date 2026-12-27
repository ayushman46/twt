/** The question about what twtdash saves, on the pages of a library from before it was asked. */
import { isValidElement } from 'react';
import { expect, it, vi } from 'vitest';
import { ConsentNotice } from '@/components/ConsentNotice';
import { mount } from './hooks-runner';

const at = vi.hoisted(() => ({ page: 'home' }));
vi.mock('@/hooks/route', async (original) => ({ ...(await original<typeof import('@/hooks/route')>()), useRoute: () => ({ page: at.page, scope: { kind: 'all' } }) }));
vi.mock('@/hooks/library', async (original) => ({ ...(await original<typeof import('@/hooks/library')>()), useLibrary: () => ({ bookmarks: [{ id: '1' }] }) }));
vi.mock('@/hooks/data', async (original) => ({ ...(await original<typeof import('@/hooks/data')>()), useSettings: () => [{ captureLikes: false }] }));
vi.mock('@/hooks/sync', async (original) => ({ ...(await original<typeof import('@/hooks/sync')>()), useNeedsConsent: () => true, useSyncSnapshot: () => ({ consentPutOff: false }) }));

const words = (node: unknown): string => (Array.isArray(node) ? node.map(words).join(' ') : isValidElement(node) ? words((node.props as { children?: unknown }).children) : typeof node === 'string' ? node : '');
const on = (page: string) => {
  at.page = page;
  return words(mount(ConsentNotice, {}).render());
};

it('Home has the whole text and, right under it, the button that agrees', () => {
  expect(on('home')).toMatch(/until you agree.*reads the posts X loads.*Sync bookmarks.*Not now/s);
  expect(on('welcome')).toBe('');
});

it('elsewhere it is one line that leads to the text: nothing there agrees without it', () => {
  for (const page of ['library', 'recall', 'shelf', 'insights', 'ask']) {
    expect(on(page)).toMatch(/until you agree/);
    expect(on(page)).toMatch(/Read what is saved/);
    expect(on(page)).not.toMatch(/reads the posts X loads|Sync bookmarks/);
  }
});
