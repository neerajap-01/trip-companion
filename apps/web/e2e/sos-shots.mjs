// Review shots of the emergency screen at a phone and a laptop width: INVITE=<link> node e2e/sos-shots.mjs <outDir>
import { chromium } from '@playwright/test';
const out = process.argv[2];
const browser = await chromium.launch();
for (const [name, viewport] of [['phone', { width: 360, height: 780 }], ['laptop', { width: 1280, height: 800 }]]) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: name === 'phone' ? 2 : 1 });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem('trek.theme', 'day'));
  await page.goto(process.env.INVITE);
  const notListed = page.getByRole('button', { name: "I'm new here" });
  await Promise.race([notListed.waitFor(), page.getByLabel('Your name').waitFor()]);
  if (await notListed.isVisible()) await notListed.click();
  await page.getByLabel('Your name').fill('Neeraj');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  await page.goto(new URL('/sos', page.url()).href);
  for (const tab of ['Signal', 'Call', 'Location', 'Group']) {
    await page.getByRole('radio', { name: tab }).click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${out}/sos-${name}-${tab}.png`, });
  }
  await page.getByRole('button', { name: /Send SOS/ }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${out}/sos-${name}-counting.png` });
  await context.close();
}
await browser.close();
