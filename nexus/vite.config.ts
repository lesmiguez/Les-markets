import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

/**
 * Emits sw.js with a precache manifest of every built asset plus the static
 * files in public/. The worker source lives in src/sw.js as plain JS so it
 * can be read and audited without a build step.
 */
function nexusServiceWorker(): Plugin {
  const walk = (dir: string, root = dir): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p, root) : [relative(root, p).replace(/\\/g, '/')];
    });
  return {
    name: 'nexus-sw',
    apply: 'build',
    generateBundle(_, bundle) {
      const built = Object.keys(bundle).filter((f) => !f.endsWith('.map'));
      const pub = walk('public').filter((f) => !f.startsWith('data/'));
      const files = [...new Set(['index.html', ...built, ...pub])].filter((f) => f !== 'sw.js');
      const version = createHash('sha1').update(files.join('|') + Date.now()).digest('hex').slice(0, 10);
      const src = readFileSync('src/sw.js', 'utf8')
        .replace('__VERSION__', version)
        .replace('"__PRECACHE__"', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src });
    },
  };
}

export default defineConfig({
  // Relative base + hash routing: the same build works at a domain root, on
  // GitHub Pages under /<repo>/<path>/, or from any static file host.
  base: './',
  plugins: [react(), nexusServiceWorker()],
  define: { __BUILD_TIME__: JSON.stringify(new Date().toISOString()) },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  server: { host: '127.0.0.1', port: 5199 },
  preview: { host: '127.0.0.1', port: 5198 },
});
