import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Forge serves Custom UI from a sub-path, so assets must be relative.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'build', emptyOutDir: true, sourcemap: false, target: 'es2022' },
  server: { port: 3000 },
});
