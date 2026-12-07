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
  await page.goto(`${invite.split('#')[0]}?now=2026-12-07T09:00#${invite.split('#')[1]}`);
  const notListed = page.getByRole('button', { name: "I'm new here" });
  await Promise.race([notListed.waitFor(), page.getByLabel('Your name').waitFor()]);
  if (await notListed.isVisible()) await notListed.click();
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  // New members land in the setup guide; these tests are about what comes after it.
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  return page;
}

async function addExpense(page: Page, amount: string, title: string) {
  await page.getByRole('link', { name: 'Money' }).click();
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  await page.getByLabel(/Amount in/).fill(amount);
  await page.getByLabel('Description').fill(title);
  await page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(page.getByText(title)).toBeVisible();
}

const syncPill = (page: Page) => page.getByRole('button', { name: /Sync status/ });

test('two phones: one goes offline, both add expenses, then they agree', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');

  // The seeded itinerary arrived, and each sees the other.
  await expect(a.getByRole('heading', { name: /Ghandruk.*Chhomrong/ })).toBeVisible();
  await a.getByRole('link', { name: 'More' }).click();
  await expect(a.getByText('Bala')).toBeVisible();

  // Wait until the app is saved for offline use, then cut A's connection and restart it.
  await a.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => a.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.active)).toBe(true);
  await phoneA.setOffline(true);
  await a.reload();
  await expect(a.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await a.getByRole('link', { name: 'Today' }).click();
  await expect(a.getByRole('heading', { name: /Ghandruk.*Chhomrong/ })).toBeVisible();

  // Offline, A adds an expense. It is saved and shown at once, and flagged as waiting.
  await addExpense(a, '900', 'Dal bhat at Bamboo');
  await expect(syncPill(a)).toHaveAccessibleName(/1 waiting/);

  // Meanwhile B, still online, adds another and edits the plan.
  await addExpense(b, '600', 'Jeep share');
  await expect(b.getByText('Dal bhat at Bamboo')).toHaveCount(0);

  // A survives a restart while still offline: nothing is lost.
  await a.reload();
  await a.getByRole('link', { name: 'Money' }).click();
  await expect(a.getByText('Dal bhat at Bamboo')).toBeVisible();
  await expect(syncPill(a)).toHaveAccessibleName(/1 waiting/);

  // Signal returns. Without anyone doing anything, both phones end up with both expenses.
  await phoneA.setOffline(false);
  await expect(a.getByText('Jeep share')).toBeVisible({ timeout: 20_000 });
  await expect(b.getByText('Dal bhat at Bamboo')).toBeVisible({ timeout: 20_000 });
  await expect(syncPill(a)).toHaveAccessibleName(/Synced/);

  // And they agree on the money: 900 + 600 NPR split two ways. A paid 150 NPR more than their share.
  // 150 NPR at the peg is 93.75 INR, shown as whole rupees.
  await expect(a.getByText('Overall, you are owed')).toBeVisible();
  await expect(b.getByText('Overall, you owe')).toBeVisible();
  await expect(a.getByText('94 INR').first()).toBeVisible();
  await expect(b.getByText('94 INR').first()).toBeVisible();

  await phoneA.close();
  await phoneB.close();
});

test('a check-in is scored, saved and shown to the others; the emergency card opens offline', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');

  await a.getByRole('button', { name: 'Check in' }).click();
  const sheet = a.getByRole('dialog');
  await sheet.getByRole('radiogroup', { name: 'Headache' }).getByRole('radio', { name: 'Mild' }).click();
  await sheet.getByRole('radiogroup', { name: 'Tiredness' }).getByRole('radio', { name: 'Very' }).click();
  await sheet.getByRole('button', { name: 'Save check-in' }).click();
  await expect(sheet.getByRole('heading', { name: 'Mild altitude sickness' })).toBeVisible();
  await expect(sheet.getByText('Do not go higher today')).toBeVisible();
  await sheet.getByRole('button', { name: 'Done' }).click();

  // The other phone sees it without refreshing.
  await expect(b.getByText('Mild altitude sickness')).toBeVisible({ timeout: 15_000 });

  // A red flag is always an emergency, whatever the score.
  await b.getByRole('button', { name: 'Check in' }).click();
  const sheetB = b.getByRole('dialog');
  await sheetB.getByLabel('Out of breath while resting').check();
  await sheetB.getByRole('button', { name: 'Save check-in' }).click();
  await expect(sheetB.getByRole('heading', { name: 'Emergency' })).toBeVisible();
  await sheetB.getByRole('link', { name: 'Open my emergency card' }).click();
  await expect(b.getByRole('article', { name: /^Emergency card of / })).toBeVisible();

  // The emergency card needs no network.
  await a.evaluate(() => navigator.serviceWorker.ready);
  await phoneA.setOffline(true);
  await a.goto('/sos');
  await expect(a.getByText('Altitude: when to go down now')).toBeVisible();
  await expect(a.getByText('Whistle signals')).toBeVisible();

  await phoneA.close();
  await phoneB.close();
});

