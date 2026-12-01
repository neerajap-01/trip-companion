// Review setup: search, legend, a tapped dot, adding a stop from the map, and a re-routed walk.
export default async function setup(page) {
  const shot = async (name) => {
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${process.env.OUT}/${name}-${process.env.THEME}.png` });
  };
  await page.goto(new URL('/map?now=2026-12-08T09:00', page.url()).href);
  await page.getByRole('button', { name: /Download the map/ }).click();
  await page.locator('canvas').waitFor({ timeout: 120_000 });
  await page.waitForTimeout(3000);

  await page.getByRole('button', { name: /^Layers/ }).click();
  await shot('q1-legend');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Find a place' }).click();
  await page.getByLabel('Place name').fill('tham');
  await shot('q2-search');
  await page.getByRole('button', { name: /Kathmandu \(Thamel\)/ }).click();
  await shot('q3-kathmandu');

  // Tap the health-post dot near Chhomrong (found by searching for the village, then tapping the centre).
  await page.getByRole('button', { name: 'Find a place' }).click();
  await page.getByLabel('Place name').fill('Chhomrong');
  await page.getByRole('button', { name: /^Chhomrong/ }).first().click();
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Add a stop on the map' }).click();
  await shot('q4-picking');
  await page.getByRole('button', { name: 'Pin it here' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('What', { exact: true }).fill('Tea break');
  await shot('q5-add-stop');
  await sheet.getByRole('button', { name: 'Add to plan' }).click();
  await shot('q6-stop-on-map');

  // Change today's walk to end at Dovan instead of Bamboo; the highlighted route should follow.
  await page.getByRole('link', { name: 'Plan' }).click();
  await page.locator('#day-2026-12-08').getByRole('button', { name: /Edit Chhomrong/ }).click();
  const edit = page.getByRole('dialog');
  await edit.getByLabel('To', { exact: true }).fill('Dovan');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await page.getByRole('link', { name: 'Map' }).click();
  await page.locator('canvas').waitFor();
  await shot('q7-rerouted');
}
