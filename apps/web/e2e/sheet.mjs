// Combine screenshots into one contact sheet: node e2e/sheet.mjs <dir> <out.png> [filter] [columns]
import { chromium } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const [dir, out, filter = '', columns = '3'] = process.argv.slice(2);
const files = readdirSync(dir).filter((f) => f.endsWith('.png') && f.includes(filter) && !f.startsWith('sheet')).sort();
const cells = files
  .map((f) => `<figure><img src="data:image/png;base64,${readFileSync(join(dir, f)).toString('base64')}"><figcaption>${f}</figcaption></figure>`)
  .join('');
const html = `<style>body{margin:0;padding:12px;background:#777;display:grid;grid-template-columns:repeat(${columns},300px);gap:12px;font:12px system-ui;color:#fff}
figure{margin:0}img{width:300px;display:block}figcaption{padding:2px 0}</style>${cells}`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: Number(columns) * 312 + 12, height: 800 } });
await page.setContent(html);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
