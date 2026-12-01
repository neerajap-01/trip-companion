// Render the PNG icons from public/icon.svg: node e2e/icons.mjs
import { chromium } from '@playwright/test';
import { readFileSync } from 'node:fs';

const svg = readFileSync('public/icon.svg', 'utf8');
// Maskable and Apple icons are cropped by the OS, so they are full-bleed squares with the mark inset.
const fullBleed = svg.replace('rx="112"', 'rx="0"').replace('<g fill="none"', '<g transform="translate(256 256) scale(0.78) translate(-256 -256)" fill="none"');
const browser = await chromium.launch();
for (const [name, size, source] of [
  ['icon-192.png', 192, svg],
  ['icon-512.png', 512, svg],
  ['icon-maskable-512.png', 512, fullBleed],
  ['apple-touch-icon.png', 180, fullBleed],
]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${source}`);
  await page.screenshot({ path: `public/${name}`, omitBackground: true });
  await page.close();
}
await browser.close();
console.log('icons written');
