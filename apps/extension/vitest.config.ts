import { defineConfig } from 'vitest/config';
import { WxtVitest } from 'wxt/testing/vitest-plugin';

export default defineConfig({
  plugins: [WxtVitest()],
  test: {
    environment: 'node',
    // The paid plan is off in what people install; its code stays tested.
    env: { WXT_PRO: '1' },
    include: ['src/**/*.test.ts'],
  },
});
