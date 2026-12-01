// Screenshot helper for design review: node e2e/shots.mjs <outDir> [day|night]
import { chromium, devices } from '@playwright/test';

const out = process.argv[2] ?? 'shots';
const theme = process.argv[3] ?? 'day';
const BASE = process.env.TREK_WEB ?? 'http://127.0.0.1:5173';

const browser = await chromium.launch();
const context = await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 360, height: 780 }, deviceScaleFactor: 2 });
const page = await context.newPage();
page.on('console', (m) => m.type() === 'error' && console.log('console error:', m.text()));
page.on('pageerror', (e) => console.log('page error:', e.message));
await page.addInitScript((t) => localStorage.setItem('trek.theme', t), theme);
const shot = async (name) => {
  await page.waitForTimeout(350);
  await page.screenshot({ path: `${out}/${name}-${theme}.png` });
};

await page.goto(BASE);
await shot('01-welcome');
await page.getByRole('button', { name: 'Start a new trip instead' }).click();
await page.getByLabel('Trip name').fill('Annapurna Base Camp');
await page.getByLabel('First day').fill('2026-12-04');
await page.getByLabel('Last day').fill('2026-12-20');
await page.getByLabel('Creator key').fill('dev-creator-key');
await shot('02-create');
await page.getByRole('button', { name: 'Create trip' }).click();
await page.getByLabel('Your name').fill('Neeraj');
await shot('03-who');
await page.getByRole('button', { name: 'Continue' }).click();
await page.getByRole('link', { name: 'More' }).click();
await shot('04-more');
await page.getByRole('button', { name: 'Invite someone' }).click();
await page.waitForTimeout(500);
await shot('05-invite');
await page.keyboard.press('Escape');
await page.getByRole('button', { name: /Sync status/ }).click();
await page.waitForTimeout(500);
await shot('06-sync');
await browser.close();
console.log('done');
