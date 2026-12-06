import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Every test file shares the one test database: run them one after another.
    fileParallelism: false,
    globalSetup: ['./src/test/globalSetup.ts'],
  },
});
