/** The sync button while the run waits for its tab: what it does is go there, and its icon says that. */
import { Pause } from 'lucide-react';
import { isValidElement } from 'react';
import { expect, it, vi } from 'vitest';
import { SyncButton } from '@/components/SyncControl';
import { mount } from './hooks-runner';

vi.mock('@/hooks/sync', async (original) => ({ ...(await original<typeof import('@/hooks/sync')>()), useSyncView: () => ({ kind: 'paused', source: 'bookmark', found: 3 }) }));

it('"Go to X tab" has no pause icon', () => {
  const types: unknown[] = [];
  const text: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') text.push(node);
    if (Array.isArray(node)) return node.forEach(walk);
    if (!isValidElement(node)) return;
    types.push(node.type);
    walk((node.props as { children?: unknown }).children);
  };
  walk(mount(SyncButton, {}).render());
  expect(text).toContain('Go to X tab');
  expect(types).not.toContain(Pause);
});
