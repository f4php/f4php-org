import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import pug from 'pug';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const recipesFile = resolve(root, 'templates/recipes.json');

// Each page is an index.pug; the build serves it as index.html at the same path.
const pugPages = [
  'index.pug',
  'compare/index.pug',
  ...readdirSync(resolve(root, 'recipes'), { recursive: true })
    .filter(path => path.endsWith('index.pug'))
    .map(path => `recipes/${path}`),
];
const pages = new Map(pugPages.map(page => [
  resolve(root, page.replace(/\.pug$/, '.html')),
  resolve(root, page),
]));

const staticFiles = [
  'assets/dm-sans-OFL.txt',
  'assets/instrument-serif-OFL.txt',
  'examples/projects.sql',
  'favicon.ico',
  '_redirects',
];

// The :esc filter: code samples are written unescaped in Pug. Pug keeps a block's trailing blank lines; drop them.
const escapeHtml = text => text.replace(/\n+$/, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plainText = html => html.replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

// Locals for one page: the relative path to the site root, the recipe list,
// and for a recipe page its own entry with the next recipe, title and description.
function pageLocals(pugFile) {
  const recipes = JSON.parse(readFileSync(recipesFile, 'utf8'));
  const pageDir = dirname(relative(root, pugFile));
  const locals = { root: pageDir === '.' ? '' : `${relative(pageDir, '.')}/`, recipes, recipe: null };
  const match = pageDir.match(/^recipes\/([\w-]+)$/);
  if (match) {
    const index = recipes.findIndex(recipe => recipe.slug === match[1]);
    if (index < 0) throw new Error(`${match[1]} is missing from templates/recipes.json`);
    const recipe = { ...recipes[index], next: recipes[index + 1] ?? null };
    Object.assign(locals, {
      recipe,
      current: 'recipes',
      title: `${recipe.title} | f4php recipes`,
      description: plainText(recipe.description),
    });
  }
  return locals;
}

function pugPagesPlugin() {
  return {
    name: 'pug-pages',
    enforce: 'pre',
    resolveId(id) {
      return pages.has(id) ? id : null;
    },
    load(id) {
      const pugFile = pages.get(id);
      if (!pugFile) return null;
      const template = pug.compileFile(pugFile, { basedir: root, doctype: 'html', filters: { esc: escapeHtml } });
      for (const file of [pugFile, recipesFile, ...template.dependencies]) this.addWatchFile(file);
      return template(pageLocals(pugFile));
    },
  };
}

export default defineConfig({
  root,
  base: './',
  appType: 'mpa',
  publicDir: false,
  plugins: [
    pugPagesPlugin(),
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
      input: [...pages.keys()],
    },
  },
});
