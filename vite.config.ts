import { defineConfig } from 'vite';

export default defineConfig({
  base: '/cercanias-sim/',
  build: {
    target: 'es2022',
    outDir: 'dist',
  },
});
