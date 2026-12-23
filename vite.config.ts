import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/target/**'],
    },
  },
  // Not 'TAURI_': everything matching a prefix can end up in the bundle, and the
  // release job holds TAURI_SIGNING_PRIVATE_KEY (CVE-2023-46115). `TAURI_ENV_*`
  // is what the CLI sets for the frontend.
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
      // cheerio's packages still expect domutils 3's exports — see the file.
      domutils: path.resolve(import.meta.dirname, './src/components/tools/apiclient/domutilsCompat.ts'),
    },
  },
  build: {
    target: process.env.TAURI_PLATFORM == 'windows' ? 'chrome105' : 'safari14',
    minify: !process.env.TAURI_DEBUG,
    sourcemap: !!process.env.TAURI_DEBUG,
  },
});
