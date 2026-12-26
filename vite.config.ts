import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// `vite build` makes the office screens, `vite build --mode student` the public pages,
// `vite build --mode preview` the version that runs entirely inside one browser tab.
export default defineConfig(({ mode }) => {
  const entry = { student: 'student.html', preview: 'preview.html' }[mode] ?? 'index.html';
  const outDir = { student: 'dist/public', preview: 'dist/preview' }[mode] ?? 'dist/office';
  return {
    plugins: [react()],
    base: mode === 'preview' ? './' : '/',
    build: { outDir, emptyOutDir: true, assetsInlineLimit: 0, rollupOptions: { input: entry }, chunkSizeWarningLimit: 4000 },
  };
});