test('the plan can be edited offline and Plan B can be chosen', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext();
  const page = await join_(phone, invite, 'Asha');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await phone.setOffline(true);

  await page.getByRole('link', { name: 'Plan' }).click();
  const day10 = page.locator('#day-2026-12-10');
  await expect(day10.getByRole('heading', { name: /Himalaya.*Annapurna Base Camp/ })).toBeVisible();
  await expect(day10.getByText(/Sleeping [\d,]+ m higher than the night before/)).toBeVisible();
  await day10.getByRole('radio', { name: /Plan B/ }).click();
  await expect(day10.getByRole('heading', { name: /Himalaya.*Machhapuchhre Base Camp/ })).toBeVisible();
  // The choice carries to the next day too: Plan B there is the pre-dawn walk up.
  await expect(page.locator('#day-2026-12-11').getByRole('heading', { name: /Machhapuchhre Base Camp.*Annapurna Base Camp/ })).toBeVisible();

  // Add a stop on the bungee day.
  const day16 = page.locator('#day-2026-12-16');
  await day16.getByRole('button', { name: 'Add to this day' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('What', { exact: true }).fill('Paragliding');
  await sheet.getByLabel('Where').fill('Sarangkot');
  await sheet.getByRole('button', { name: 'Add to plan' }).click();
  await expect(day16.getByRole('heading', { name: 'Paragliding' })).toBeVisible();

  // Tick a to-do; all of it survives a restart with no connection.
  await page.locator('#day-2026-12-04').getByRole('button', { name: 'Night in Thamel' }).click();
  await page.locator('#day-2026-12-04').getByLabel('Book a room in Thamel').check();
  // Three offline changes so far (Plan B, the new stop, the tick), all held on the phone.
  await expect(syncPill(page)).toHaveAccessibleName(/3 waiting/);
  await page.reload();
  await page.getByRole('link', { name: 'Plan' }).click();
  await expect(page.locator('#day-2026-12-16').getByRole('heading', { name: 'Paragliding' })).toBeVisible();
  await expect(page.locator('#day-2026-12-10').getByRole('heading', { name: /Machhapuchhre Base Camp/ })).toBeVisible();
  await page.locator('#day-2026-12-04').getByRole('button', { name: 'Night in Thamel' }).click();
  await expect(page.locator('#day-2026-12-04').getByLabel('Book a room in Thamel')).toBeChecked();
  await phone.close();
});

test('a new member is walked through setup, and can reopen the guide later', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext();
  const page = await phone.newPage();
  await page.goto(invite);
  await page.getByLabel('Your name').fill('Asha');
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: /Welcome to Annapurna Base Camp/ })).toBeVisible();
  const titles = ['Put it on your Home Screen', 'Your emergency details', 'The offline map', 'Money, without the arguments', 'Bring the others in', 'Finding your way around'];
  for (const title of titles) {
    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Start using the app' }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

  // It does not come back on the next launch, but is one tap away under More.
  await page.reload();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('link', { name: /Setup guide/ }).click();
  await expect(page.getByRole('heading', { name: /Welcome to Annapurna Base Camp/ })).toBeVisible();

  // Emergency details entered in the guide are saved with the right country code.
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  await page.getByRole('button', { name: 'Add my details' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Blood group').click();
  await sheet.getByRole('option', { name: 'O+' }).click();
  await sheet.getByLabel('Medical notes').fill('Allergic to penicillin');
  await sheet.getByLabel('Their name', { exact: true }).fill('Meera');
  await sheet.getByLabel('Their phone', { exact: true }).fill('98765 43210');
  await sheet.getByRole('button', { name: 'Save details' }).click();
  // The step lists what is saved and what is still missing.
  await expect(page.getByText('Meera, +91 98765 43210')).toBeVisible();
  await expect(page.getByText('Allergic to penicillin')).toBeVisible();
  await expect(page.getByText('Not added yet').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit my details' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('link', { name: 'SOS' }).click();
  await page.getByRole('tab', { name: 'Group' }).click();
  await expect(page.getByRole('link', { name: 'Call +91 98765 43210' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'WhatsApp +91 98765 43210' })).toHaveAttribute('href', 'https://wa.me/919876543210');
  await phone.close();
});

test('group: who is connected, chat, push-to-talk and live location', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['microphone'] });
  // B is "at Bamboo" and allows location.
  const phoneB = await browser.newContext({ permissions: ['microphone', 'geolocation'], geolocation: { latitude: 28.45702, longitude: 83.85693, accuracy: 10 } });
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');

  await a.goto('/talk');
  await b.goto('/talk');
  // Each sees the other as connected.
  await expect(a.getByRole('listitem').filter({ hasText: 'Bala' }).getByText('connected')).toBeVisible({ timeout: 15_000 });
  await expect(b.getByRole('listitem').filter({ hasText: 'Asha' }).getByText('connected')).toBeVisible({ timeout: 15_000 });

  // A text message arrives without refreshing.
  await a.getByLabel('Message', { exact: true }).fill('Reached the bridge');
  await a.getByRole('button', { name: 'Send message' }).click();
  await expect(b.getByText('Reached the bridge')).toBeVisible({ timeout: 15_000 });

  // A voice message in the chat: tap the microphone, talk, then send. Deleting it sends nothing.
  await a.getByRole('button', { name: 'Record a voice message' }).click();
  await expect(a.getByRole('group', { name: 'Recording a voice message' })).toBeVisible({ timeout: 20_000 });
  await a.waitForTimeout(1200);
  await a.getByRole('button', { name: 'Delete the recording' }).click();
  await a.waitForTimeout(500);
  await expect(a.getByRole('button', { name: /Play voice clip from you/ })).toHaveCount(0);
  await a.getByRole('button', { name: 'Record a voice message' }).click();
  await a.waitForTimeout(1500);
  await a.getByRole('button', { name: 'Send voice message' }).click();
  await expect(a.getByRole('button', { name: /Play voice clip from you/ })).toBeVisible({ timeout: 10_000 });
  const clip = b.getByRole('button', { name: /Play voice clip from Asha/ });
  await expect(clip).toBeVisible({ timeout: 15_000 });
  await expect(clip).toContainText('Voice');
  // The clip itself downloads and plays on B.
  await clip.click();
  await b.waitForTimeout(1500);
  await expect(b.getByText('Not downloaded yet')).toHaveCount(0);

  // Walkie-talkie mode: while A holds the button, B hears A live and B's button is locked.
  await a.goto('/walkie');
  await b.goto('/walkie');
  const talk = a.getByRole('button', { name: 'Hold to talk' });
  await expect(b.getByText('Channel clear')).toBeVisible();
  await b.getByRole('heading', { name: 'Walkie-talkie' }).click(); // a first touch, so B's phone may make sound
  await talk.hover(); // waits until the screen has finished appearing and the button can be pressed
  await a.mouse.down();
  await expect(a.getByText('You are on air')).toBeVisible({ timeout: 20_000 });
  await expect(b.getByText('Asha is talking')).toBeVisible({ timeout: 10_000 });
  await expect(b.getByRole('button', { name: 'Hold to talk' })).toHaveAttribute('aria-disabled', 'true');
  // Sound is arriving on B while A is still holding the button: it is live, not sent afterwards.
  await expect.poll(async () => Number(await b.locator('[data-heard]').getAttribute('data-heard')), { timeout: 10_000 }).toBeGreaterThan(5);
  await b.screenshot({ path: 'test-results/walkie-busy.png' });
  await a.screenshot({ path: 'test-results/walkie-talking.png' });
  await a.mouse.up();
  await expect(a.getByText('Channel clear')).toBeVisible({ timeout: 10_000 });
  await expect(b.getByText('Channel clear')).toBeVisible({ timeout: 20_000 });
  await expect(b.getByRole('button', { name: 'Hold to talk' })).toHaveAttribute('aria-disabled', 'false');
  const heardAfter = Number(await b.locator('[data-heard]').getAttribute('data-heard'));
  expect(await b.screenshot({ path: 'test-results/walkie-clear.png' })).toBeTruthy();
  await b.waitForTimeout(700);
  expect(Number(await b.locator('[data-heard]').getAttribute('data-heard'))).toBe(heardAfter); // and it stops when A lets go

  // It is live only: when B leaves (closes the app), A's button is locked.
  await b.goto('about:blank');
  await expect(a.getByText('Nobody else is connected')).toBeVisible({ timeout: 40_000 });
  await expect(a.getByRole('button', { name: 'Hold to talk' })).toHaveAttribute('aria-disabled', 'true');
  await b.goto('/walkie');
  await expect(a.getByText('Channel clear')).toBeVisible({ timeout: 40_000 });
  await a.goto('/talk');
  await expect(a.getByRole('button', { name: /Play voice clip from you/ })).toHaveCount(1);
  await b.goto('/talk');
  await expect(b.getByRole('button', { name: /Play voice clip from Asha/ })).toHaveCount(1);

  // B shares location from the emergency card; A then sees B in the People list on the map.
  await b.goto('/sos');
  await b.getByRole('tab', { name: 'Location' }).click();
  await b.getByLabel(/Share my live location with the group/).check();
  await a.goto('/map');
  await a.getByRole('button', { name: /Download the map/ }).click();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'People' }).click();
  const row = a.getByRole('dialog').getByRole('button').filter({ hasText: 'Bala' });
  await expect(row).toContainText('on the map', { timeout: 20_000 });
  await row.click();
  // Tapping B opens their card, with the two ways to reach them.
  await expect(a.getByRole('button', { name: 'Message' })).toBeVisible();
  await expect(a.getByRole('button', { name: 'Walkie', exact: true })).toBeVisible();
  await expect(a.getByRole('button', { name: 'Bala, on the map' })).toBeVisible();

  // B puts their position into the chat; A opens it on the map, or can hand it to another map app.
  await b.goto('/talk');
  await b.getByRole('button', { name: 'Share my location' }).click();
  await expect(b.getByRole('listitem').filter({ hasText: 'My location' })).toBeVisible({ timeout: 20_000 });
  await a.goto('/talk');
  const shared = a.getByRole('listitem').filter({ hasText: "Bala's location" });
  await expect(shared).toContainText('Bamboo', { timeout: 20_000 });
  // "Other apps": the test phone is an Android, so it is a link the phone answers with its own list of map apps.
  // (On an iPhone, which has no such list, the same button opens a chooser inside the app.)
  await expect(shared.getByRole('link', { name: 'Other apps' })).toHaveAttribute('href', /^geo:28\.45702,83\.85693/);
  await a.screenshot({ path: 'test-results/chat-location.png' });
  await shared.getByRole('button', { name: 'Show on map' }).click();
  await a.locator('canvas').waitFor();
  await expect(a.getByText("Bala's position")).toBeVisible();
  await expect(a.getByText(/28\.45702, 83\.85693/)).toBeVisible();
  await a.waitForTimeout(2500);
  await a.screenshot({ path: 'test-results/map-spot.png' });
  await a.getByRole('button', { name: 'Close this position' }).click();
  await expect(a.getByText("Bala's position")).toHaveCount(0);

  await phoneA.close();
  await phoneB.close();
});

