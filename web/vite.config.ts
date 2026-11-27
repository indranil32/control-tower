import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist', sourcemap: false },
  server: {
    port: 5173,
    // Dev server proxies the API so the browser sees one origin, matching the
    // container where the API serves the built SPA itself.
    proxy: { '/api': { target: 'http://localhost:8000', changeOrigin: true } },
  },
});
