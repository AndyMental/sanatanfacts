// @ts-check
import { defineConfig } from 'astro/config';
import vercel from '@astrojs/vercel';

// Static-first: every page is prerendered HTML/MD/JSON at build time.
// Only /api/submit runs as a serverless function (zero database).
export default defineConfig({
  site: 'https://sanatanfacts.online',
  output: 'static',
  adapter: vercel(),
  trailingSlash: 'ignore',
  build: { format: 'directory' },
  compressHTML: true,
  redirects: { '/radar': '/clarifications' },
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
});