test('the whistle signals can be sounded and stopped', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext();
  const page = await join_(phone, invite, 'Asha');
  await page.goto('/sos');
  await page.getByRole('button', { name: /Sound Six blasts/ }).click();
  await expect(page.getByRole('button', { name: /Stop Six blasts/ })).toBeVisible();
  await page.getByRole('button', { name: /Stop Six blasts/ }).click();
  await expect(page.getByRole('button', { name: /Sound Six blasts/ })).toBeVisible();
  // Continuous blasting keeps going until stopped.
  await page.getByRole('button', { name: 'Sound Keep blasting' }).click();
  await page.waitForTimeout(3000);
  await expect(page.getByRole('button', { name: 'Stop Keep blasting' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop Keep blasting' }).click();

  // The light signal takes over the screen and stops on a tap.
  await page.getByRole('button', { name: 'Flash SOS' }).click();
  await expect(page.getByRole('button', { name: 'Stop the light signal' })).toBeVisible();
  await page.getByRole('button', { name: 'Stop the light signal' }).click();
  await expect(page.getByRole('button', { name: 'Stop the light signal' })).toHaveCount(0);
  await phone.close();
});

test('money, the Splitwise way: several payers, percentages, a two-person expense, settling up, activity', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext();
  const phoneC = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  await join_(phoneC, invite, 'Chitra');
  await a.getByRole('link', { name: 'Money' }).click();
  await expect(a.getByRole('main').getByRole('button', { name: /^Chitra/ })).toBeVisible({ timeout: 15_000 });
  const sheet = a.getByRole('dialog');
  const money = (text: string | RegExp) => a.getByRole('main').getByText(text);

  // 1. A group expense paid by two people, split by percentage.
  await a.getByRole('button', { name: 'Add expense' }).click();
  await expect(sheet.getByRole('button', { name: /With you and/ })).toContainText('Everyone (3)');
  await sheet.getByLabel('Description').fill('Lodge at Chhomrong');
  await sheet.getByLabel(/Amount in/).fill('3000');
  await sheet.getByRole('button', { name: /Paid by you/ }).click();
  await sheet.getByRole('button', { name: 'Several people' }).click();
  await sheet.getByLabel('You paid').fill('2000');
  await expect(sheet.getByText('1,000 NPR left')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeDisabled();
  await sheet.getByLabel('Bala paid').fill('1000');
  await expect(sheet.getByText('All accounted for')).toBeVisible();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet.getByRole('button', { name: /Paid by 2 people/ })).toBeVisible();

  await sheet.getByRole('button', { name: /Split equally/ }).click();
  await sheet.getByRole('tab', { name: 'Split by percentages' }).click();
  await sheet.getByLabel('You: percentage').fill('50');
  await sheet.getByLabel('Bala: percentage').fill('30');
  await expect(sheet.getByText('20% left')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeDisabled();
  await sheet.getByLabel('Chitra: percentage').fill('20');
  await expect(sheet.getByText('100% of 100%')).toBeVisible();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet.getByRole('button', { name: /Split unequally/ })).toBeVisible();
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(money('Lodge at Chhomrong')).toBeVisible();
  // Asha paid 2,000 NPR and owes 50% (1,500): she lent 500 NPR = 312.50 INR, shown as 313 INR.
  await expect(money('you lent')).toBeVisible();
  await expect(money('313 INR').first()).toBeVisible();

  // 2. A non-group expense: only Asha and Chitra. "Chitra is owed the full amount."
  await a.getByRole('button', { name: 'Add expense' }).click();
  await sheet.getByRole('button', { name: /With you and/ }).click();
  await sheet.getByRole('radio', { name: /Chitra/ }).click();
  await sheet.getByRole('button', { name: 'Done' }).click();
  await sheet.getByLabel('Description').fill('Taxi to the bus park');
  await sheet.getByLabel(/Amount in/).fill('800');
  await sheet.getByRole('button', { name: /Split equally/ }).click();
  await sheet.getByRole('radio', { name: /Chitra is owed the full amount/ }).click();
  await expect(sheet.getByRole('button', { name: /Paid by Chitra/ })).toBeVisible();
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(money('Taxi to the bus park')).toBeVisible();

  // Bala was not part of the taxi: his phone says so, and his balance only reflects the lodge.
  await b.getByRole('link', { name: 'Money' }).click();
  const taxi = b.getByRole('button', { name: /Taxi to the bus park/ });
  await expect(taxi).toBeVisible({ timeout: 15_000 });
  await expect(taxi).toContainText('not involved');
  // Bala paid 1,000 NPR and owes 30% (900): he lent 100 NPR = 62.50 INR.
  await expect(b.getByText('Overall, you are owed')).toBeVisible();

  // 3. The expense opens as a summary of who paid and who owes, before any editing.
  await a.getByRole('button', { name: /Lodge at Chhomrong/ }).click();
  await expect(sheet.getByText('paid 2,000 NPR and owe 1,500 NPR')).toBeVisible();
  await expect(sheet.getByText('paid 1,000 NPR and owes 900 NPR')).toBeVisible();
  await expect(sheet.getByText('owes 600 NPR')).toBeVisible();
  await a.keyboard.press('Escape');

  // 4. Settle up: Asha owes Chitra for the taxi, less what Chitra owes for the lodge.
  await a.getByRole('button', { name: 'Settle up' }).click();
  await sheet.getByRole('button', { name: /^Chitra/ }).click();
  await expect(sheet.getByRole('heading', { name: 'Record a payment' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Record payment' }).click();
  await expect(a.getByRole('button', { name: /Chitra.*settled up/ })).toBeVisible();

  // 5. Activity lists it all, newest first.
  await a.getByRole('tab', { name: 'Activity' }).click();
  await expect(a.getByText('recorded a payment').first()).toBeVisible();
  await expect(a.getByText('“Taxi to the bus park”')).toBeVisible();
  await expect(a.getByText('“Lodge at Chhomrong”')).toBeVisible();

  await phoneA.close();
  await phoneB.close();
  await phoneC.close();
});

test('an emergency signal alerts the others, even if they only connect later', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');

  // B is out of signal when A calls for help.
  await b.evaluate(() => navigator.serviceWorker.ready);
  await phoneB.setOffline(true);
  await a.goto('/sos');
  await a.getByRole('button', { name: 'Sound Three blasts' }).click();
  // A countdown first, in case it was a slip of the thumb. A does not wait it out.
  await expect(a.getByText(/Telling the others in \d+ s/)).toBeVisible();
  await a.getByRole('button', { name: 'Tell them now' }).click();
  await expect(a.getByText('The others have been told you need help')).toBeVisible();
  await expect(a.getByText('Nobody has seen it yet')).toBeVisible();
  await expect(b.getByRole('alertdialog')).toHaveCount(0);

  // B gets a connection again: the alert is waiting.
  await phoneB.setOffline(false);
  const alert = b.getByRole('alertdialog');
  await expect(alert).toBeVisible({ timeout: 25_000 });
  await expect(alert).toContainText('Asha');
  await expect(alert).toContainText('I need help');
  await expect(alert).toContainText('Sounded three whistle blasts');
  await alert.getByRole('button', { name: 'I have seen this' }).click();
  await expect(alert).toHaveCount(0);

  // A learns that B has seen it, then says they are all right.
  await expect(a.getByText('Seen by Bala.')).toBeVisible({ timeout: 15_000 });
  await a.getByRole('button', { name: 'I am OK' }).click();
  await expect(a.getByText('The others have been told you need help')).toHaveCount(0);

  // A false alarm called off during the countdown never reaches B.
  await a.getByRole('button', { name: 'Sound Three blasts' }).click();
  await a.getByRole('button', { name: 'I am OK, do not send' }).click();
  await expect(a.getByText(/Telling the others/)).toHaveCount(0);
  await b.waitForTimeout(2500);
  await expect(b.getByRole('alertdialog')).toHaveCount(0);

  // A milder signal ("come to me") also reaches B, without the urgent wording.
  await a.getByRole('button', { name: 'Sound Two blasts' }).click();
  await a.getByRole('button', { name: 'Tell them now' }).click();
  const mild = b.getByRole('alertdialog');
  await expect(mild).toContainText('Come to me', { timeout: 15_000 });
  await expect(mild).toContainText('Signal from your group');
  await mild.getByRole('button', { name: 'I have seen this' }).click();
  await expect(mild).toHaveCount(0);

  // Everything that was sent to the group is also in the chat, as a record.
  await b.goto('/talk');
  await expect(b.getByText(/Asha: “I need help”\. Sounded three whistle blasts\. Position not known\. Seen by you\./)).toBeVisible();
  await expect(b.getByText('Asha said “I am OK”.')).toBeVisible();
  await expect(b.getByText(/Asha: “Come to me”/)).toBeVisible();

  // A quarter of an hour later the same updates are folded into one line that opens on a tap.
  await b.addInitScript(() => {
    const real = Date.now.bind(Date);
    Date.now = () => real() + 15 * 60_000;
  });
  await b.goto('/talk');
  const folded = b.getByRole('button', { name: '3 updates' });
  await expect(folded).toBeVisible();
  await expect(b.getByText('Asha said “I am OK”.')).toHaveCount(0);
  await b.screenshot({ path: 'test-results/chat-folded.png' });
  await folded.click();
  await expect(b.getByText('Asha said “I am OK”.')).toBeVisible();
  await phoneA.close();
  await phoneB.close();
});

test('the emergency card shows who someone is, with a code to scan', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext();
  const a = await join_(phone, invite, 'Asha');
  await a.goto('/more');
  await a.getByRole('link', { name: /Emergency card/ }).click();
  const card = a.getByRole('article', { name: 'Emergency card of Asha' });
  await expect(card).toBeVisible();
  await expect(a.getByText('Your card is not complete')).toBeVisible();

  await a.getByRole('button', { name: 'Edit my details' }).click();
  const sheet = a.getByRole('dialog');
  await sheet.getByLabel('Blood group').click();
  await sheet.getByRole('option', { name: 'O+' }).click();
  await sheet.getByLabel('Phone', { exact: true }).fill('9876500002');
  await sheet.getByLabel('Nationality').fill('Indian');
  await sheet.getByLabel('Date of birth').fill('1996-03-14');
  await sheet.getByLabel('Medical notes').fill('Allergic to penicillin');
  await sheet.getByLabel('Their name', { exact: true }).fill('Meera');
  await sheet.getByLabel('Relation', { exact: true }).fill('Sister');
  await sheet.getByLabel('Their phone', { exact: true }).fill('9876500001');
  await sheet.getByRole('button', { name: 'Save details' }).click();

  await expect(card).toContainText('O+');
  await expect(card).toContainText('Indian');
  await expect(card).toContainText('14 Mar 1996 (age 30)');
  await expect(card).toContainText('Meera · Sister');
  await expect(card.getByRole('link', { name: 'Call Meera' })).toHaveAttribute('href', 'tel:+919876500001');
  await expect(a.getByText('Your card is not complete')).toHaveCount(0);
  await expect(a.getByRole('img', { name: 'Code holding the emergency card of Asha' })).toBeVisible();
  await expect(a.getByRole('button', { name: 'Show on the lock screen' })).toBeVisible();
  await a.screenshot({ path: 'test-results/card.png' });
  await a.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await a.screenshot({ path: 'test-results/card-2.png' });

  // One press on SOS: a minute to cancel, then the group is told and family is one tap away.
  const b = await join_(await browser.newContext(), invite, 'Bala');
  await a.goto('/sos');
  await a.getByRole('button', { name: /Send SOS/ }).click();
  const sos = a.getByRole('dialog', { name: 'SOS' });
  await expect(sos.getByText(/Telling your group in \d+ s/)).toBeVisible();
  await expect(b.getByRole('alertdialog')).toHaveCount(0);
  await sos.getByRole('button', { name: 'Lost', exact: true }).click();
  await sos.getByText('Read the message').click();
  const message = sos.getByTestId('sos-text');
  await expect(message).toContainText('SOS from Asha. I need help.');
  await expect(message).toContainText('What happened: Lost');
  await expect(message).toContainText('About me: Indian, age 30, blood group O+, phone +91 98765 00002');
  await expect(message).toContainText(/Open our trip.*\/join#t=/);
  await expect(sos.getByRole('link', { name: 'Text message to Meera' })).toHaveAttribute('href', /^sms:\+919876500001\?&body=SOS%20from%20Asha/);
  await expect(sos.getByRole('link', { name: 'WhatsApp to Meera' })).toHaveAttribute('href', /^https:\/\/wa\.me\/919876500001\?text=SOS/);
  await a.screenshot({ path: 'test-results/sos-counting.png' });

  // Not waiting out the minute in the test.
  await sos.getByRole('button', { name: 'Send now' }).click();
  await expect(sos.getByText('Your group has been told')).toBeVisible();
  const alert = b.getByRole('alertdialog');
  await expect(alert).toContainText('SOS, I need help', { timeout: 20_000 });
  await expect(alert).toContainText('Lost');
  // Bala can message Asha's sister on her behalf.
  await expect(alert.getByRole('link', { name: 'Text message to Meera' })).toHaveAttribute('href', /body=SOS%20about%20Asha%2C%20sent%20by%20Bala/);
  await b.screenshot({ path: 'test-results/sos-incoming.png' });
  await alert.getByRole('button', { name: 'I have seen this' }).click();
  await expect(sos.getByText('Seen by Bala.')).toBeVisible({ timeout: 15_000 });

  // In the chat the SOS reads as Asha's own message, not as a system update.
  await b.goto('/talk');
  const said = b.getByRole('listitem').filter({ hasText: 'SOS. I need help' });
  await expect(said).toContainText('Asha');
  await expect(said).toContainText('Lost');
  await expect(said).toContainText('Seen by you');
  await b.screenshot({ path: 'test-results/chat-sos.png' });
  await a.screenshot({ path: 'test-results/sos-message.png' });
  await phone.close();
});

test('a trip erased on the server disappears from the phone on the next visit', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext();
  const a = await join_(phone, invite, 'Asha');
  const [, trip, key] = /#t=([^&]+)&k=(.+)$/.exec(invite)!;
  const erased = await a.request.post(`/api/trips/${trip}/erase`, { headers: { Authorization: `Bearer ${key}`, 'X-Creator-Key': 'dev-creator-key' } });
  expect(erased.status()).toBe(200);
  await a.reload();
  await expect(a.getByText('That trip was deleted')).toBeVisible({ timeout: 20_000 });
  await expect(a.getByRole('button', { name: 'Start a new trip instead' })).toBeVisible();
  // It stays gone after another reload, and the note is not repeated.
  await a.reload();
  await expect(a.getByRole('button', { name: 'Start a new trip instead' })).toBeVisible();
  await expect(a.getByText('That trip was deleted')).toHaveCount(0);
  await phone.close();
});

test('nearby: with no internet at all, two phones link by code, swap changes and use the walkie-talkie', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['microphone'] });
  const phoneB = await browser.newContext({ permissions: ['microphone'] });
  // B has notifications switched on. The test browser refuses real notifications, so what the app
  // asks to show is recorded instead.
  await phoneB.addInitScript(() => {
    localStorage.setItem('trek.push', 'on');
    Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'granted' });
    const shown: string[] = ((window as unknown as { shown: string[] }).shown = []);
    ServiceWorkerRegistration.prototype.showNotification = async (title: string, options?: NotificationOptions) => {
      const at = shown.findIndex((n) => n.startsWith(`${options?.tag}|`));
      if (at >= 0) shown.splice(at, 1); // the same tag replaces what is showing
      shown.push(`${options?.tag}|${title}: ${options?.body}`);
    };
  });
  // A loses the internet before B has even joined, so the two have never been connected to each other in any way.
  // "On a hotspot with no internet": the phones still have a network between them, but nothing reaches the server.
  const noServer = async (phone: BrowserContext) => {
    await phone.route('**/api/**', (route) => route.abort());
    await phone.routeWebSocket(/\/api\//, (ws) => ws.close());
  };
  const a = await join_(phoneA, invite, 'Asha');
  await a.evaluate(() => navigator.serviceWorker.ready);
  await noServer(phoneA);
  const b = await join_(phoneB, invite, 'Bala');
  await b.evaluate(() => navigator.serviceWorker.ready);
  await noServer(phoneB);
  await a.goto('/nearby');
  await b.goto('/nearby');
  await expect(a.getByText('No phone linked yet')).toBeVisible();

  // A shows a code; B takes it and shows a reply; A takes the reply. (Typed here; on phones it is a camera scan.)
  await a.getByRole('button', { name: 'Show my code' }).click();
  await a.getByText('Camera not reading it?').click();
  const first = await a.getByLabel('My code, as text').inputValue();
  expect(first).toMatch(/^TREK1o/);
  await a.screenshot({ path: 'test-results/nearby-code.png' });
  await b.getByRole('button', { name: "Scan another phone's code" }).click();
  await b.getByText('Type the code instead').click();
  await b.getByLabel('First code').fill(first);
  await b.getByRole('button', { name: 'Use this code' }).click();
  await b.getByText('Camera not reading it?').click();
  const reply = await b.getByLabel('Reply code, as text').inputValue();
  expect(reply).toMatch(/^TREK1a/);
  await a.getByRole('button', { name: 'They scanned it. Scan their reply' }).click();
  await a.getByText('Type the code instead').click();
  await a.getByLabel('Reply code').fill(reply);
  await a.getByRole('button', { name: 'Use this code' }).click();

  // Both now show the other as linked.
  await expect(a.getByRole('region', { name: 'Linked phones' })).toContainText('Bala', { timeout: 20_000 });
  await expect(b.getByRole('region', { name: 'Linked phones' })).toContainText('Asha', { timeout: 20_000 });
  await a.screenshot({ path: 'test-results/nearby-linked.png' });

  // A message typed on A reaches B over the direct link (the server is unreachable).
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('link', { name: /Group chat Messages/ }).click();
  await a.getByLabel('Message', { exact: true }).fill('No signal here, but we are linked');
  await a.getByRole('button', { name: 'Send message' }).click();
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('link', { name: /Group chat Messages/ }).click();
  await expect(b.getByText('No signal here, but we are linked')).toBeVisible({ timeout: 15_000 });
  // And one from B reaches A.
  await b.getByLabel('Message', { exact: true }).fill('Got it');
  await b.getByRole('button', { name: 'Send message' }).click();
  await expect(a.getByText('Got it')).toBeVisible({ timeout: 15_000 });

  // The walkie-talkie works over the same link.
  // (Moving between screens inside the app keeps the link; reloading the page would drop it.)
  for (const page of [a, b]) {
    await page.getByRole('link', { name: 'More' }).click();
    await page.getByRole('link', { name: /Walkie-talkie Hold to talk/ }).click();
  }
  await expect(a.getByText('Channel clear')).toBeVisible({ timeout: 10_000 });
  await expect(b.getByText('Channel clear')).toBeVisible({ timeout: 10_000 });
  const talk = a.getByRole('button', { name: 'Hold to talk' });
  await talk.hover();
  await a.mouse.down();
  await expect(a.getByText('You are on air')).toBeVisible({ timeout: 20_000 });
  await expect(b.getByText('Asha is talking')).toBeVisible({ timeout: 10_000 });
  await expect.poll(async () => Number(await b.locator('[data-heard]').getAttribute('data-heard')), { timeout: 10_000 }).toBeGreaterThan(5);
  await a.mouse.up();
  await expect(b.getByText('Channel clear')).toBeVisible({ timeout: 20_000 });

  // With no internet the server cannot notify anyone. While B's app is open but not on screen, a
  // message arriving over the direct link is announced by the app itself; back on screen, it is not.
  const notes = () => b.evaluate(() => (window as unknown as { shown: string[] }).shown.map((n) => n.slice(n.indexOf('|') + 1)));
  const hide = (hidden: boolean) =>
    b.evaluate((h) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await a.getByRole('link', { name: 'Back' }).click();
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('link', { name: /Group chat Messages/ }).click();
  await a.getByLabel('Message', { exact: true }).fill('Seen while looking');
  await a.getByRole('button', { name: 'Send message' }).click();
  await b.waitForTimeout(1500);
  expect(await notes()).toEqual([]);
  await hide(true);
  await a.getByLabel('Message', { exact: true }).fill('Lunch at the next lodge');
  await a.getByRole('button', { name: 'Send message' }).click();
  await expect.poll(notes, { timeout: 15_000 }).toEqual(['Asha: Lunch at the next lodge']);
  // More messages straight after do not add more notifications.
  await a.getByLabel('Message', { exact: true }).fill('And bring water');
  await a.getByRole('button', { name: 'Send message' }).click();
  await b.waitForTimeout(1500);
  expect(await notes()).toHaveLength(1);
  await hide(false);
  await phoneA.close();
  await phoneB.close();
});

