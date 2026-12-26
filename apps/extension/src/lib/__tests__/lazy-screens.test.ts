import { describe, expect, it, vi } from 'vitest';
import { keep } from '@/lazy-screens';

describe('keep', () => {
  it('loads once for everybody, and has the module at hand from then on', async () => {
    const mod = { View: () => null };
    const load = vi.fn(async () => mod);
    const get = keep(load);
    expect(get.now()).toBeUndefined();
    const [a, b] = await Promise.all([get(), get()]);
    expect([a, b, get.now()]).toEqual([mod, mod, mod]);
    await get();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('asks again after a failure', async () => {
    const load = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error('offline')).mockResolvedValue('here');
    const get = keep(load);
    await expect(get()).rejects.toThrow('offline');
    expect(get.now()).toBeUndefined();
    await expect(get()).resolves.toBe('here');
    expect(load).toHaveBeenCalledTimes(2);
  });
});
