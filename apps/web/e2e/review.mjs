// Join the seeded trip and capture screens for review.
//   INVITE=<link> node e2e/review.mjs <outDir> <theme> <now> <step,step,...>
// Each step is "name:path" or "name:path#day-YYYY-MM-DD" (scrolls that element to the top).
import { chromium, devices } from '@playwright/test';

const [out = 'shots', theme = 'day', now = '', steps = ''] = process.argv.slice(2);
const BASE = process.env.TREK_WEB ?? 'http://127.0.0.1:5173';
const invite = process.env.INVITE;

const browser = await chromium.launch();
// Optional test position for the map screens: GEO=lat,lon sets the headless test browser's simulated GPS.
const geo = process.env.GEO?.split(',').map(Number);
const context = await browser.newContext({
  ...devices['Pixel 7'],
  viewport: { width: 360, height: 780 },
  deviceScaleFactor: 2,
  ...(geo ? { geolocation: { latitude: geo[0], longitude: geo[1], accuracy: 12 }, permissions: ['geolocation'] } : {}),
});
const page = await context.newPage();
page.on('console', (m) => m.type() === 'error' && console.log('console error:', m.text()));
page.on('pageerror', (e) => console.log('page error:', e.message));
page.on('response', (r) => r.status() >= 400 && console.log('http', r.status(), decodeURIComponent(new URL(r.url()).pathname)));
if (theme !== 'auto') await page.addInitScript((t) => localStorage.setItem('trek.theme', t), theme);

await page.goto(invite.replace(/^https?:\/\/[^/]+/, BASE));
const notListed = page.getByRole('button', { name: "I'm new here" });
await Promise.race([notListed.waitFor(), page.getByLabel('Your name').waitFor()]);
if (await notListed.isVisible()) await notListed.click();
await page.getByLabel('Your name').fill(process.env.NAME ?? 'Neeraj');
await page.getByRole('button', { name: 'Continue' }).click();
if (process.env.TOUR) await (await import(process.env.TOUR)).default(page, out, theme);
else await page.getByRole('button', { name: 'Skip' }).click();
await page.getByRole('navigation', { name: 'Main' }).waitFor();
await page.waitForTimeout(800);
process.env.OUT = out;
process.env.THEME = theme;
if (process.env.SETUP) await (await import(process.env.SETUP)).default(page);

for (const step of steps.split(',').filter(Boolean)) {
  const [name, rest] = step.split(/:(.*)/s);
  const [target, at = now] = rest.split('@');
  const [path, anchor] = target.split('#');
  if (theme === 'auto') await page.evaluate(() => localStorage.removeItem('trek.theme'));
  // A step may carry extra query parameters after a "~", e.g. "name:/~sky=rain@2026-12-08T09:00".
  const [cleanPath, extra] = path.split('~');
  await page.goto(`${BASE}${cleanPath}?${[at ? `now=${at}` : '', extra ?? ''].filter(Boolean).join('&')}`);
  await page.waitForTimeout(500);
  if (anchor === 'bottom') await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  else if (anchor?.startsWith('y')) await page.evaluate((y) => window.scrollTo(0, y), Number(anchor.slice(1)));
  else if (anchor) await page.evaluate((id) => document.getElementById(id)?.scrollIntoView({ block: 'start' }), anchor);
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${out}/${name}-${theme}.png` });
}
await browser.close();
console.log('done');