test('nearby: phones that have met online link later, with no internet, by a short typed code', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['microphone'] });
  const phoneB = await browser.newContext({ permissions: ['microphone'] });
  const noServer = async (phone: BrowserContext) => {
    await phone.route('**/api/**', (route) => route.abort());
    await phone.routeWebSocket(/\/api\//, (ws) => ws.close());
  };
  // Both are online for a moment: that is when each learns which certificate the other uses.
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  await a.evaluate(() => navigator.serviceWorker.ready);
  await b.evaluate(() => navigator.serviceWorker.ready);
  await a.goto('/nearby');
  await a.getByRole('button', { name: 'Show a short code' }).click();
  await expect(a.getByRole('button', { name: /^Bala: Android phone, Chrome$/ })).toBeVisible({ timeout: 20_000 });
  await b.goto('/nearby');
  await b.getByRole('button', { name: 'Show a short code' }).click();
  await expect(b.getByRole('button', { name: /^Asha: / })).toBeVisible({ timeout: 20_000 });
  await expect(b.getByText('Asha, opened today')).toBeVisible();

  // Then the internet goes, and the app is opened afresh on both: nothing links them now.
  await noServer(phoneA);
  await noServer(phoneB);
  await a.reload();
  await b.reload();
  await expect(a.getByText('No phone linked yet')).toBeVisible();
  await expect(b.getByText('No phone linked yet')).toBeVisible();

  // A shows a short code made for Bala's phone; B types it. One code, one way.
  await a.getByRole('button', { name: 'Show a short code' }).click();
  await a.screenshot({ path: 'test-results/nearby-short-pick.png' });
  await a.getByRole('button', { name: /^Bala: / }).click();
  await expect(a.getByRole('heading', { name: "Type this on Bala's Android phone, Chrome" })).toBeVisible();
  const code = (await a.getByLabel('Short code').innerText()).trim();
  expect(code).toMatch(/^[0-9A-Z]{4}(-[0-9A-Z]{2,4}){1,2}$/);
  await a.screenshot({ path: 'test-results/nearby-short-code.png' });
  await b.getByRole('button', { name: 'Type a short code' }).click();
  await b.getByLabel('Short code').fill(code.toLowerCase().replace(/-/g, ' '));
  await b.getByRole('button', { name: 'Link', exact: true }).click();
  await expect(a.getByText('Linked', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(b.getByText('Linked', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(a.getByRole('region', { name: 'Linked phones' })).toContainText('Bala');

  // A code typed wrongly is refused with a reason, not left hanging.
  await b.getByRole('button', { name: 'Type a short code' }).click();
  await b.getByLabel('Short code').fill('ZZZZ-ZZZ');
  await expect(b.getByRole('button', { name: 'Link', exact: true })).toBeDisabled();
  await phoneA.close();
  await phoneB.close();
});

test('nearby: phones of one trip link by themselves while online, and the link survives losing the internet', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['microphone'] });
  const phoneB = await browser.newContext({ permissions: ['microphone'] });
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  await a.evaluate(() => navigator.serviceWorker.ready);
  await b.evaluate(() => navigator.serviceWorker.ready);
  // Nobody scans anything: being in the same trip and online is enough.
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('link', { name: /Nearby/ }).click();
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('link', { name: /Nearby/ }).click();
  await expect(a.getByRole('region', { name: 'Linked phones' })).toContainText('Bala', { timeout: 30_000 });
  await expect(b.getByRole('region', { name: 'Linked phones' })).toContainText('Asha', { timeout: 30_000 });

  // Pairing by code while already linked must report success, not "The phones didn’t link":
  // it adds nobody new to the list, so success is judged on the new link itself.
  await a.getByRole('button', { name: 'Show my code' }).click();
  await a.getByText('Camera not reading it?').click();
  const again = await a.getByLabel('My code, as text').inputValue();
  await b.getByRole('button', { name: "Scan another phone's code" }).click();
  await b.getByText('Type the code instead').click();
  await b.getByLabel('First code').fill(again);
  await b.getByRole('button', { name: 'Use this code' }).click();
  await b.getByText('Camera not reading it?').click();
  const answer = await b.getByLabel('Reply code, as text').inputValue();
  await a.getByRole('button', { name: 'They scanned it. Scan their reply' }).click();
  await a.getByText('Type the code instead').click();
  await a.getByLabel('Reply code').fill(answer);
  await a.getByRole('button', { name: 'Use this code' }).click();
  await expect(a.getByText('Linked with Bala')).toBeVisible({ timeout: 20_000 });
  await expect(a.getByText(/The phones didn.t link/)).toHaveCount(0);
  // Both are back on the Nearby screen, not left on a pairing step.
  await expect(a.getByRole('button', { name: 'Show my code' })).toBeVisible();
  await expect(b.getByRole('button', { name: 'Show my code' })).toBeVisible({ timeout: 20_000 });

  // The internet goes; the direct link carries on.
  await phoneA.setOffline(true);
  await phoneB.setOffline(true);
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('link', { name: /Group chat Messages/ }).click();
  await a.getByLabel('Message', { exact: true }).fill('Signal is gone, still linked');
  await a.getByRole('button', { name: 'Send message' }).click();
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('link', { name: /Group chat Messages/ }).click();
  await expect(b.getByText('Signal is gone, still linked')).toBeVisible({ timeout: 15_000 });
  await expect(b.getByRole('listitem').filter({ hasText: 'Asha' }).getByText('connected')).toBeVisible();
  await phoneA.close();
  await phoneB.close();
});

