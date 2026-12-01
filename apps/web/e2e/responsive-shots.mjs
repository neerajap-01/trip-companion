// Review shots of every screen at phone, tablet, laptop and TV widths: node e2e/responsive-shots.mjs <outDir> [only-size]
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const SERVER = 'http://127.0.0.1:8787';
const ROOT = join(import.meta.dirname, '..', '..', '..');
const out = process.argv[2];
const only = process.argv[3];
const state = join(mkdtempSync(join(tmpdir(), 'trek-shots-')), 'seed.json');
const seeded = execFileSync('node', ['scripts/seed-abc.ts', SERVER, 'dev-creator-key', state], { cwd: ROOT, encoding: 'utf8' });
const invite = /Invite link: (\S+)/.exec(seeded)[1].replace(/^https?:\/\/[^/]+/, SERVER);
const SIZES = { desk: { width: 1470, height: 812 }, phone: { width: 390, height: 800 }, tablet: { width: 820, height: 1100 }, laptop: { width: 1366, height: 768 }, tv: { width: 1920, height: 1080 } };
const PAGES = ['/', '/plan', '/map', '/money', '/more', '/sos', '/lists', '/ready', '/talk', '/card', '/walkie', '/nearby', '/storage'];
const browser = await chromium.launch();
for (const [name, viewport] of Object.entries(SIZES)) {
  if (only && only !== name) continue;
  const context = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem('trek.theme', 'day'));
  await page.goto(SERVER);
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/${name}-00-welcome.png` });
  await page.goto(invite);
  const notListed = page.getByRole('button', { name: "I'm new here" });
  await Promise.race([notListed.waitFor(), page.getByLabel('Your name').waitFor()]);
  await page.screenshot({ path: `${out}/${name}-01-who.png` });
  if (await notListed.isVisible()) await notListed.click();
  await page.getByLabel('Your name').fill('Neeraj');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/${name}-02-tour.png` });
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  for (const path of PAGES) {
    await page.goto(`${SERVER}${path}?now=2026-12-08T09:00:00%2B05:45`);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `${out}/${name}${path === '/' ? '-today' : path.replace('/', '-')}.png` });
  }
  for (const tab of ['Signal', 'Call', 'Location', 'Group']) {
    await page.goto(`${SERVER}/sos`);
    await page.getByRole('tab', { name: tab }).or(page.getByRole('radio', { name: tab })).first().click().catch(() => {});
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${name}-sos-${tab}.png` });
  }
  // A sheet, to see where it lands.
  await page.goto(`${SERVER}/?now=2026-12-08T09:00:00%2B05:45`);
  await page.getByRole('button', { name: /Quick actions|Add or start/ }).click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${out}/${name}-sheet.png` });
  if (name !== 'phone') {
    await page.goto(`${SERVER}/map`);
    await page.getByRole('button', { name: /Download the map/ }).click();
    await page.locator('canvas').waitFor({ timeout: 120_000 });
    await page.waitForTimeout(3000);
    await page.screenshot({ path: `${out}/${name}-map-loaded.png` });
    await page.getByRole('button', { name: 'Hide this card' }).click().catch(() => {});
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${name}-map-nocard.png` });
    await page.getByRole('button', { name: 'Map tools' }).click().catch(() => {});
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${name}-map-tools.png` });
  }
  await context.close();
}
await browser.close();
