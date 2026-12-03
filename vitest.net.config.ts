import { defineConfig } from 'vitest/config';
import path from 'node:path';

/** Live-network checks that need no database (run with RUN_NET=1). */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/tests/**/*.net.test.ts'],
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') },
  },
});
