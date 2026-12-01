/**
 * A saved copy of a finished trip is for looking back: what was done, in what order, and where the
 * group ended up. No screen offers a way to add, change, send or download anything, and nothing
 * pretends a change was saved. Ticking a to-do still says why nothing happens.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const SERVER = process.env.TREK_URL ?? 'http://127.0.0.1:8787';
const ROOT = join(import.meta.dirname, '..', '..', '..');

function freshTrip(): string {
  const state = join(mkdtempSync(join(tmpdir(), 'trek-e2e-')), 'seed.json');
  const out = execFileSync('node', ['scripts/seed-abc.ts', SERVER, process.env.CREATOR_KEY ?? 'dev-creator-key', state], { cwd: ROOT, encoding: 'utf8' });
  const link = /Invite link: (\S+)/.exec(out)?.[1];
  if (!link) throw new Error(`Seeding failed: ${out}`);
  return link.replace(/^https?:\/\/[^/]+/, SERVER);
}

const open = (invite: string) => `${invite.split('#')[0]}?now=2026-12-07T09:00#${invite.split('#')[1]}`;

async function join_(context: BrowserContext, invite: string, name: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(open(invite));
  const notListed = page.getByRole('button', { name: "I'm new here" });
  await Promise.race([notListed.waitFor(), page.getByLabel('Your name').waitFor()]);
  if (await notListed.isVisible()) await notListed.click();
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  return page;
}

/** A small PNG of one colour. */
function png(width: number, height: number, rgb: [number, number, number]): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const byte of buf) c = table[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  const row = Buffer.from([0, ...Array.from({ length: width }, () => rgb).flat()]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

test('a saved copy is view only: no action buttons on any screen, ticks say why, and everything can still be looked at', async ({ browser }) => {
  test.setTimeout(240_000);
  const invite = freshTrip();
  const phoneA = await browser.newContext({ acceptDownloads: true });
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  await join_(phoneB, invite, 'Bala');

  // In the live trip: an expense, and a document shared with the group.
  await a.getByRole('link', { name: 'Money' }).click();
  await a.getByRole('tab', { name: 'Expenses' }).click();
  await a.getByRole('button', { name: 'Add expense' }).first().click();
  const expense = a.getByRole('dialog');
  await expense.getByLabel('Description').fill('Permits');
  await expense.getByLabel(/Amount in/).fill('3000');
  await expense.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(a.getByRole('main').getByText('Permits')).toBeVisible();

  await a.goto('/lists');
  await a.getByRole('radio', { name: 'Documents' }).click();
  const box = a.getByLabel('Add to Documents');
  await box.fill('Flight tickets');
  await box.press('Enter');
  const chooser = a.waitForEvent('filechooser');
  await a.getByRole('button', { name: 'Attach a file to Flight tickets', exact: true }).click();
  await chooser;
  await a.getByLabel('File for Flight tickets', { exact: true }).setInputFiles([{ name: 'boarding-pass.png', mimeType: 'image/png', buffer: png(120, 80, [30, 90, 200]) }]);
  const attach = a.getByRole('dialog', { name: 'Attach a file' });
  await attach.getByRole('radio', { name: 'The group' }).click();
  const uploaded = a.waitForResponse((r) => r.request().method() === 'PUT' && /\/api\/trips\/[^/]+\/files\/[0-9a-f]{64}$/.test(r.url()) && r.ok(), { timeout: 30_000 });
  await attach.getByRole('button', { name: 'Save' }).click();
  await uploaded;
  await expect(a.getByRole('button', { name: 'Sync status: Synced' })).toBeVisible({ timeout: 30_000 });

  // The owner saves a copy and downloads it.
  await a.goto('/more');
  await a.getByRole('link', { name: /Owner tools/ }).click();
  await a.getByLabel('Creator key').fill('dev-creator-key');
  await a.getByRole('button', { name: 'Continue' }).click();
  await a.getByRole('button', { name: 'Save a copy of Annapurna Base Camp now' }).click();
  await expect(a.getByText('A copy of Annapurna Base Camp as it is now has been saved. The trip itself is untouched.')).toBeVisible({ timeout: 30_000 });
  const copies = a.getByRole('list', { name: 'Saved copies' });
  const [download] = await Promise.all([a.waitForEvent('download'), copies.getByRole('button', { name: 'Download the copy of Annapurna Base Camp' }).first().click()]);
  const file = join(mkdtempSync(join(tmpdir(), 'trek-archive-')), 'annapurna-base-camp.triparchive');
  await download.saveAs(file);

  // A fresh phone opens the file and looks through it as Asha.
  const phoneC = await browser.newContext();
  const c = await phoneC.newPage();
  await c.goto(`${SERVER}/?now=2026-12-07T09:00`);
  await c.getByLabel('Saved trip file').setInputFiles(file);
  await expect(c.getByRole('heading', { name: 'Whose view?' })).toBeVisible({ timeout: 20_000 });
  await c.getByRole('button', { name: 'Asha' }).click();
  await c.getByRole('navigation', { name: 'Main' }).waitFor();
  await expect(c.getByRole('status').filter({ hasText: 'View only' })).toBeVisible();

  // Anywhere: no add button, no SOS, no sync status. The chat stays, to read.
  const header = async () => {
    await expect(c.getByRole('button', { name: 'Quick actions' })).toHaveCount(0);
    await expect(c.getByRole('link', { name: 'SOS', exact: true })).toHaveCount(0);
    await expect(c.getByRole('button', { name: /^Sync status/ })).toHaveCount(0);
    await expect(c.getByRole('link', { name: /^Group chat/ }).first()).toBeVisible();
  };

  // Today.
  await header();
  for (const name of ['Change this', 'Add something', 'Check in', 'Add expense']) await expect(c.getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(c.getByRole('link', { name: 'Talk to the group' })).toHaveCount(0);

  // Plan: the stops are there, with their history, and nothing to add or edit.
  await c.getByRole('link', { name: 'Plan' }).click();
  await header();
  await expect(c.getByText('Night in Thamel').first()).toBeVisible();
  await expect(c.getByRole('button', { name: 'Add to this day' })).toHaveCount(0);
  await expect(c.getByRole('button', { name: 'Add a note to this day' })).toHaveCount(0);
  await c.getByRole('button', { name: 'Night in Thamel' }).first().click();
  await expect(c.getByRole('button', { name: 'History', exact: true }).first()).toBeVisible();
  await expect(c.getByRole('button', { name: /^Edit / })).toHaveCount(0);
  await expect(c.getByRole('button', { name: 'Add cost' })).toHaveCount(0);
  await expect(c.getByRole('button', { name: /^(Mark done|Not done)/ })).toHaveCount(0);
  await c.screenshot({ path: test.info().outputPath('ro-plan.png') });

  // Map: nothing to download, no SOS, no recording a walk.
  await c.getByRole('link', { name: 'Map' }).click();
  await expect(c.getByRole('button', { name: /^Download/ })).toHaveCount(0);
  await expect(c.getByRole('button', { name: 'SOS', exact: true })).toHaveCount(0);
  await expect(c.getByRole('button', { name: 'Start recording my walk' })).toHaveCount(0);

  // Money: the expense opens to look at; nothing to add, settle or change.
  await c.getByRole('link', { name: 'Money' }).click();
  await header();
  await c.getByRole('tab', { name: 'Expenses' }).click();
  for (const name of ['Add expense', 'Settle up', 'Kitty', 'Rates']) await expect(c.getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(c.getByRole('button', { name: 'Check with AI' })).toBeVisible();
  await c.screenshot({ path: test.info().outputPath('ro-money.png') });
  await c.getByRole('main').getByText('Permits').click();
  const detail = c.getByRole('dialog', { name: 'Permits' });
  await expect(detail).toBeVisible();
  await expect(detail.getByText(/3,000/).first()).toBeVisible();
  await expect(c.getByRole('button', { name: 'Edit expense' })).toHaveCount(0);
  await c.keyboard.press('Escape');
  await expect(detail).toBeHidden();
  await c.getByRole('tab', { name: 'Budget' }).click();
  for (const name of ['Set up', 'Set a budget', 'Change', 'Start a kitty', 'Add or take money']) await expect(c.getByRole('button', { name, exact: true })).toHaveCount(0);

  // Lists: no box to add to, no "more" menus; a tick says why nothing changes.
  await c.goto('/lists');
  await header();
  await expect(c.getByLabel('Add to To-dos')).toHaveCount(0);
  await expect(c.getByRole('button', { name: /^More for / })).toHaveCount(0);
  const firstBox = c.getByRole('checkbox').first();
  const was = await firstBox.isChecked();
  await firstBox.click();
  await expect(c.getByText('This is a saved copy of a finished trip. Nothing in it can be changed.').first()).toBeVisible();
  expect(await firstBox.isChecked()).toBe(was);
  await c.screenshot({ path: test.info().outputPath('ro-lists.png') });

  // Documents: the shared file opens; it cannot be attached to, edited, deleted or shared on.
  await c.getByRole('radio', { name: 'Documents' }).click();
  await expect(c.getByLabel('Add to Documents')).toHaveCount(0);
  await expect(c.getByRole('button', { name: /^Attach a file to/ })).toHaveCount(0);
  await c.getByRole('button', { name: /^Open Flight tickets/ }).first().click();
  const doc = c.getByRole('dialog');
  await expect(doc.getByRole('img').first()).toBeVisible({ timeout: 15_000 });
  for (const name of ['Edit', 'Delete', 'Share or save']) await expect(doc.getByRole('button', { name, exact: true })).toHaveCount(0);
  await c.screenshot({ path: test.info().outputPath('ro-document.png') });
  await c.keyboard.press('Escape');

  // More: no invite, no code lock, no walkie-talkie, no nearby, no renaming the trip. No "last seen".
  await c.goto('/more');
  await header();
  await expect(c.getByRole('button', { name: 'Invite someone' })).toHaveCount(0);
  await expect(c.getByText(/Lock your account with a code|Your account is locked with a code/)).toHaveCount(0);
  await expect(c.getByRole('link', { name: /^Walkie-talkie/ })).toHaveCount(0);
  await expect(c.getByRole('link', { name: /^Nearby, with no internet/ })).toHaveCount(0);
  await expect(c.getByRole('link', { name: /^Emergency numbers/ })).toHaveCount(0);
  await expect(c.getByText("Change this trip's name or dates")).toHaveCount(0);
  await expect(c.getByText(/Not seen yet|Last seen|Connected now/)).toHaveCount(0);
  await expect(c.getByText('Remove this saved copy')).toBeVisible();
  await expect(c.getByRole('link', { name: /^Settings/ })).toBeVisible();
  await expect(c.getByRole('link', { name: /^Storage/ })).toBeVisible();
  await c.screenshot({ path: test.info().outputPath('ro-more.png'), fullPage: true });

  // Someone else's details open to look at, with no way to nudge or reach them from here.
  await c.getByRole('button', { name: /^Bala/ }).click();
  const person = c.getByRole('dialog', { name: 'Bala' });
  await expect(person).toBeVisible();
  await expect(person.getByRole('button', { name: 'Nudge' })).toHaveCount(0);
  await c.keyboard.press('Escape');

  // A live-only screen reached by its address says so in one line.
  await c.goto('/walkie');
  await expect(c.getByText('Not available in a saved copy. It is for looking back at the trip.')).toBeVisible();

  for (const phone of [phoneA, phoneB, phoneC]) await phone.close();
});
