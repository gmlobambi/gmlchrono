import { defineConfig } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig({
  resolve: {
    browserField: false,
    conditions: ['node'],
    mainFields: ['module', 'jsnext:main', 'jsnext'],
  },
  build: {
    minify: false,
    outDir: '.vite/build',
    emptyOutDir: false, // compilé en parallèle de preload : vider ici effacerait preload.js
    lib: {
      entry: 'src/main.js',
      formats: ['cjs'],
      fileName: () => 'main.js',
    },
    rollupOptions: {
      external: [
        'electron',
        'crypto',
        'fs',
        'path',
        'os',
        'child_process',
        'events',
        'stream',
        'util',
        'buffer',
        'querystring',
        'url',
        'string_decoder',
        'assert',
        'http',
        'https',
        'net',
        'tls',
        'zlib',
      ],
      output: {
        entryFileNames: 'main.js',
      },
    },
  },
});