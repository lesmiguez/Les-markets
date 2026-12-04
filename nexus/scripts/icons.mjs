// Rasterise public/icons/icon.svg into the PNG sizes the manifest and iOS need.
// Uses Playwright's Chromium if available: `npm run icons`.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');

const svg = readFileSync('public/icons/icon.svg', 'utf8');
const browser = await chromium.launch();
const shot = async (name, size, pad = 0) => {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const inner = Math.round(size * (1 - pad * 2));
  await page.setContent(`<body style="margin:0;background:#06080b;display:grid;place-items:center;height:100vh"><div style="width:${inner}px;height:${inner}px">${svg}</div></body>`);
  writeFileSync(`public/icons/${name}`, await page.screenshot({ type: 'png' }));
  await page.close();
};
await shot('icon-192.png', 192);
await shot('icon-512.png', 512);
await shot('icon-180.png', 180);
await shot('icon-maskable-512.png', 512, 0.1);
await browser.close();
console.log('icons written');
