// Review setup: download the offline map pack in this browser, then wait for the map to draw.
export default async function setup(page) {
  await page.getByRole('link', { name: 'Map' }).click();
  await page.screenshot({ path: `${process.env.OUT}/k0-get-map-${process.env.THEME}.png` });
  await page.getByRole('button', { name: /Download the map/ }).click();
  await page.locator('canvas').waitFor({ timeout: 120_000 });
  await page.waitForTimeout(4000);
}