test('nearby: Unlink drops the link on both phones at once, and they stay unlinked until linked by hand', async ({ browser }) => {
  test.setTimeout(150_000);
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['microphone'] });
  const phoneB = await browser.newContext({ permissions: ['microphone'] });
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  await a.evaluate(() => navigator.serviceWorker.ready);
  await b.evaluate(() => navigator.serviceWorker.ready);
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('link', { name: /Nearby/ }).click();
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('link', { name: /Nearby/ }).click();
  await expect(a.getByRole('region', { name: 'Linked phones' })).toContainText('Bala', { timeout: 30_000 });
  await expect(b.getByRole('region', { name: 'Linked phones' })).toContainText('Asha', { timeout: 30_000 });

  // Unlink on A: B hears of it straight away, not when its link times out.
  const paused = 'Linking by itself is paused until you link by hand or reopen the app.';
  await a.getByRole('button', { name: 'Unlink' }).click();
  await expect(a.getByText('No phone linked yet')).toBeVisible();
  await expect(b.getByText('No phone linked yet')).toBeVisible({ timeout: 5_000 });
  await expect(a.getByText(paused)).toBeVisible();
  await expect(b.getByText(paused)).toBeVisible();
  // B opens the app afresh (its pause ends, and it may offer a link again at once). A pressed
  // Unlink, so A neither offers nor accepts: they stay unlinked although both reach the server.
  await b.reload();
  await expect(b.getByText('No phone linked yet')).toBeVisible();
  await expect(b.getByText(paused)).toHaveCount(0);
  await b.waitForTimeout(20_000); // longer than linking by itself takes while both are online
  await expect(a.getByText('No phone linked yet')).toBeVisible();
  await expect(b.getByText('No phone linked yet')).toBeVisible();

  // Linking by hand still works, and ends the pause.
  await a.getByRole('button', { name: 'Show my code' }).click();
  await a.getByText('Camera not reading it?').click();
  const first = await a.getByLabel('My code, as text').inputValue();
  await b.getByRole('button', { name: "Scan another phone's code" }).click();
  await b.getByText('Type the code instead').click();
  await b.getByLabel('First code').fill(first);
  await b.getByRole('button', { name: 'Use this code' }).click();
  await b.getByText('Camera not reading it?').click();
  const answer = await b.getByLabel('Reply code, as text').inputValue();
  await a.getByRole('button', { name: 'They scanned it. Scan their reply' }).click();
  await a.getByText('Type the code instead').click();
  await a.getByLabel('Reply code').fill(answer);
  await a.getByRole('button', { name: 'Use this code' }).click();
  await expect(a.getByText('Linked with Bala')).toBeVisible({ timeout: 20_000 });
  await expect(a.getByRole('region', { name: 'Linked phones' })).toContainText('Bala');
  await expect(b.getByRole('region', { name: 'Linked phones' })).toContainText('Asha', { timeout: 20_000 });
  await phoneA.close();
  await phoneB.close();
});

