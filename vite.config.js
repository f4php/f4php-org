import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { apiMarkdown, recipeMarkdown } from './scripts/markdown.js';
import pug from 'pug';
import { defineConfig } from 'vite';

const root = fileURLToPath(new URL('.', import.meta.url));
const siteUrl = 'https://f4php.org/';
const siteName = 'f4php';
const recipesFile = resolve(root, 'templates/recipes.json');

// Each page is an index.pug; the build serves it as index.html at the same path.
const pugPages = [
  'index.pug',
  'compare/index.pug',
  '404.pug',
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
  'robots.txt',
  '_headers',
  'assets/og-image.png',
];

// The public URL of a page: its folder, with the trailing slash Cloudflare redirects to.
const pageUrl = page => siteUrl + dirname(page).replace(/^\.$/, '').replace(/(.)$/, '$1/');

// The date of the last commit that changed a page's source, for the sitemap and structured data.
// A shallow clone would give every page the date of its one commit, so dates are left out there.
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
let hasHistory = false;
try { hasHistory = git('rev-parse', '--is-shallow-repository') === 'false'; } catch {}
const lastModified = page => (hasHistory && git('log', '-1', '--format=%cI', '--', page)) || null;

// The :esc filter: code samples are written unescaped in Pug. Pug keeps a block's trailing blank lines; drop them.
const escapeHtml = text => text.replace(/\n+$/, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const plainText = html => html.replace(/<[^>]+>/g, '')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

// Locals for one page: the relative path to the site root, the recipe list, its canonical URL,
// and for a recipe page its own entry with the next recipe, title and description.
// The 404 page is served at any path, so its links start at the site root and it has no canonical URL.
function pageLocals(pugFile) {
  const recipes = JSON.parse(readFileSync(recipesFile, 'utf8'));
  const page = relative(root, pugFile);
  const site = { siteUrl, siteName };
  if (page === '404.pug') return { ...site, root: '/', recipes, recipe: null, canonical: null, modified: null };
  const pageDir = dirname(page);
  const locals = { ...site, root: pageDir === '.' ? '' : `${relative(pageDir, '.')}/`, recipes, recipe: null, canonical: pageUrl(page), modified: lastModified(page) };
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
      // Lists every page except the 404 page; robots.txt points crawlers here.
      name: 'sitemap',
      generateBundle() {
        const entries = pugPages.filter(page => page !== '404.pug')
          .map(page => ({ url: pageUrl(page), modified: lastModified(page) }))
          .sort((a, b) => a.url.localeCompare(b.url))
          .map(({ url, modified }) => `  <url><loc>${url}</loc>${modified ? `<lastmod>${modified}</lastmod>` : ''}</url>`)
          .join('\n');
        this.emitFile({
          type: 'asset',
          fileName: 'sitemap.xml',
          source: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`,
        });
      },
    },
    {
      // Each recipe as Markdown next to its page, and llms.txt listing them, for coding agents.
      // Converted from the built HTML, so links and image URLs are final.
      name: 'recipe-markdown',
      enforce: 'post',
      generateBundle(options, bundle) {
        const recipes = JSON.parse(readFileSync(recipesFile, 'utf8'));
        for (const recipe of recipes) {
          const page = `recipes/${recipe.slug}/index.html`;
          if (!bundle[page]) throw new Error(`${page} was not built`);
          this.emitFile({
            type: 'asset',
            fileName: `recipes/${recipe.slug}/index.md`,
            source: recipeMarkdown(bundle[page].source, { pageUrl: pageUrl(page), title: recipe.title, packageName: recipe.package }),
          });
        }
        if (!bundle['index.html']) throw new Error('index.html was not built');
        this.emitFile({
          type: 'asset',
          fileName: 'api.md',
          source: apiMarkdown(bundle['index.html'].source, { pageUrl: siteUrl, title: 'F4 core API reference' }),
        });
        const packages = [...new Set(recipes.map(recipe => recipe.package))];
        const sections = packages.map(name => `## ${name} recipes\n\n` + recipes
          .filter(recipe => recipe.package === name)
          .map(recipe => `- [${recipe.title}](${pageUrl(`recipes/${recipe.slug}/index.pug`)}index.md): ${plainText(recipe.description)}`)
          .join('\n'));
        this.emitFile({
          type: 'asset',
          fileName: 'llms.txt',
          source: [
            '# f4php',
            '> PHP libraries for web applications: the F4 framework (routes, modules, validation, Pug templates, Vite), f4php/db (a PostgreSQL query builder), Relentity (entities and relations on top of f4php/db) and Pechkin (Telegram bots for F4 apps). Each recipe below is plain Markdown with examples from Basic to Sophisticated, some up to Extreme, built from the same source as its HTML page.',
            'Source code: https://github.com/f4php/f4 (starter app), https://github.com/f4php/framework, https://github.com/f4php/db, https://github.com/f4php/relentity, https://github.com/f4php/pechkin',
            `## API reference\n\n- [F4 core API reference](${siteUrl}api.md): every method of CoreApiInterface, the $f4 object a module receives, with what it does`,
            ...sections,
            `## Optional\n\n- [f4php overview](${siteUrl}): the packages, how to get started, and the core API reference, as HTML\n- [F4 compared with Laravel and Symfony](${siteUrl}compare/): the recipe tasks side by side in three frameworks, as HTML\n- [DB recipes](https://db.f4php.org/llms.txt): the f4php/db query builder on its own: statements, conditions, placeholders and connections\n- [Relentity recipes](https://relentity.f4php.org/llms.txt): Relentity on its own: entities, relations on request, statements and their SQL\n- [Pechkin recipes](https://pechkin.f4php.org/llms.txt): Telegram bots in F4 apps: handlers, webhooks and the typed Bot API client`,
          ].join('\n\n') + '\n',
        });
      },
    },
    {
      // Vite writes asset URLs relative to each page; the 404 page needs them from the site root.
      name: 'root-relative-404',
      enforce: 'post',
      generateBundle(options, bundle) {
        const page = bundle['404.html'];
        if (page) page.source = page.source.replace(/(href|src)="\.\/assets\//g, '$1="/assets/');
      },
    },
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
