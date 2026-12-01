import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SERVER = process.env.TREK_URL ?? 'http://127.0.0.1:8787';
const ROOT = join(import.meta.dirname, '..', '..', '..');
async function shot(page: Page, name: string) {
  // Let screen changes and sliding marks finish, and drop the keyboard focus ring, so the picture is of a settled screen.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.locator('.toast').waitFor({ state: 'detached', timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(700);
  await page.screenshot({ path: `test-results/${name}.png` });
}

/** A fresh trip seeded with the real itinerary. Returns its invite link on the test server. */
function freshTrip(): string {
  const state = join(mkdtempSync(join(tmpdir(), 'trek-e2e-')), 'seed.json');
  const out = execFileSync('node', ['scripts/seed-abc.ts', SERVER, process.env.CREATOR_KEY ?? 'dev-creator-key', state], { cwd: ROOT, encoding: 'utf8' });
  const link = /Invite link: (\S+)/.exec(out)?.[1];
  if (!link) throw new Error(`Seeding failed: ${out}`);
  return link.replace(/^https?:\/\/[^/]+/, SERVER);
}

/** Join the trip as a new member, with the app's clock set to `now` (Nepal time). */
async function join_(context: BrowserContext, invite: string, name: string, now = '2026-12-08T09:00'): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${invite.split('#')[0]}?now=${now}#${invite.split('#')[1]}`);
  const notListed = page.getByRole('button', { name: "I'm new here" });
  await Promise.race([notListed.waitFor(), page.getByLabel('Your name').waitFor()]);
  if (await notListed.isVisible()) await notListed.click();
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  return page;
}

const chip = (page: Page, date: string) => page.locator(`nav[aria-label="Jump to a day"] [data-date="${date}"]`);

test('plan, before the trip: today is shown even though it is not one of the trip days', async ({ browser }) => {
  const phone = await browser.newContext();
  const page = await join_(phone, freshTrip(), 'Neeraj', '2026-11-25T10:00');
  await page.getByRole('link', { name: 'Plan' }).click();

  await expect(page.getByText('Today, Wed 25 Nov')).toBeVisible();
  await expect(page.getByText('Starts in 9 days')).toBeVisible();
  // No trip day is today; the first day is the one being shown.
  await expect(page.locator('[data-today]')).toHaveCount(0);
  await expect(chip(page, '2026-12-04')).toHaveAttribute('data-selected', 'true');
  await expect(page.locator('[data-selected]')).toHaveCount(1);
  await shot(page, 'plan-before-trip');

  await page.evaluate(() => localStorage.setItem('trek.theme', 'night'));
  await page.reload();
  await page.getByRole('link', { name: 'Plan' }).click();
  await expect(page.getByText('Today, Wed 25 Nov')).toBeVisible();
  await shot(page, 'plan-before-trip-night');
  await phone.close();
});

test('plan, mid-trip: today and the day being looked at are marked differently, and a stop opens on tap', async ({ browser }) => {
  const phone = await browser.newContext();
  const page = await join_(phone, freshTrip(), 'Neeraj');
  await page.getByRole('link', { name: 'Plan' }).click();

  // It opens at today: that chip is both "today" and "showing".
  await expect(page.getByText('Today, Tue 8 Dec')).toBeVisible();
  await expect(page.getByText('Day 5 of 17')).toBeVisible();
  const today = chip(page, '2026-12-08');
  await expect(today).toHaveAttribute('data-today', 'true');
  await expect(today).toHaveAttribute('aria-current', 'date');
  await expect(today).toContainText('Today');
  await expect(today).toHaveAttribute('data-selected', 'true');
  await shot(page, 'plan-mid-trip');

  // Look at another day: "showing" moves, "today" stays where it is.
  await chip(page, '2026-12-12').click();
  await expect(chip(page, '2026-12-12')).toHaveAttribute('data-selected', 'true');
  await expect(page.locator('#day-2026-12-12')).toBeInViewport();
  await expect(today).toHaveAttribute('data-today', 'true');
  await expect(today).not.toHaveAttribute('data-selected', 'true');
  await expect(chip(page, '2026-12-12')).not.toHaveAttribute('data-today', 'true');
  await expect(page.locator('[data-selected]')).toHaveCount(1);
  await expect(page.locator('[data-today]')).toHaveCount(1);
  await shot(page, 'plan-other-day-selected');

  // Scrolling the page by hand moves the mark too.
  await page.locator('#day-2026-12-15').scrollIntoViewIfNeeded();
  await page.evaluate(() => document.getElementById('day-2026-12-15')!.scrollIntoView({ block: 'start' }));
  await expect(chip(page, '2026-12-15')).toHaveAttribute('data-selected', 'true');

  // The today line is the way back.
  await page.getByRole('button', { name: /Go to today/ }).click();
  await expect(today).toHaveAttribute('data-selected', 'true');
  await expect(page.locator('#day-2026-12-08')).toBeInViewport();

  // A stop is one quiet row until it is tapped; then its details and actions appear.
  const day = page.locator('#day-2026-12-08');
  await expect(day.getByRole('button', { name: 'Mark done' })).toHaveCount(0);
  await day.getByRole('button', { name: /Chhomrong.*Bamboo/ }).first().click();
  await expect(day.getByRole('button', { name: 'Mark done' })).toBeVisible();
  await expect(day.getByRole('button', { name: /^Edit / })).toBeVisible();
  await expect(day.getByRole('button', { name: 'Add cost' })).toBeVisible();
  await shot(page, 'plan-stop-open');
  await day.getByRole('button', { name: /Chhomrong.*Bamboo/ }).first().click();
  await expect(day.getByRole('button', { name: 'Mark done' })).toHaveCount(0);

  await page.evaluate(() => localStorage.setItem('trek.theme', 'night'));
  await page.reload();
  await page.getByRole('link', { name: 'Plan' }).click();
  await chip(page, '2026-12-10').click();
  await expect(chip(page, '2026-12-10')).toHaveAttribute('data-selected', 'true');
  await shot(page, 'plan-mid-trip-night');
  await phone.close();
});