test('more maps: a city downloads next to the trek map, and the 3D terrain add-on unlocks after the trek map', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext();
  const a = await join_(phone, invite, 'Asha');
  a.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text().slice(0, 300)));
  a.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 300)));
  await a.goto('/map');
  await a.getByRole('button', { name: /Download the map/ }).click();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  await a.waitForTimeout(2500);
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Tilted 3D view' }).click();
  await a.waitForTimeout(2500);
  await a.screenshot({ path: 'test-results/maps-tilt-plain.png' });
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Flat view' }).click();

  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'More maps and 3D terrain' }).click();
  const sheet = a.getByRole('dialog');
  // One list, grouped by country: Nepal (the trek, the whole country, the 3D add-on), then India's cities.
  await expect(sheet.getByRole('list', { name: 'Maps of Nepal' }).getByRole('listitem')).toHaveCount(3);
  await expect(sheet.getByRole('button', { name: 'Download All of Nepal' })).toBeVisible();
  for (const city of ['Bengaluru', 'Delhi', 'Mumbai']) await expect(sheet.getByRole('button', { name: `Download ${city}` })).toBeVisible();
  await sheet.getByRole('button', { name: 'Download Mumbai' }).click();
  await expect(sheet.getByRole('button', { name: 'Remove Mumbai from this phone' })).toBeVisible({ timeout: 120_000 });
  await sheet.getByRole('button', { name: 'Download 3D terrain: Annapurna trek' }).click();
  await expect(sheet.getByRole('button', { name: 'Remove 3D terrain: Annapurna trek from this phone' })).toBeVisible({ timeout: 120_000 });
  await a.screenshot({ path: 'test-results/maps-list.png' });

  // "Show" moves the map to the city, drawn from the file that was just downloaded.
  await sheet.getByRole('button', { name: 'Show' }).click();
  await a.locator('canvas').waitFor();
  await a.waitForTimeout(4000);
  await a.screenshot({ path: 'test-results/maps-mumbai.png' });

  // Back on the trek, the tilted view now uses real heights.
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Find a place' }).click();
  await a.getByLabel('Place name').fill('Machhapuchhre Base');
  await a.getByRole('dialog').getByRole('button').filter({ hasText: /Machhapuchhre/ }).first().click();
  // With the add-on on the phone, one round button under the location button switches between flat and 3D.
  await a.getByRole('button', { name: 'Switch to the 3D terrain view' }).click();
  await a.waitForTimeout(5000);
  await a.screenshot({ path: 'test-results/maps-terrain.png' });
  // The same button now offers the way back.
  await a.screenshot({ path: 'test-results/maps-controls.png' });
  await a.getByRole('button', { name: 'Switch to the flat 2D map' }).click();
  await expect(a.getByRole('button', { name: 'Switch to the 3D terrain view' })).toBeVisible();
  await phone.close();
});

