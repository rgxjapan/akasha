import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import fs from 'node:fs';
import path from 'node:path';

// pdf.js needs its CMaps, standard fonts and wasm decoders at runtime. Copy them into
// public/pdf-assets (git-ignored) so both the dev server and the production bundle serve them.
function syncPdfAssets(): void {
  const src = path.resolve(__dirname, 'node_modules/pdfjs-dist');
  const dest = path.resolve(__dirname, 'public/pdf-assets');
  for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
    const from = path.join(src, dir);
    if (fs.existsSync(from)) {
      fs.cpSync(from, path.join(dest, dir), { recursive: true });
    }
  }
}
syncPdfAssets();

export default defineConfig({
  plugins: [react()],
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome128',
  },
  server: {
    port: 5173,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/target/**', '**/src-tauri/gen/**'],
    },
  },
});
