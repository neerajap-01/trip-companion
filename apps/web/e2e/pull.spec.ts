import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SERVER = process.env.TREK_URL ?? 'http://127.0.0.1:8787';
const ROOT = join(import.meta.dirname, '..', '..', '..');

/** A fresh trip seeded with the real itinerary. Returns its invite link on the test server. */
function freshTrip(): string {
  const state = join(mkdtempSync(join(tmpdir(), 'trek-e2e-')), 'seed.json');
  const out = execFileSync('node', ['scripts/seed-abc.ts', SERVER, process.env.CREATOR_KEY ?? 'dev-creator-key', state], { cwd: ROOT, encoding: 'utf8' });
  const link = /Invite link: (\S+)/.exec(out)?.[1];
  if (!link) throw new Error(`Seeding failed: ${out}`);
  return link.replace(/^https?:\/\/[^/]+/, SERVER);
}

async function join_(context: BrowserContext, invite: string, name: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(invite);
  const notListed = page.getByRole('button', { name: "I'm new here" });
  await Promise.race([notListed.waitFor(), page.getByLabel('Your name').waitFor()]);
  if (await notListed.isVisible()) await notListed.click();
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  return page;
}


/** Drag one finger down the screen from (x, y), in small steps, and optionally let go. */
async function drag(page: Page, from: { x: number; y: number }, down: number, release = true) {
  const cdp = await page.context().newCDPSession(page);
  const point = (y: number) => [{ x: from.x, y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(from.y) });
  for (let moved = 10; moved <= down; moved += 10) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(from.y + moved) });
  if (release) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  return cdp;
}

test('pull down from the top of a page and let go to reload it; a small pull does nothing', async ({ browser }) => {
  const phone = await browser.newContext({ hasTouch: true });
  const a = await join_(phone, freshTrip(), 'Asha');
  await a.goto('/more');
  await a.evaluate(() => ((window as unknown as { marker: number }).marker = 1));
  const label = a.getByRole('status').filter({ hasText: /reload/i });

  // A short pull shows the hint, and letting go puts the page back without reloading.
  const cdp = await drag(a, { x: 200, y: 200 }, 60, false);
  await expect(label).toContainText('Pull to reload');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await a.waitForTimeout(500);
  expect(await a.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(1);

  // Pulled far enough, the hint changes; letting go reloads the page.
  const far = await drag(a, { x: 200, y: 200 }, 320, false);
  await expect(label).toContainText('Release to reload');
  await a.screenshot({ path: 'test-results/pull-to-reload.png' });
  await far.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => a.evaluate(() => (window as unknown as { marker?: number }).marker).catch(() => undefined), { timeout: 20_000 }).toBeUndefined();
  await expect(a.getByRole('heading', { name: 'More', level: 1 })).toBeVisible();

  // Scrolled down the page, the same gesture is an ordinary scroll, not a reload.
  await a.evaluate(() => ((window as unknown as { marker: number }).marker = 2));
  await a.evaluate(() => window.scrollTo(0, 300));
  await drag(a, { x: 200, y: 200 }, 200);
  await a.waitForTimeout(600);
  expect(await a.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(2);

  // On the map the gesture belongs to the map.
  await a.goto('/map');
  await a.evaluate(() => ((window as unknown as { marker: number }).marker = 3));
  await drag(a, { x: 200, y: 200 }, 320);
  await a.waitForTimeout(600);
  expect(await a.evaluate(() => (window as unknown as { marker?: number }).marker)).toBe(3);
  await phone.close();
});

test('pocket mode: one tap turns the screen dark and keeps the app open; a touch then a button turns it off', async ({ browser }) => {
  const phone = await browser.newContext({ hasTouch: true });
  const a = await join_(phone, freshTrip(), 'Asha');
  // Count requests to keep the screen on, whatever this browser would answer.
  await a.addInitScript(() => {
    (window as unknown as { wakes: number }).wakes = 0;
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => (((window as unknown as { wakes: number }).wakes += 1), { release: async () => undefined }) } });
  });
  await a.goto('/');
  await a.getByRole('button', { name: 'Quick actions' }).click();
  await a.getByRole('button', { name: /^Pocket mode/ }).click();
  const pocket = a.getByRole('dialog', { name: 'Pocket mode' });
  await expect(pocket).toBeVisible();
  await expect(pocket).toContainText('The walkie-talkie is listening.');
  expect(await a.evaluate(() => (window as unknown as { wakes: number }).wakes)).toBeGreaterThan(0);
  await a.screenshot({ path: 'test-results/pocket-dark.png' });

  // A stray touch does not turn it off; it only brings up the button.
  await expect(pocket.getByRole('button', { name: 'Turn off pocket mode' })).toHaveCount(0);
  await a.touchscreen.tap(200, 150);
  await expect(pocket).toBeVisible();
  await a.screenshot({ path: 'test-results/pocket-awake.png' });
  await pocket.getByRole('button', { name: 'Turn off pocket mode' }).click();
  await expect(pocket).toHaveCount(0);
  await expect(a.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await phone.close();
});

test('install as an app: one button opens the browser\'s install dialog, and the offer goes once it is installed', async ({ browser }) => {
  const phone = await browser.newContext();
  const a = await join_(phone, freshTrip(), 'Asha');
  // Nothing is offered until the browser says the site can be installed.
  await expect(a.getByRole('button', { name: 'Install', exact: true })).toHaveCount(0);
  // The browser announces it (as Chrome does on Android and on computers).
  await a.evaluate(() => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => void ((window as unknown as { prompted: number }).prompted = ((window as unknown as { prompted?: number }).prompted ?? 0) + 1),
      userChoice: Promise.resolve({ outcome: 'accepted' as const }),
    });
    window.dispatchEvent(event);
  });
  const install = a.getByRole('button', { name: 'Install', exact: true });
  await expect(install).toBeVisible();
  await a.screenshot({ path: 'test-results/install-bar.png' });
  await a.getByRole('link', { name: 'More' }).click();
  await expect(a.getByRole('button', { name: /Install as an app/ })).toBeVisible();
  await a.getByRole('link', { name: 'Today' }).click();
  await install.click();
  expect(await a.evaluate(() => (window as unknown as { prompted?: number }).prompted)).toBe(1);
  // Installed: the offer is gone from both places.
  await expect(install).toHaveCount(0);
  await a.getByRole('link', { name: 'More' }).click();
  await expect(a.getByRole('button', { name: /Install as an app/ })).toHaveCount(0);
  await phone.close();

  // On an iPhone no button can install it, so the same button shows the three steps.
  const iphone = await browser.newContext({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' });
  const i = await join_(iphone, freshTrip(), 'Bala');
  await i.getByRole('button', { name: 'Install', exact: true }).click();
  await expect(i.getByRole('dialog', { name: 'Install on this iPhone' })).toContainText('Add to Home Screen');
  await i.screenshot({ path: 'test-results/install-iphone.png' });
  await i.keyboard.press('Escape');
  // Closing the bar keeps it away; the offer stays available under More.
  await i.getByRole('button', { name: 'Hide the install offer' }).click();
  await i.reload();
  await expect(i.getByRole('button', { name: 'Install', exact: true })).toHaveCount(0);
  await i.getByRole('link', { name: 'More' }).click();
  await expect(i.getByRole('button', { name: /Install as an app/ })).toBeVisible();
  await iphone.close();
});
