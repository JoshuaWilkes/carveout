import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative base so `dist/` can be dropped on any static host or subpath.
  base: './',
  build: {
    target: 'es2020',
    assetsInlineLimit: 0,
  },
});