test('plan history: editing a stop on a past day is recorded with who, what, and old and new values', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Neeraj');
  const b = await join_(phoneB, invite, 'Kabir');
  await a.getByRole('link', { name: 'Plan' }).click();

  // Nothing yet: the seeded plan itself is not listed as somebody's change.
  await a.getByRole('button', { name: 'Plan history' }).click();
  const sheet = a.getByRole('dialog');
  await expect(sheet.getByText('Nobody has changed the plan yet.')).toBeVisible();
  await a.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // Yesterday (7 Dec) is in the past and still editable.
  const past = a.locator('#day-2026-12-07');
  await past.getByRole('button', { name: /Ghandruk.*Chhomrong/ }).click();
  await past.getByRole('button', { name: /^Edit / }).click();
  await sheet.getByLabel('Starts').fill('06:00');
  await sheet.getByRole('button', { name: 'Save changes' }).click();
  await expect(sheet).toBeHidden();

  // Several fields at once on another past day, a to-do ticked, and Plan B chosen.
  const day6 = a.locator('#day-2026-12-06');
  await day6.getByRole('button', { name: /Pokhara.*Ghandruk/ }).click();
  await day6.getByRole('button', { name: /^Edit / }).click();
  await sheet.getByLabel('Ends').fill('17:30');
  await sheet.getByRole('radio', { name: 'Booked', exact: true }).click();
  await sheet.getByLabel('Notes').fill('Shared jeep from Hari Chowk');
  await sheet.getByRole('button', { name: 'Save changes' }).click();
  await expect(sheet).toBeHidden();
  const day4 = a.locator('#day-2026-12-04');
  await day4.getByRole('button', { name: 'Night in Thamel' }).click();
  await day4.getByLabel('Book a room in Thamel').check();
  await a.locator('#day-2026-12-10').getByRole('radio', { name: /Plan B/ }).click();

  await a.getByRole('button', { name: 'Plan history' }).click();
  const log = sheet.getByRole('list', { name: 'Changes, newest first' });
  await expect(log.getByText('You changed the start time of “Ghandruk → Chhomrong” from 5:30 AM to 6:00 AM')).toBeVisible();
  await expect(log.getByText('You changed “Pokhara → Ghandruk”')).toBeVisible();
  const several = log.getByRole('listitem').filter({ hasText: 'You changed “Pokhara → Ghandruk”' });
  await expect(several).toContainText('End time: was 4:00 PM, now 5:30 PM');
  await expect(several).toContainText('Status: was Not booked, now Booked');
  await expect(several).toContainText('Notes: Shared jeep from Hari Chowk');
  await expect(log.getByText('You marked “Book a room in Thamel” done')).toBeVisible();
  await expect(log.getByText('You chose Plan B, “Himalaya → Machhapuchhre Base Camp”')).toBeVisible();
  // Newest first, each with a date and time.
  await expect(log.getByRole('listitem').first()).toContainText('chose Plan B');
  await expect(log.getByRole('listitem').first()).toContainText(/\d{1,2} \w{3} at \d{1,2}:\d{2} [AP]M/);
  await shot(a, 'plan-history');
  await a.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // One stop's own history holds only its changes.
  await past.getByRole('button', { name: /Ghandruk.*Chhomrong/ }).click();
  await past.getByRole('button', { name: 'History', exact: true }).click();
  await expect(sheet.getByRole('heading', { name: 'History of this stop' })).toBeVisible();
  await expect(log.getByRole('listitem')).toHaveCount(1);
  await expect(log).toContainText('from 5:30 AM to 6:00 AM');
  await a.keyboard.press('Escape');

  // The other phone sees the same history, with the name of who did it.
  await b.getByRole('link', { name: 'Plan' }).click();
  await b.getByRole('button', { name: 'Plan history' }).click();
  await expect(b.getByRole('dialog').getByText('Neeraj changed the start time of “Ghandruk → Chhomrong” from 5:30 AM to 6:00 AM')).toBeVisible({ timeout: 20_000 });
  await phoneA.close();
  await phoneB.close();
});

