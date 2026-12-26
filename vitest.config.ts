import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // DOM- and canvas-heavy modules are covered by the Playwright suite in e2e/.
      exclude: [
        'src/main.ts',
        'src/app/App.ts',
        'src/app/client.ts',
        'src/render/**',
        'src/worker.ts',
        'src/data/**',
      ],
    },
  },
});
