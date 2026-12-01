// Review: the first "Who are you?" screen with the picture chooser.
import { chromium, devices } from '@playwright/test';
const [invite, out] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices['Pixel 7'], viewport: { width: 360, height: 780 }, deviceScaleFactor: 2 })).newPage();
await page.addInitScript(() => localStorage.setItem('trek.theme', 'day'));
await page.goto(invite);
await page.getByRole('button', { name: "I'm new here" }).click();
await page.getByLabel('Your name').fill('Neeraj');
await page.getByRole('radio', { name: 'Yak' }).click();
await page.getByRole('radio', { name: 'Green' }).click();
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/a0-who-day.png` });
await browser.close();
