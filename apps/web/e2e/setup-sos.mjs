// Review setup: the tabbed emergency screen, light options, and the header chat button.
export default async function setup(page) {
  const shot = async (name, wait = 700) => {
    await page.waitForTimeout(wait);
    await page.screenshot({ path: `${process.env.OUT}/${name}-${process.env.THEME}.png` });
  };
  await page.goto(new URL('/sos', page.url()).href);
  await shot('e1-signal');
  await page.evaluate(() => window.scrollTo(0, 520));
  await shot('e2-lights');
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.getByRole('radio', { name: 'Call' }).click();
  await shot('e3-call');
  await page.getByRole('radio', { name: 'Location' }).click();
  await shot('e4-location');
  await page.getByRole('radio', { name: 'Group' }).click();
  await shot('e5-group');
  await page.goto(new URL('/', page.url()).href);
  await page.getByRole('button', { name: 'Quick actions' }).click();
  await shot('e6-quick');
}
