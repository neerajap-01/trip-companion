// Review setup: the group screens.
export default async function setup(page) {
  const shot = async (name, wait = 1500) => {
    await page.waitForTimeout(wait);
    await page.screenshot({ path: `${process.env.OUT}/${name}-${process.env.THEME}.png` });
  };
  await page.goto(new URL('/talk', page.url()).href);
  await page.getByLabel('Message', { exact: true }).fill('On my way');
  await page.getByRole('button', { name: 'Send message' }).click();
  await shot('g1-talk');
  await page.goto(new URL('/map', page.url()).href);
  await page.getByRole('button', { name: /Download the map/ }).click();
  await page.locator('canvas').waitFor({ timeout: 120_000 });
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: 'Map tools' }).click();
  await page.getByRole('button', { name: 'People' }).click();
  await shot('g2-people');
  await page.getByRole('dialog').getByRole('button').filter({ hasText: 'Aarav' }).click();
  await shot('g3-person', 2500);
  await page.goto(new URL('/', page.url()).href);
  await page.getByRole('button', { name: /Weather for the next ten days/ }).click();
  await shot('g4-forecast', 3500);
  await page.keyboard.press('Escape');
  await page.goto(new URL('/more', page.url()).href);
  await page.getByRole('button', { name: /Neeraj \(you\)/ }).click();
  await shot('g5-picture');
  await page.keyboard.press('Escape');
  await page.goto(new URL('/sos', page.url()).href);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await shot('g6-whistle');
}
