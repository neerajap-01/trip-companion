// Review setup: the reorganised map controls, the SOS sheet, the tilted view and Kathmandu labels.
export default async function setup(page) {
  const shot = async (name) => {
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${process.env.OUT}/${name}-${process.env.THEME}.png` });
  };
  const tool = async (label) => {
    await page.getByRole('button', { name: 'Map tools' }).click();
    await page.getByRole('button', { name: label }).click();
  };
  await page.goto(new URL('/map?now=2026-12-08T09:00', page.url()).href);
  await page.getByRole('button', { name: /Download the map/ }).click();
  await page.locator('canvas').waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);
  await shot('r1-default');
  await page.getByRole('button', { name: 'Map tools' }).click();
  await shot('r2-tools-open');
  await page.getByRole('button', { name: 'Map tools' }).click();
  await page.getByRole('button', { name: 'SOS' }).click();
  await shot('r3-sos-sheet');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Centre on my position' }).click();
  await tool('Tilted 3D view');
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await shot('r4-tilted');
  await tool('Full screen');
  await shot('r5-fullscreen');
  await tool('Leave full screen');
  await tool('Flat view');
  await tool('Find a place');
  await page.getByLabel('Place name').fill('tham');
  await page.getByRole('button', { name: /Kathmandu \(Thamel\)/ }).click();
  await page.waitForTimeout(2500);
  await shot('r6-kathmandu');
}