test('the setup guide offers the same list of maps as everywhere else', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext();
  const page = await phone.newPage();
  await page.goto(invite);
  await page.getByLabel('Your name').fill('Asha');
  await page.getByRole('button', { name: 'Continue' }).click();
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Next' }).click();
  await expect(page.getByRole('heading', { name: 'The offline map' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download Bengaluru' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download Delhi' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download Mumbai' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download the map of the Annapurna trek' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Download All of Nepal' })).toBeVisible();
  // The 3D add-on is listed too, and says what it waits for.
  await expect(page.getByRole('button', { name: 'Download 3D terrain: Annapurna trek' })).toBeDisabled();
  await expect(page.getByText('Download the map it belongs to first.')).toBeVisible();
  await phone.close();
});

test('a walk is recorded from Start to Stop and reaches the others', async ({ browser }) => {
  const invite = freshTrip();
  // A starts at Chhomrong and walks north-east a little.
  const phoneA = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 28.4162, longitude: 83.8196, accuracy: 8 } });
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  await a.goto('/map');
  await a.getByRole('button', { name: /Download the map/ }).click();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  await a.waitForTimeout(2000);

  await a.getByRole('button', { name: 'Start recording my walk' }).click();
  const panel = a.getByRole('status', { name: 'Recording your walk' });
  await expect(panel).toBeVisible();
  for (let step = 1; step <= 6; step++) {
    await phoneA.setGeolocation({ latitude: 28.4162 + step * 0.0004, longitude: 83.8196 + step * 0.0004, accuracy: 8 });
    await a.waitForTimeout(700);
  }
  // Six steps of about 59 m each, on top of the 10 km from Ghandruk that the plan says came before: Chhomrong is
  // the end of today's walk, so the way there is filled in along the trail.
  await expect(panel).toContainText(/10 km/, { timeout: 10_000 });
  await a.waitForTimeout(1500);
  await a.screenshot({ path: 'test-results/walk-recording.png' });
  // The panel can be made small, and the recording stays in view on every other screen.
  await panel.getByRole('button', { name: 'Make this smaller' }).click();
  const small = a.getByRole('button', { name: /Recording your walk: 10 km/ });
  await expect(small).toBeVisible();
  await a.screenshot({ path: 'test-results/walk-small.png' });
  await a.getByRole('link', { name: 'Plan' }).click();
  await expect(a.getByRole('link', { name: /Recording your walk: 10 km.*Open the map/ })).toBeVisible();
  await a.screenshot({ path: 'test-results/walk-pill.png' });
  await a.getByRole('link', { name: /Recording your walk/ }).click();
  await a.locator('canvas').waitFor();
  await a.getByRole('button', { name: /Recording your walk: .*Show details/ }).click();
  await panel.getByRole('button', { name: 'Stop recording' }).click();
  await expect(a.getByText(/Walk saved: 10 km/)).toBeVisible();
  await expect(a.getByRole('button', { name: 'Start recording my walk' })).toBeVisible();

  // It is in the list on A, and on B once synced.
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Recorded walks' }).click();
  await expect(a.getByRole('dialog')).toContainText(/You, .*10 km/);
  await b.goto('/map');
  await b.getByRole('button', { name: /Download the map/ }).click();
  await b.locator('canvas').waitFor({ timeout: 120_000 });
  await b.getByRole('button', { name: 'Map tools' }).click();
  await b.getByRole('button', { name: 'Recorded walks' }).click();
  await expect(b.getByRole('dialog')).toContainText(/Asha, .*10 km/, { timeout: 20_000 });
  await phoneA.close();
  await phoneB.close();
});

