import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      // cheerio's packages still expect domutils 3's exports — see the file.
      domutils: path.resolve(import.meta.dirname, './src/components/tools/apiclient/domutilsCompat.ts'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./vitest.setup.ts'],
    server: {
      deps: {
        // Dependencies normally load straight from node_modules, which skips
        // resolve.alias. These import domutils, so run them through Vite to
        // test the same wiring the app build ships.
        inline: [/\/node_modules\/(cheerio|cheerio-select|css-select|htmlparser2)\//],
      },
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'lcov'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/**/*.d.ts',
        'src/main.tsx',
        // Type-only re-export barrels — nothing to execute, coverage on them
        // is meaningless noise in the report.
        'src/design-system/index.ts',
      ],
    },
  },
});
