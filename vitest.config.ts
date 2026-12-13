import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    // Stylesheets are never injected; one imported `?raw` reads as its text, for a test that puts it
    // on the page to check what a browser would do with it (a card that takes no tap).
    css: { include: [/\.css\?raw$/], modules: { classNameStrategy: 'non-scoped' } },
  },
});