const GPX = `<?xml version="1.0"?><gpx version="1.1" creator="test"><metadata><name>Lake loop</name></metadata>
<wpt lat="28.2096" lon="83.9560"><name>Boat jetty</name></wpt><wpt lat="28.2180" lon="83.9480"><name>Viewpoint</name></wpt>
<trk><name>Lake loop</name><trkseg>${Array.from({ length: 40 }, (_, i) => `<trkpt lat="${(28.2096 + i * 0.0003).toFixed(5)}" lon="${(83.956 - i * 0.0002).toFixed(5)}"/>`).join('')}</trkseg></trk></gpx>`;

test('routes: nothing is chosen at first; anyone picks one for the group; files and map links are previewed before they are added', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  for (const page of [a, b]) {
    await page.goto('/map');
    await page.getByRole('button', { name: /Download the map/ }).click();
    await page.locator('canvas').waitFor({ timeout: 120_000 });
  }
  const openRoutes = async (page: Page) => {
    await page.getByRole('button', { name: 'Map tools' }).click();
    await page.getByRole('button', { name: 'Routes', exact: true }).click();
    return page.getByRole('dialog');
  };

  // No route is the group's route to begin with; the usual ways up and down are on offer.
  let sheet = await openRoutes(a);
  await expect(sheet.getByText("The group's route")).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: 'Use Ghandruk to Base Camp for the group' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Use Base Camp down to Siwai for the group' })).toBeVisible();
  // Jhinu Danda, where the jeeps now stop, has its own way up and the same trail back.
  await expect(sheet.getByRole('listitem').filter({ hasText: 'Jhinu Danda to Base Camp' })).toContainText('24 km');
  await expect(sheet.getByRole('button', { name: 'Use Base Camp down to Jhinu Danda for the group' })).toBeVisible();
  await sheet.getByRole('button', { name: /^Jhinu Danda to Base Camp/ }).click();
  await expect(a.getByRole('region', { name: 'Route on show' })).toContainText('Jhinu Danda to Base Camp');
  await a.waitForTimeout(1500);
  await a.screenshot({ path: 'test-results/route-jhinu.png' });
  sheet = await openRoutes(a);

  // Looking at one first, then choosing it from the map.
  await sheet.getByRole('button', { name: /^Siwai to Base Camp/ }).click();
  const onShow = a.getByRole('region', { name: 'Route on show' });
  await expect(onShow).toContainText('Siwai to Base Camp');
  await a.waitForTimeout(1500);
  await a.screenshot({ path: 'test-results/route-peek.png' });
  await onShow.getByRole('button', { name: 'Use this route for the group' }).click();
  // B sees the choice.
  const sheetB = await openRoutes(b);
  await expect(sheetB.getByRole('listitem').filter({ hasText: 'Siwai to Base Camp' })).toContainText("The group's route", { timeout: 20_000 });
  await b.keyboard.press('Escape');

  // A file: previewed, dropped, then previewed again and kept.
  sheet = await openRoutes(a);
  await sheet.getByLabel('Route file').setInputFiles({ name: 'lake-loop.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(GPX) });
  const preview = a.getByRole('region', { name: 'Route preview' });
  await expect(preview).toContainText('Preview, not added yet');
  await expect(preview.getByLabel('Route name')).toHaveValue('Lake loop');
  await expect(preview).toContainText(/1\.[0-9] km, 2 stops/);
  await a.waitForTimeout(1500);
  await a.screenshot({ path: 'test-results/route-preview.png' });
  await preview.getByRole('button', { name: 'Cancel' }).click();
  sheet = await openRoutes(a);
  await expect(sheet.getByText('Lake loop')).toHaveCount(0);
  await sheet.getByLabel('Route file').setInputFiles({ name: 'lake-loop.gpx', mimeType: 'application/gpx+xml', buffer: Buffer.from(GPX) });
  await preview.getByRole('button', { name: 'Import' }).click();
  sheet = a.getByRole('dialog');
  await expect(sheet.getByRole('listitem').filter({ hasText: 'Lake loop' })).toContainText('From a file');
  await a.screenshot({ path: 'test-results/routes-list.png' });

  // A Google Maps directions link: the stops are read, and the mapped trail is followed between them.
  await sheet.getByLabel('Google Maps link').fill('https://www.google.com/maps/dir/Ghandruk/Chhomrong/@28.39,83.81,13z');
  await sheet.getByRole('button', { name: 'Read the link' }).click();
  await expect(preview.getByLabel('Route name')).toHaveValue('Ghandruk to Chhomrong');
  await expect(preview).toContainText(/10 km, 2 stops/); // the usual way, by Komrong Danda and Kimrong Khola, not the shorter line down through Jhinu Danda
  await preview.getByRole('button', { name: 'Import' }).click();
  sheet = a.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Use Ghandruk to Chhomrong for the group' }).click();
  await expect(sheet.getByRole('listitem').filter({ hasText: 'Ghandruk to Chhomrong' })).toContainText("The group's route");
  // A link that is not directions is refused with a reason, and nothing is added.
  await sheet.getByLabel('Google Maps link').fill('https://example.com/somewhere');
  await sheet.getByRole('button', { name: 'Read the link' }).click();
  await expect(sheet.getByText('That is not a Google Maps link.')).toBeVisible();
  await a.keyboard.press('Escape');

  // Layers: each kind of line can be switched off, and the choice is remembered.
  await a.getByRole('button', { name: /^Layers/ }).click();
  const layers = a.getByRole('dialog');
  const trails = layers.getByRole('switch', { name: /Every mapped trail/ });
  await expect(trails).toHaveAttribute('aria-checked', 'true');
  await trails.click();
  await expect(trails).toHaveAttribute('aria-checked', 'false');
  await a.screenshot({ path: 'test-results/layers.png' });
  await a.reload();
  await a.locator('canvas').waitFor();
  await a.getByRole('button', { name: /^Layers/ }).click();
  await expect(a.getByRole('dialog').getByRole('switch', { name: /Every mapped trail/ })).toHaveAttribute('aria-checked', 'false');
  await phoneA.close();
  await phoneB.close();
});
