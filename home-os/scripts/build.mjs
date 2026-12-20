// Copies the third-party files the browser needs into public/, so everything is served
// from Home OS's own origin and no request goes to another site.
import { copyFileSync, mkdirSync } from 'node:fs';

const copies = [
  ['node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js', 'public/vendor/simplewebauthn-browser.js'],
  ['node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2', 'public/fonts/manrope-latin.woff2'],
  ['node_modules/@fontsource-variable/manrope/files/manrope-latin-ext-wght-normal.woff2', 'public/fonts/manrope-latin-ext.woff2'],
];
for (const [from, to] of copies) {
  mkdirSync(to.slice(0, to.lastIndexOf('/')), { recursive: true });
  copyFileSync(from, to);
}
console.log(`Copied ${copies.length} files into public/`);
