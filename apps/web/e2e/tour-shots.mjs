// Review: capture each step of the setup guide.
export default async function tour(page, out, theme) {
  for (let i = 0; i < 7; i++) {
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${out}/t${i + 1}-${theme}.png` });
    await page.getByRole('button', { name: i === 6 ? 'Start using the app' : 'Next' }).click();
  }
}
