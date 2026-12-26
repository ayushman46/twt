import type { Plugin } from 'vite';

export interface StoreFlags {
  store: boolean;
  ai: boolean;
  pro: boolean;
}
export function storeFlags(env?: Record<string, string | undefined>): StoreFlags;
export function unusedMessages(flags: Pick<StoreFlags, 'pro' | 'ai'>, source?: string): string[];
export function storeVite(flags: StoreFlags): { define: Record<string, string>; plugins: Plugin[] };
