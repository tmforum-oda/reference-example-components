import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'web',
  // Relative URLs let the same build run at any BASE_PATH.
  base: './',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true, assetsInlineLimit: 0 },
  // "npm run dev" serves the pages and leaves the API calls to "npm start".
  server: { proxy: { '/api': 'http://localhost:8080', '/auth': 'http://localhost:8080', '/config.json': 'http://localhost:8080' } },
  test: { root: '.', include: ['test/**/*.test.js'] },
});