test('money: tabs are real tabs, and Activity lists every add, edit and delete', async ({ browser }) => {
  const phone = await browser.newContext();
  const page = await join_(phone, freshTrip(), 'Neeraj');
  await page.getByRole('link', { name: 'Money' }).click();
  const sheet = page.getByRole('dialog');

  // Add, edit, then delete an expense.
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  await sheet.getByLabel(/Amount in/).fill('1200');
  await sheet.getByLabel('Description').fill('Lunch');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: /Lunch/ }).click();
  await sheet.getByRole('button', { name: /Edit/ }).click();
  await sheet.getByLabel(/Amount in/).fill('1500');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: 'Add expense' }).first().click();
  await sheet.getByLabel(/Amount in/).fill('300');
  await sheet.getByLabel('Description').fill('Tea');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: /Tea/ }).click();
  await sheet.getByRole('button', { name: /Edit/ }).click();
  await sheet.getByRole('button', { name: 'Delete this expense' }).click();
  await sheet.getByRole('button', { name: 'Yes, delete this expense' }).click();
  await expect(sheet).toBeHidden();

  // Kitty money, the rate and the budget are money changes too.
  await page.getByRole('button', { name: 'Kitty', exact: true }).click();
  // What a kitty is, in plain words, where it is set up.
  await expect(sheet.getByText(/A kitty is shared cash for the whole group/)).toBeVisible();
  await sheet.getByLabel('Amount').fill('5000');
  await sheet.getByRole('button', { name: 'Add to kitty' }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole('button', { name: 'Rates', exact: true }).click();
  await sheet.getByRole('textbox').first().fill('1.65');
  // A new rate is for new expenses. There is no way to re-rate everything already entered in one go.
  await expect(sheet.getByText(/Past ones too/)).toHaveCount(0);
  await expect(sheet.getByText(/Expenses already entered keep the rate they were entered with/)).toBeVisible();
  await sheet.getByRole('button', { name: /Save/ }).click();
  await expect(sheet).toBeHidden();

  // The three sections are tabs: one selected, one panel, switched by tap or by arrow keys.
  const tabs = page.getByRole('tablist', { name: 'Money sections' });
  await expect(tabs.getByRole('tab')).toHaveCount(3);
  await expect(tabs.getByRole('tab', { name: 'Expenses' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tabpanel', { name: 'Expenses' })).toBeVisible();
  await shot(page, 'money-tabs');
  await tabs.getByRole('tab', { name: 'Budget' }).click();
  await expect(tabs.getByRole('tab', { name: 'Budget' })).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.getByRole('tab', { name: 'Expenses' })).toHaveAttribute('aria-selected', 'false');
  await expect(page.getByRole('tabpanel', { name: 'Budget' })).toBeVisible();
  await expect(page.getByRole('tabpanel')).toHaveCount(1);
  await page.getByRole('button', { name: 'Set a budget' }).click();
  await sheet.getByLabel('Budget line 1: what for').fill('Trekking');
  await sheet.getByLabel('Budget line 1: amount for one person').fill('50000');
  await sheet.getByRole('button', { name: /Save/ }).click();
  await expect(sheet).toBeHidden();

  await tabs.getByRole('tab', { name: 'Budget' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.getByRole('tab', { name: 'Activity' })).toBeFocused();
  await expect(page.getByRole('tabpanel', { name: 'Activity' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(tabs.getByRole('tab', { name: 'Expenses' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowLeft');
  await expect(tabs.getByRole('tab', { name: 'Activity' })).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Home');
  await expect(page.getByRole('tabpanel', { name: 'Expenses' })).toBeVisible();
  await page.keyboard.press('End');

  const log = page.getByRole('tabpanel', { name: 'Activity' }).getByRole('list', { name: 'Changes, newest first' });
  await expect(log.getByText('You added “Lunch” (1,200 NPR)')).toBeVisible();
  await expect(log.getByText('You changed the amount of “Lunch” from 1,200 NPR to 1,500 NPR')).toBeVisible();
  await expect(log.getByText('You added “Tea” (300 NPR)')).toBeVisible();
  await expect(log.getByText('You deleted “Tea” (300 NPR)')).toBeVisible();
  await expect(log.getByText('You recorded kitty money: you put 5,000 NPR in the kitty')).toBeVisible();
  await expect(log.getByText('You changed the rate from 1 INR = 1.6 NPR to 1 INR = 1.65 NPR')).toBeVisible();
  await expect(log.getByText('You added “Trekking” to the budget: 50,000 INR for each person')).toBeVisible();
  await expect(log.getByRole('listitem').first()).toContainText('to the budget');
  await shot(page, 'money-activity');

  // A line about an expense that still exists opens it; a deleted one is plain text.
  await expect(log.getByRole('button', { name: /deleted “Tea”/ })).toHaveCount(0);
  await log.getByRole('button', { name: /added “Lunch”/ }).click();
  await expect(sheet.getByText('Lunch').first()).toBeVisible();
  await page.keyboard.press('Escape');

  // The emergency card uses the same tabs.
  await page.goto('/sos');
  const sos = page.getByRole('tablist', { name: 'Emergency sections' });
  await sos.getByRole('tab', { name: 'Call' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Call' })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tabpanel', { name: 'Location' })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot(page, 'sos-tabs');
  await phone.close();
});

test('history is paged: the newest 50 first, then Earlier', async ({ browser }) => {
  const phone = await browser.newContext();
  const page = await join_(phone, freshTrip(), 'Neeraj');
  await page.getByRole('link', { name: 'Plan' }).click();
  const day = page.locator('#day-2026-12-04');
  await day.getByRole('button', { name: 'Night in Thamel' }).click();
  const box = day.getByLabel('Book a room in Thamel');
  for (let i = 0; i < 56; i++) {
    await box.click();
    await expect(box).toBeChecked({ checked: i % 2 === 0 });
  }
  await page.getByRole('button', { name: 'Plan history' }).click();
  const log = page.getByRole('dialog').getByRole('list', { name: 'Changes, newest first' });
  await expect(log.getByRole('listitem')).toHaveCount(50);
  await page.getByRole('dialog').getByRole('button', { name: 'Earlier' }).click();
  await expect(log.getByRole('listitem')).toHaveCount(56);
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Earlier' })).toHaveCount(0);
  await phone.close();
});

test('personal plans: one person adds a plan only they see; it syncs, but the others never see it, in the plan or its history', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  const day = (page: Page) => page.locator('section[data-day="2026-12-05"]');

  // Asha adds a plan on 5 Dec and keeps it to herself. The choice is made here, once.
  await a.getByRole('link', { name: 'Plan' }).click();
  await day(a).getByRole('button', { name: 'Add to this day' }).click();
  const sheet = a.getByRole('dialog');
  await sheet.getByRole('radio', { name: 'Activity' }).click();
  await sheet.getByLabel('What').fill('Buy a birthday gift for Bala');
  await expect(sheet.getByRole('radio', { name: 'The group' })).toBeChecked(); // shared unless she says otherwise
  await sheet.getByRole('radio', { name: 'Only me' }).click();
  await expect(sheet).toContainText('Only you will see this plan');
  await sheet.getByRole('button', { name: 'Add to plan' }).click();

  // She sees it in her plan, marked as hers alone, and can list just her own.
  await expect(day(a).getByText('Buy a birthday gift for Bala')).toBeVisible();
  await expect(day(a).getByText('Only you')).toBeVisible();
  await a.getByRole('button', { name: 'Mine' }).click();
  await expect(a.locator('section[data-day]')).toHaveCount(1);
  await expect(a.getByText('Buy a birthday gift for Bala')).toBeVisible();
  await shot(a, 'plan-personal-mine');
  await a.getByRole('button', { name: 'Mine' }).click();
  await expect(a.locator('section[data-day]')).not.toHaveCount(1);
  await shot(a, 'plan-personal');

  // A shared plan added the same way reaches Bala; the personal one never appears for him.
  await day(a).getByRole('button', { name: 'Add to this day' }).click();
  await a.getByRole('dialog').getByRole('radio', { name: 'Activity' }).click();
  await a.getByRole('dialog').getByLabel('What').fill('Dinner by the lake');
  await a.getByRole('dialog').getByRole('button', { name: 'Add to plan' }).click();
  await b.getByRole('link', { name: 'Plan' }).click();
  await expect(day(b).getByText('Dinner by the lake')).toBeVisible({ timeout: 15_000 });
  await expect(b.getByText('Buy a birthday gift for Bala')).toHaveCount(0);
  await expect(b.getByRole('button', { name: 'Mine' })).toHaveCount(0); // he has no personal plans, so no filter
  await b.getByRole('button', { name: 'Plan history' }).click();
  await expect(b.getByRole('dialog')).toContainText('Dinner by the lake');
  await expect(b.getByRole('dialog')).not.toContainText('birthday gift');
  await b.keyboard.press('Escape');
  // Not on his Today screen for that day either.
  await b.goto('/?now=2026-12-05T09:00');
  await expect(b.getByText('Dinner by the lake')).toBeVisible();
  await expect(b.getByText('birthday gift')).toHaveCount(0);

  // It is saved with the trip: Asha still has it after the app is opened afresh, and it stays personal when edited.
  await a.reload();
  await expect(day(a).getByText('Buy a birthday gift for Bala')).toBeVisible();
  await day(a).getByRole('button', { name: /Buy a birthday gift/ }).click();
  await day(a).getByRole('button', { name: /^Edit/ }).first().click();
  await expect(a.getByRole('dialog')).toContainText('Personal plan. Only you can see it.');
  await expect(a.getByRole('dialog').getByRole('radio', { name: 'Only me' })).toHaveCount(0);
  await phoneA.close();
  await phoneB.close();
});

test('joining: the invite can be scanned as a QR code as well as pasted', async ({ browser }) => {
  const phone = await browser.newContext({ permissions: ['camera'] });
  const page = await phone.newPage();
  await page.goto('/');
  await expect(page.getByLabel('Invite link')).toBeVisible();
  await page.getByRole('button', { name: 'Scan the invite QR code' }).click();
  await expect(page.getByText('Point the camera at the invite QR code.')).toBeVisible();
  await expect(page.locator('video')).toBeVisible();
  await page.getByRole('button', { name: 'Stop scanning' }).click();
  await expect(page.locator('video')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Scan the invite QR code' })).toBeVisible();
  await phone.close();
});

test('sign-in code: a name with a code cannot be taken on a new device without it; the owner can reset a forgotten one', async ({ browser }) => {
  const invite = freshTrip();
  const open = async (): Promise<Page> => {
    const page = await (await browser.newContext()).newPage();
    await page.goto(invite);
    await page.getByRole('button', { name: "I'm new here" }).waitFor();
    return page;
  };
  const a = await join_(await browser.newContext(), invite, 'Asha');
  const b = await join_(await browser.newContext(), invite, 'Bala');
  /** Tap a code on the app's own number pad. */
  const tap = async (page: Page, code: string) => {
    for (const digit of code) await page.getByRole('button', { name: digit, exact: true }).click();
  };

  // Adding a personal plan with no code set warns that anyone with the link could sign in as you.
  await b.getByRole('link', { name: 'Plan' }).click();
  await b.locator('section[data-day="2026-12-05"]').getByRole('button', { name: 'Add to this day' }).click();
  await b.getByRole('dialog').getByRole('radio', { name: 'Only me' }).click();
  await expect(b.getByRole('dialog')).toContainText('Want to protect your account? Lock it with a 4-digit code.');
  await b.keyboard.press('Escape');

  // Asha sets a code.
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('button', { name: /Lock your account with a code/ }).click();
  const sheet = a.getByRole('dialog');
  // The app's own number pad: no phone keyboard, and no text box to type into.
  await expect(sheet.getByRole('textbox')).toHaveCount(0);
  await tap(a, '4821');
  await expect(sheet.getByRole('group', { name: 'Enter it again to confirm' })).toBeVisible();
  await tap(a, '4812');
  await expect(sheet).toContainText('The two codes did not match');
  await tap(a, '48');
  await sheet.getByRole('button', { name: 'Delete the last digit' }).click();
  await tap(a, '821');
  await tap(a, '4821');
  await expect(a.getByRole('button', { name: /Your account is locked with a code/ })).toBeVisible();
  await shot(a, 'more-sign-in-code');

  // On a new device her name now asks for the code. A wrong one is refused; the right one signs in.
  const c = await open();
  await c.getByRole('button', { name: /I'm Asha/ }).click();
  await expect(c.getByRole('heading', { name: 'Sign in as Asha' })).toBeVisible();
  await tap(c, '0000');
  await expect(c.getByText('Wrong code. Try again.')).toBeVisible();
  await expect(c.getByRole('navigation', { name: 'Main' })).toHaveCount(0);
  await shot(c, 'sign-in-code-ask');
  await tap(c, '4821'); // signs in by itself on the fourth digit
  await c.getByRole('button', { name: 'Skip' }).click();
  await c.getByRole('navigation', { name: 'Main' }).waitFor();
  // Bala, who has no code, is still one tap.
  const d = await open();
  await d.getByRole('button', { name: /I'm Bala/ }).click();
  await d.getByRole('button', { name: 'Yes, I am Bala' }).click();
  await d.getByRole('button', { name: 'Skip' }).click();
  await d.getByRole('navigation', { name: 'Main' }).waitFor();

  // Forgotten: only the app's owner can remove it. Owner tools ask for the creator key every time.
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('link', { name: /Owner tools/ }).click();
  await b.getByLabel('Creator key').fill('not-the-key');
  await b.getByRole('button', { name: 'Continue' }).click();
  await expect(b.getByText('That creator key is not right.')).toBeVisible();
  await expect(b.getByRole('list', { name: 'Accounts locked with a code' })).toHaveCount(0);
  await b.getByLabel('Creator key').fill('dev-creator-key');
  await b.getByRole('button', { name: 'Continue' }).click();
  const about = b.getByRole('region', { name: 'The trip these tools act on' });
  await expect(about).toContainText('Annapurna Base Camp');
  await expect(about).toContainText('4 Dec to 20 Dec');
  await expect(about).toContainText('Asha, Bala');
  const locked = b.getByRole('list', { name: 'Accounts locked with a code' });
  await expect(locked.getByRole('listitem')).toHaveCount(1); // Asha only: Bala has no code
  await shot(b, 'owner-tools');
  await b.getByRole('button', { name: 'Remove the code for Asha' }).click();
  await expect(b.getByText('Nobody in this trip has locked their account with a code.')).toBeVisible();
  // Leaving the page forgets the key: it is asked for again next time.
  await b.getByRole('link', { name: 'Back' }).click();
  await b.getByRole('link', { name: /Owner tools/ }).click();
  await expect(b.getByLabel('Creator key')).toBeVisible();
  // Her name is then open again on a new device, so she can sign in and choose a new code.
  await b.waitForTimeout(1500);
  const e = await open();
  await e.getByRole('button', { name: /I'm Asha/ }).click();
  await e.getByRole('button', { name: 'Yes, I am Asha' }).click();
  await e.getByRole('button', { name: 'Skip' }).click();
  await e.getByRole('navigation', { name: 'Main' }).waitFor();
  for (const page of [a, b, c, d, e]) await page.context().close();
});

test('owner tools: the chat can be emptied for everyone, and a trip deleted only by typing its name', async ({ browser }) => {
  const invite = freshTrip();
  const a = await join_(await browser.newContext(), invite, 'Asha');
  const b = await join_(await browser.newContext(), invite, 'Bala');
  await a.goto('/talk');
  await a.getByLabel('Message', { exact: true }).fill('Test message one');
  await a.getByRole('button', { name: 'Send message' }).click();
  await b.goto('/talk');
  await expect(b.getByText('Test message one')).toBeVisible({ timeout: 15_000 });

  await a.goto('/owner');
  await a.getByLabel('Creator key').fill('dev-creator-key');
  await a.getByRole('button', { name: 'Continue' }).click();
  // Clearing asks once more before it does anything.
  await a.getByRole('button', { name: 'Clear the chat of Annapurna Base Camp' }).click();
  await expect(a.getByText('Remove 1 message from Annapurna Base Camp?')).toBeVisible();
  await a.getByRole('button', { name: 'Cancel' }).click();
  await expect(b.getByText('Test message one')).toBeVisible();
  await a.getByRole('button', { name: 'Clear the chat of Annapurna Base Camp' }).click();
  await a.getByRole('button', { name: 'Yes, clear the chat of Annapurna Base Camp' }).click();
  await expect(a.getByText('The chat of Annapurna Base Camp is empty. 1 message was removed.')).toBeVisible({ timeout: 15_000 });
  await expect(b.getByText('Test message one')).toHaveCount(0, { timeout: 15_000 });
  await expect(b.getByText('Nothing said yet.')).toBeVisible();

  // The uploaded files of this trip can be deleted too; it says which trip, and asks first.
  await a.getByRole('button', { name: 'Delete the uploaded files of Annapurna Base Camp' }).click();
  await a.getByRole('button', { name: 'Yes, delete the files of Annapurna Base Camp' }).click();
  await expect(a.getByText('The uploaded files of Annapurna Base Camp have been deleted from the server.')).toBeVisible({ timeout: 15_000 });
  await shot(a, 'owner-tools-full');

  // With no internet: the tools still open (this device confirmed the key a moment ago), the chat is
  // emptied here at once, and the rest happens for everyone when the device is back online.
  await a.goto('/talk');
  await a.getByLabel('Message', { exact: true }).fill('Second test message');
  await a.getByRole('button', { name: 'Send message' }).click();
  await expect(b.getByText('Second test message')).toBeVisible({ timeout: 15_000 });
  await a.context().route('**/api/**', (route) => route.abort());
  await a.context().routeWebSocket(/\/api\//, (ws) => ws.close());
  await a.goto('/owner');
  await a.getByLabel('Creator key').fill('wrong-key');
  await a.getByRole('button', { name: 'Continue' }).click();
  await expect(a.getByText('That creator key is not right.')).toBeVisible();
  await a.getByLabel('Creator key').fill('dev-creator-key');
  await a.getByRole('button', { name: 'Continue' }).click();
  await a.getByRole('button', { name: 'Clear the chat of Annapurna Base Camp' }).click();
  await a.getByRole('button', { name: 'Yes, clear the chat of Annapurna Base Camp' }).click();
  await expect(a.getByText(/is empty on this device\. 1 message was removed\. Saved on this device\. It happens for everyone as soon as this device is back online\./)).toBeVisible({ timeout: 20_000 });
  await expect(b.getByText('Second test message')).toBeVisible(); // nothing has reached the others yet
  await a.context().unroute('**/api/**');
  await a.context().unrouteAll();
  await a.goto('/owner'); // back online: what was waiting is sent
  await expect(b.getByText('Second test message')).toHaveCount(0, { timeout: 30_000 });
  await a.getByLabel('Creator key').fill('dev-creator-key');
  await a.getByRole('button', { name: 'Continue' }).click();

  // Deleting the trip stays locked until its exact name is typed.
  const remove = a.getByRole('button', { name: 'Delete Annapurna Base Camp for everyone' });
  await expect(remove).toBeDisabled();
  await a.getByLabel(/Type the trip's name to confirm/).fill('Annapurna');
  await expect(remove).toBeDisabled();
  await a.getByLabel(/Type the trip's name to confirm/).fill('Annapurna Base Camp');
  await remove.click();
  // The owner's device goes back to the welcome screen; the other phone drops the trip when it next asks the server.
  await expect(a.getByLabel('Invite link')).toBeVisible({ timeout: 15_000 });
  await b.reload();
  await expect(b.getByLabel('Invite link')).toBeVisible({ timeout: 20_000 });
  await a.context().close();
  await b.context().close();
});

test('owner tools: a person can be removed from the trip (and undone), their phone leaves it; not while money is owed', async ({ browser }) => {
  const invite = freshTrip();
  const a = await join_(await browser.newContext(), invite, 'Asha');
  const phoneB = await browser.newContext();
  const b = await join_(phoneB, invite, 'Bala');
  const c = await join_(await browser.newContext(), invite, 'Chitra');
  const inGroup = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}\\. `) });
  await c.getByRole('link', { name: 'More' }).click();
  await expect(inGroup(c, 'Bala')).toBeVisible({ timeout: 15_000 });

  await a.goto('/owner');
  await a.getByLabel('Creator key').fill('dev-creator-key');
  await a.getByRole('button', { name: 'Continue' }).click();
  // Bala owes nothing, so the owner is asked once, and can undo it straight after.
  await a.getByRole('button', { name: 'Remove Bala from the trip' }).click();
  await expect(a.getByText('Remove Bala from Annapurna Base Camp?')).toBeVisible();
  await a.getByRole('button', { name: 'Yes, remove Bala' }).click();
  await expect(a.getByText('Bala was removed from Annapurna Base Camp')).toBeVisible();
  await a.getByRole('button', { name: 'Undo' }).click();
  await expect(a.getByRole('button', { name: 'Remove Bala from the trip' })).toBeVisible();
  await expect(inGroup(c, 'Bala')).toBeVisible();

  // Removed for real: gone from everyone's list, and Bala's phone says so and leaves the trip.
  await a.getByRole('button', { name: 'Remove Bala from the trip' }).click();
  await a.getByRole('button', { name: 'Yes, remove Bala' }).click();
  await expect(a.getByRole('button', { name: 'Remove Bala from the trip' })).toHaveCount(0);
  await expect(inGroup(c, 'Bala')).toHaveCount(0, { timeout: 15_000 });
  await expect(b.getByRole('heading', { name: 'You were removed from Annapurna Base Camp' })).toBeVisible({ timeout: 15_000 });
  await shot(b, 'removed-from-trip');
  await b.getByRole('button', { name: 'OK' }).click();
  await expect(b.getByRole('button', { name: 'Start a new trip instead' })).toBeVisible();
  // Joining again under the same name brings the same person back, not a second Bala.
  await join_(phoneB, invite, 'Bala');
  await expect(inGroup(c, 'Bala')).toHaveCount(1, { timeout: 15_000 });

  // Money still owed holds it back: Asha pays for a lunch shared by everyone, so Chitra owes her.
  await a.getByRole('link', { name: 'Money' }).click();
  const sheet = a.getByRole('dialog');
  await a.getByRole('button', { name: 'Add expense' }).first().click();
  await sheet.getByLabel(/Amount in/).fill('1200');
  await sheet.getByLabel('Description').fill('Lunch');
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet).toBeHidden();
  await a.goto('/owner');
  await a.getByLabel('Creator key').fill('dev-creator-key');
  await a.getByRole('button', { name: 'Continue' }).click();
  await a.getByRole('button', { name: 'Remove Chitra from the trip' }).click();
  await expect(a.getByText(/^Chitra still owes [\d,]+ [A-Z]{3}\. Settle up first, then remove them\.$/)).toBeVisible();
  await expect(a.getByRole('button', { name: 'Yes, remove Chitra' })).toHaveCount(0);
  // Nor can the trip be deleted until everyone is settled up.
  await expect(a.getByText(/This trip can't be deleted yet: .* still owes/)).toBeVisible();
  await expect(a.getByRole('button', { name: 'Delete Annapurna Base Camp for everyone' })).toHaveCount(0);
  await shot(a, 'owner-remove-blocked');

  // And Chitra cannot leave while she owes: she is told why, with a way to settle up.
  await c.getByRole('button', { name: /^Leave this trip/ }).click();
  const leave = c.getByRole('dialog');
  await expect(leave.getByText(/^You still owe [\d,]+ [A-Z]{3}\. Settle up first, then you can leave\.$/)).toBeVisible({ timeout: 15_000 });
  await expect(leave.getByRole('button', { name: /^Leave/ })).toHaveCount(0);
  await shot(c, 'leave-blocked-money');
  await leave.getByRole('button', { name: 'Settle up' }).click();
  await expect(c.getByRole('dialog').getByText('Choose which balance is being paid.', { exact: false })).toBeVisible();
  await a.context().close();
  await phoneB.close();
  await c.context().close();
});

test('lists: Group and Mine on every list, my own items never reach anyone else, packing sorted by kind, quick to add, and every delete can be undone', async ({ browser }) => {
  const invite = freshTrip();
  // Before the trip, so Today lists the open to-dos under "Before you go".
  const a = await join_(await browser.newContext(), invite, 'Asha', '2026-11-25T10:00');
  const b = await join_(await browser.newContext(), invite, 'Bala', '2026-11-25T10:00');
  const which = (page: Page, list: string) => page.getByRole('radiogroup', { name: 'Which list' }).getByRole('radio', { name: list }).click();
  const whose = (page: Page) => page.getByRole('radiogroup', { name: 'Whose list' });
  // Asha's own items, one on each list. None of them may ever show on Bala's phone.
  const PRIVATE = ['Kindle', 'Call my bank about the card', 'My travel insurance'];

  await a.goto('/lists');
  await which(a, 'Packing');
  await expect(whose(a).getByRole('radio', { name: 'Group' })).toHaveAttribute('aria-checked', 'true');
  // Only Group and Mine: there is no pill for anyone else's list.
  await expect(whose(a).getByRole('radio')).toHaveCount(2);

  // One tap on an idea adds it; a pasted list of three lines adds three things at once.
  await a.getByRole('group', { name: 'Ideas' }).getByRole('button', { name: 'Down jacket' }).click();
  await expect(a.getByRole('group', { name: 'Ideas' }).getByRole('button', { name: 'Down jacket' })).toHaveCount(0); // no longer an idea: it is on the list
  const paste = (page: Page, label: string, text: string) =>
    page.getByLabel(label).evaluate((el, t) => {
      const data = new DataTransfer();
      data.setData('text/plain', t);
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);
  await paste(a, 'Add to Packing', 'Neck warmer\nMicrospikes\nAntacid');
  await expect(a.getByText('Added 3 items')).toBeVisible();
  // Each sits under its kind, with an icon on the row.
  await expect(a.getByRole('heading', { name: 'Clothes' })).toBeVisible();
  const clothes = a.getByRole('region', { name: 'Clothes' });
  await expect(clothes.getByText('Down jacket')).toBeVisible();
  await expect(clothes.getByText('Neck warmer')).toBeVisible();
  await expect(clothes.getByRole('listitem').filter({ hasText: 'Down jacket' }).locator('svg').first()).toBeVisible();
  await expect(a.getByRole('region', { name: 'Feet' }).getByText('Microspikes')).toBeVisible();
  await expect(a.getByRole('region', { name: 'Health' }).getByText('Antacid')).toBeVisible();
  await shot(a, 'lists-packing');

  // Something on her own packing list.
  await whose(a).getByRole('radio', { name: 'Mine' }).click();
  const box = a.getByLabel('Add to Packing');
  await box.fill('Kindle');
  await box.press('Enter');
  await expect(a.getByRole('checkbox', { name: 'Kindle' })).toBeVisible();
  await expect(box).toBeFocused(); // ready for the next one
  await shot(a, 'lists-mine');

  // Documents has Group and Mine too, takes a pasted list, and has no ideas strip.
  await which(a, 'Documents');
  await expect(whose(a).getByRole('radio', { name: 'Group' })).toHaveAttribute('aria-checked', 'true');
  await expect(whose(a).getByRole('radio')).toHaveCount(2);
  await expect(a.getByRole('group', { name: 'Ideas' })).toHaveCount(0);
  await paste(a, 'Add to Documents', 'Permit photocopies\nTIMS card\nBus tickets');
  await expect(a.getByText('Added 3 items')).toBeVisible();
  await expect(a.getByRole('checkbox', { name: 'TIMS card' })).toBeVisible();
  await whose(a).getByRole('radio', { name: 'Mine' }).click();
  await expect(a.getByText('Your own list is empty')).toBeVisible();
  await a.getByLabel('Add to Documents').fill('My travel insurance');
  await a.getByLabel('Add to Documents').press('Enter');
  await expect(a.getByRole('checkbox', { name: 'My travel insurance' })).toBeVisible();
  await shot(a, 'lists-documents-mine');

  // A to-do of her own, then one for the group (added last, so once Bala has it he has everything before it too).
  await which(a, 'To-dos');
  await whose(a).getByRole('radio', { name: 'Mine' }).click();
  await a.getByLabel('Add to To-dos').fill('Call my bank about the card');
  await a.getByLabel('Add to To-dos').press('Enter');
  await expect(a.getByRole('checkbox', { name: 'Call my bank about the card' })).toBeVisible();
  await whose(a).getByRole('radio', { name: 'Group' }).click();
  await a.getByLabel('Add to To-dos').fill('Change money at the airport');
  await a.getByLabel('Add to To-dos').press('Enter');
  await expect(a.getByRole('checkbox', { name: 'Change money at the airport' })).toBeVisible();

  // Bala gets the group's items, sees only Group and Mine (no pill with Asha's name), and none of Asha's own items, in any list.
  await b.goto('/lists');
  await which(b, 'To-dos');
  await expect(b.getByRole('checkbox', { name: 'Change money at the airport' })).toBeVisible({ timeout: 15_000 });
  await expect(whose(b).getByRole('radio')).toHaveCount(2);
  await expect(whose(b).getByRole('radio', { name: 'Asha' })).toHaveCount(0);
  const groupItem: Record<string, string> = { 'To-dos': 'Change money at the airport', Packing: 'Microspikes', Documents: 'TIMS card' };
  for (const list of ['To-dos', 'Packing', 'Documents']) {
    await which(b, list);
    await expect(whose(b).getByRole('radio', { name: 'Asha' })).toHaveCount(0);
    await whose(b).getByRole('radio', { name: 'Group' }).click();
    await expect(b.getByRole('checkbox', { name: groupItem[list]! })).toBeVisible({ timeout: 15_000 });
    for (const title of PRIVATE) await expect(b.getByText(title)).toHaveCount(0);
    await whose(b).getByRole('radio', { name: 'Mine' }).click();
    await expect(b.getByText('Your own list is empty')).toBeVisible();
    for (const title of PRIVATE) await expect(b.getByText(title)).toHaveCount(0);
    await whose(b).getByRole('radio', { name: 'Group' }).click();
  }
  // Nor in his plan or its history.
  await b.getByRole('link', { name: 'Plan' }).click();
  for (const title of PRIVATE) await expect(b.getByText(title)).toHaveCount(0);
  await b.getByRole('button', { name: 'Plan history' }).click();
  await expect(b.getByRole('dialog')).toBeVisible();
  for (const title of PRIVATE) await expect(b.getByRole('dialog')).not.toContainText(title);
  await b.keyboard.press('Escape');

  // Moved from the group to her own list, a to-do leaves Bala's phone; moved back, it returns.
  await b.goto('/lists');
  await which(b, 'To-dos');
  await whose(b).getByRole('radio', { name: 'Group' }).click();
  await expect(b.getByRole('checkbox', { name: 'Change money at the airport' })).toBeVisible({ timeout: 15_000 });
  await a.getByRole('button', { name: 'More for Change money at the airport' }).click();
  await a.getByRole('group', { name: 'Choices for Change money at the airport' }).getByRole('button', { name: 'Move to my list' }).click();
  await expect(a.getByRole('checkbox', { name: 'Change money at the airport' })).toHaveCount(0);
  await expect(b.getByText('Change money at the airport')).toHaveCount(0, { timeout: 15_000 });
  await whose(a).getByRole('radio', { name: 'Mine' }).click();
  await a.getByRole('button', { name: 'More for Change money at the airport' }).click();
  await a.getByRole('group', { name: 'Choices for Change money at the airport' }).getByRole('button', { name: 'Move to the group' }).click();
  await expect(a.getByRole('checkbox', { name: 'Change money at the airport' })).toHaveCount(0);
  await expect(b.getByRole('checkbox', { name: 'Change money at the airport' })).toBeVisible({ timeout: 15_000 });

  // Today counts the open to-dos each person can see: Bala's count leaves out Asha's one of her own.
  await a.goto('/');
  await b.goto('/');
  const allTodos = /^All \d+ to-dos$/;
  await expect(a.getByRole('link', { name: allTodos })).toBeVisible();
  const ashaCount = Number(/\d+/.exec((await a.getByRole('link', { name: allTodos }).textContent()) ?? '')?.[0]);
  await expect(b.getByRole('link', { name: `All ${ashaCount - 1} to-dos` })).toBeVisible({ timeout: 15_000 });
  for (const title of PRIVATE) await expect(b.getByText(title)).toHaveCount(0);

  // The group's packing list copied to her own in one tap; then there is nothing left to copy.
  await a.goto('/lists');
  await which(a, 'Packing');
  await expect(whose(a).getByRole('radio', { name: 'Mine' })).toHaveAttribute('aria-checked', 'true'); // each list keeps its own choice
  const copy = a.getByRole('button', { name: "Copy the group's packing list to mine" });
  await copy.click();
  await expect(a.getByText(/Copied \d+ items to your list/)).toBeVisible();
  await expect(copy).toHaveCount(0);
  await expect(a.getByRole('checkbox', { name: 'Down jacket' })).toBeVisible();
  await expect(a.getByRole('checkbox', { name: 'Microspikes' })).toBeVisible();

  // Added to the group by mistake: moved to her own list from the row's "more" button.
  await whose(a).getByRole('radio', { name: 'Group' }).click();
  await a.getByRole('group', { name: 'Ideas' }).getByRole('button', { name: 'Trekking poles' }).click();
  await expect(a.getByRole('checkbox', { name: 'Trekking poles' })).toBeVisible();
  await a.getByRole('button', { name: 'More for Trekking poles' }).click();
  await a.getByRole('group', { name: 'Choices for Trekking poles' }).getByRole('button', { name: 'Move to my list' }).click();
  await expect(a.getByRole('checkbox', { name: 'Trekking poles' })).toHaveCount(0);
  await whose(a).getByRole('radio', { name: 'Mine' }).click();
  await expect(a.getByRole('checkbox', { name: 'Trekking poles' })).toBeVisible();

  // Deleted from the same menu, and back again with Undo.
  await a.getByRole('button', { name: 'More for Trekking poles' }).click();
  await a.getByRole('group', { name: 'Choices for Trekking poles' }).getByRole('button', { name: 'Delete' }).click();
  await expect(a.getByRole('checkbox', { name: 'Trekking poles' })).toHaveCount(0);
  await expect(a.getByText('Deleted Trekking poles')).toBeVisible();
  await a.getByRole('button', { name: 'Undo' }).click();
  await expect(a.getByRole('checkbox', { name: 'Trekking poles' })).toBeVisible();

  // Documents rows have the same menu: rename, and delete with Undo.
  await which(a, 'Documents');
  await expect(whose(a).getByRole('radio', { name: 'Mine' })).toHaveAttribute('aria-checked', 'true');
  await a.getByRole('button', { name: 'More for My travel insurance' }).click();
  const choices = a.getByRole('group', { name: 'Choices for My travel insurance' });
  await expect(choices.getByRole('button', { name: 'Move to the group' })).toBeVisible();
  await choices.getByRole('button', { name: 'Rename' }).click();
  await a.getByLabel('New name for My travel insurance').fill('My travel insurance papers');
  await a.getByLabel('New name for My travel insurance').press('Enter');
  await expect(a.getByRole('checkbox', { name: 'My travel insurance papers' })).toBeVisible();
  await a.getByRole('button', { name: 'More for My travel insurance papers' }).click();
  await a.getByRole('group', { name: 'Choices for My travel insurance papers' }).getByRole('button', { name: 'Delete' }).click();
  await expect(a.getByRole('checkbox', { name: 'My travel insurance papers' })).toHaveCount(0);
  await expect(a.getByText('Deleted My travel insurance papers')).toBeVisible();
  await a.getByRole('button', { name: 'Undo' }).click();
  await expect(a.getByRole('checkbox', { name: 'My travel insurance papers' })).toBeVisible();

  // The choice of list, and whose, is remembered.
  await a.reload();
  await expect(a.getByRole('radiogroup', { name: 'Which list' }).getByRole('radio', { name: 'Documents' })).toHaveAttribute('aria-checked', 'true');
  await expect(whose(a).getByRole('radio', { name: 'Mine' })).toHaveAttribute('aria-checked', 'true');
  await expect(a.getByRole('checkbox', { name: 'My travel insurance papers' })).toBeVisible();

  // A choice saved by an older version, pointing at another person's list, opens the group's list.
  await b.goto('/lists');
  await which(b, 'To-dos');
  await b.evaluate(() => localStorage.setItem(`trek.whose-todo@${localStorage.getItem('trek.trip') ?? ''}`, 'someone-else'));
  await b.reload();
  await expect(whose(b).getByRole('radio', { name: 'Group' })).toHaveAttribute('aria-checked', 'true');
  await expect(whose(b).getByRole('radio')).toHaveCount(2);
  // After all of that, still nothing of Asha's own on Bala's phone.
  for (const title of [...PRIVATE, 'My travel insurance papers']) await expect(b.getByText(title)).toHaveCount(0);
  await a.context().close();
  await b.context().close();
});
