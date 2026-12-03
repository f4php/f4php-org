import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const recipePages = readdirSync(resolve(root, 'recipes'), { recursive: true })
  .filter(path => path.endsWith('.html'))
  .map(path => resolve(root, 'recipes', path));

const staticFiles = [
  'assets/dm-sans-OFL.txt',
  'assets/instrument-serif-OFL.txt',
  'examples/projects.sql',
];

export default defineConfig({
  root,
  base: './',
  appType: 'mpa',
  publicDir: false,
  plugins: [
    vue(),
    {
      name: 'copy-site-downloads',
      buildStart() {
        for (const fileName of staticFiles) {
          const sourcePath = resolve(root, fileName);
          this.addWatchFile(sourcePath);
          this.emitFile({ type: 'asset', fileName, source: readFileSync(sourcePath) });
        }
      },
    },
  ],
  build: {
    outDir: 'public',
    assetsInlineLimit: 0,
    rollupOptions: {
      input: [resolve(root, 'index.html'), resolve(root, 'compare/index.html'), ...recipePages],
    },
  },
});
