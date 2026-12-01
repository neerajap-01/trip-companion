import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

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
  await page.goto(invite);
  const notListed = page.getByRole('button', { name: "I'm new here" });
  await Promise.race([notListed.waitFor(), page.getByLabel('Your name').waitFor()]);
  if (await notListed.isVisible()) await notListed.click();
  await page.getByLabel('Your name').fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  return page;
}

/** More → Your trips: tapping a trip opens a sheet that says what switching does; the button in it switches. */
async function switchTo(page: Page, name: string) {
  await page.getByRole('button', { name: `${name}. Open to switch to it` }).click();
  await expect(page.getByRole('dialog')).toContainText('Switching opens this other trip instead');
  await page.getByRole('dialog').getByRole('button', { name: 'Switch to this trip' }).click();
}

test('storage: what is kept on the phone is listed, and a downloaded map can be freed', async ({ browser }) => {
  const phone = await browser.newContext();
  const a = await join_(phone, freshTrip(), 'Asha');
  await a.goto('/map');
  await a.getByRole('button', { name: /Download the map/ }).click();
  await a.locator('canvas').waitFor({ timeout: 120_000 });

  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('link', { name: /Storage/ }).click();
  // Storage shows the same list of maps as everywhere else, with what is on the phone marked.
  const maps = a.getByRole('list', { name: 'Maps of Nepal' });
  await expect(maps.getByRole('listitem').filter({ hasText: 'Annapurna trek' }).first()).toContainText('On this phone');
  await expect(maps.getByRole('listitem').filter({ hasText: 'All of Nepal' })).toContainText('69 MB');
  await expect(a.getByRole('list', { name: 'Trip data' })).toContainText(/Plan, money, messages and history.*\d+ changes/);
  await a.screenshot({ path: 'test-results/storage.png', fullPage: true });

  // One button frees everything that can go without losing anything.
  await a.getByRole('button', { name: /^Free [\d.]+ MB$/ }).click();
  await expect(a.getByRole('button', { name: 'Download the map of the Annapurna trek' })).toBeVisible();
  await expect(a.getByText('Nothing here can be freed without leaving the trip.')).toBeVisible();
  // The trip itself is untouched.
  await a.getByRole('link', { name: 'Plan' }).click();
  await expect(a.getByText('Night in Thamel')).toBeVisible();
  await phone.close();
});

test('leaving a trip: unsent changes are flagged and can be sent first; then the phone is cleared', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  await a.evaluate(() => navigator.serviceWorker.ready);

  // With no connection, A writes a message. It cannot reach anyone yet.
  await phoneA.setOffline(true);
  await a.goto('/talk');
  await a.getByLabel('Message', { exact: true }).fill('Last one before I go');
  await a.getByRole('button', { name: 'Send message' }).click();
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('button', { name: /^Leave this trip/ }).click();
  const sheet = a.getByRole('dialog');
  await expect(sheet.getByText(/1 change has not reached the others yet/)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Leave anyway' })).toBeVisible();
  await a.screenshot({ path: 'test-results/leave-unsent.png' });

  // Back online: the change is sent (by itself, or by the button if the app has not got to it yet),
  // and the sheet then says it is safe.
  await phoneA.setOffline(false);
  await sheet.getByRole('button', { name: 'Send them now' }).click({ timeout: 3000 }).catch(() => undefined);
  await expect(sheet.getByText('Everything on this phone has been sent. Nothing will be lost.')).toBeVisible({ timeout: 20_000 });
  await a.screenshot({ path: 'test-results/leave-safe.png' });
  await sheet.getByRole('button', { name: 'Leave', exact: true }).click();

  // A is back at the start screen with nothing of the trip left on the phone.
  await expect(a.getByRole('button', { name: 'Start a new trip instead' })).toBeVisible();
  const left = await a.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('trek');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction(['ops', 'entities', 'trips', 'files']);
          let total = 0;
          for (const name of ['ops', 'entities', 'trips', 'files']) tx.objectStore(name).count().onsuccess = (e) => (total += (e.target as IDBRequest<number>).result);
          tx.oncomplete = () => resolve(total);
        };
      }),
  );
  expect(left).toBe(0);

  // The message did reach B, and A is still in the group's records.
  await b.goto('/talk');
  await expect(b.getByText('Last one before I go')).toBeVisible({ timeout: 20_000 });
  await expect(b.getByRole('listitem').filter({ hasText: 'Asha' }).first()).toBeVisible();
  await phoneA.close();
  await phoneB.close();
});

test('moving to another trip: the old trip stays separate, its settings do not carry over, and it is cleared once it is deleted', async ({ browser }) => {
  const first = freshTrip();
  const second = freshTrip();
  const phone = await browser.newContext();
  const a = await join_(phone, first, 'Asha');
  // Something written in the first trip, and a setting chosen while in it.
  await a.goto('/talk');
  await a.getByLabel('Message', { exact: true }).fill('Only for the first trip');
  await a.getByRole('button', { name: 'Send message' }).click();
  await a.evaluate(() => localStorage.setItem('trek.mapLines', 'trails'));

  // The same phone now joins a second trip.
  await a.goto(second);
  const notListed = a.getByRole('button', { name: "I'm new here" });
  await Promise.race([notListed.waitFor(), a.getByLabel('Your name').waitFor()]);
  if (await notListed.isVisible()) await notListed.click();
  await a.getByLabel('Your name').fill('Asha');
  await a.getByRole('button', { name: 'Continue' }).click();
  await a.getByRole('button', { name: 'Skip' }).click();
  await a.getByRole('navigation', { name: 'Main' }).waitFor();

  // Nothing from the first trip shows in the second, and the first trip's setting is gone.
  await a.goto('/talk');
  await expect(a.getByText('Nothing said yet.')).toBeVisible();
  await expect(a.getByText('Only for the first trip')).toHaveCount(0);
  expect(await a.evaluate(() => localStorage.getItem('trek.mapLines'))).toBeNull();

  // The first trip still exists on the server, so it is kept, apart, and listed under Storage.
  await a.goto('/storage');
  const others = a.getByRole('list', { name: 'Other trips' });
  await expect(others.getByRole('listitem')).toHaveCount(1);
  await expect(others).toContainText('Not the trip you are in now');
  await a.screenshot({ path: 'test-results/storage-other-trips.png', fullPage: true });

  // Once the first trip is erased on the server, the phone clears its copy by itself.
  const [, trip, key] = /#t=([^&]+)&k=(.+)$/.exec(first)!;
  const erased = await a.request.post(`/api/trips/${trip}/erase`, { headers: { Authorization: `Bearer ${key}`, 'X-Creator-Key': 'dev-creator-key' } });
  expect(erased.status()).toBe(200);
  await a.reload();
  await expect(a.getByRole('list', { name: 'Trip data' })).toBeVisible();
  await expect(a.getByRole('list', { name: 'Other trips' })).toHaveCount(0, { timeout: 20_000 });
  await phone.close();
});

test('daily tidy-up: clears only what is safe to clear, and never anything not yet sent', async ({ browser }) => {
  const phone = await browser.newContext();
  const a = await join_(phone, freshTrip(), 'Asha');
  await a.goto('/storage');
  await expect(a.getByRole('list', { name: 'Trip data' })).toBeVisible();

  // Plant things for it to find, straight into the phone's database.
  const before = await a.evaluate(
    () =>
      new Promise<{ ops: number; kept: string[] }>((resolve, reject) => {
        const open = indexedDB.open('trek');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(['files', 'ops', 'packs', 'packChunks', 'trips'], 'readwrite');
          const day = 24 * 60 * 60 * 1000;
          const now = Date.now();
          let trip = '';
          tx.objectStore('trips').getAll().onsuccess = (e) => {
            trip = (e.target as IDBRequest<{ id: string }[]>).result[0]!.id;
            const files = tx.objectStore('files');
            const blob = new Blob([new Uint8Array(50_000)], { type: 'audio/mp4' });
            files.put({ hash: 'a'.repeat(64), trip, type: 'audio/mp4', blob, uploaded: 1, createdAt: now - 10 * day }); // old and on the server: goes
            files.put({ hash: 'b'.repeat(64), trip, type: 'audio/mp4', blob, uploaded: 0, createdAt: now - 10 * day }); // old but NOT sent: stays
            files.put({ hash: 'c'.repeat(64), trip, type: 'audio/mp4', blob, uploaded: 1, createdAt: now - 1 * day }); // recent: stays
            files.put({ hash: 'd'.repeat(64), trip: 'tripthatisnotherenow00', type: 'audio/mp4', blob, uploaded: 0, createdAt: now }); // no such trip here: goes
            tx.objectStore('ops').put({ trip: 'tripthatisnotherenow00', device: 'dev00000', seq: 1, v: 1, member: '', hlc: '0mwvy0d2v000dev00000', type: 'stop', eid: 'x', fields: {} });
            tx.objectStore('packs').put({ name: 'bengaluru-20261124', bytes: 37910007, chunkSize: 2097152, have: 1, done: 0, updatedAt: now - 9 * day }); // abandoned: goes
            tx.objectStore('packChunks').put({ name: 'bengaluru-20261124', index: 0, blob });
            tx.objectStore('packs').put({ name: 'mumbai-20261124', bytes: 19092286, chunkSize: 2097152, have: 1, done: 0, updatedAt: now - 1 * day }); // still in progress: stays
            tx.objectStore('packs').put({ name: 'trek-z15-20250101.pmtiles', bytes: 1000, chunkSize: 2097152, have: 1, done: 1, updatedAt: now - 300 * day }); // old map, no new one yet: stays
          };
          tx.oncomplete = () => {
            // The real trip's changes, by key. The app may add new ones of its own while the test runs, so the check below is that none of these go.
            const all = db.transaction('ops').objectStore('ops').getAll();
            all.onsuccess = () => {
              const list = all.result as { trip: string; device: string; seq: number }[];
              resolve({ ops: list.length, kept: list.filter((o) => o.trip !== 'tripthatisnotherenow00').map((o) => `${o.trip}|${o.device}|${o.seq}`) });
            };
          };
        };
      }),
  );

  await a.getByRole('button', { name: 'Tidy up now' }).click();
  await expect(a.getByRole('status').filter({ hasText: 'Last run' })).toContainText(/cleared 3 things/);
  await a.screenshot({ path: 'test-results/storage-tidy.png', fullPage: true });

  const after = await a.evaluate(
    () =>
      new Promise<{ files: string[]; packs: string[]; ops: number; strayOps: number; keys: string[] }>((resolve, reject) => {
        const open = indexedDB.open('trek');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction(['files', 'ops', 'packs']);
          const out = { files: [] as string[], packs: [] as string[], ops: 0, strayOps: 0, keys: [] as string[] };
          tx.objectStore('files').getAllKeys().onsuccess = (e) => (out.files = ((e.target as IDBRequest<string[]>).result).map((k) => k[0]!));
          tx.objectStore('packs').getAllKeys().onsuccess = (e) => (out.packs = (e.target as IDBRequest<string[]>).result);
          tx.objectStore('ops').getAll().onsuccess = (e) => {
            const all = (e.target as IDBRequest<{ trip: string; device: string; seq: number }[]>).result;
            out.ops = all.length;
            out.keys = all.map((o) => `${o.trip}|${o.device}|${o.seq}`);
            out.strayOps = all.filter((o) => o.trip === 'tripthatisnotherenow00').length;
          };
          tx.oncomplete = () => resolve(out);
        };
      }),
  );
  expect(after.files.sort()).toEqual(['b', 'c']); // the unsent one and the recent one are kept
  expect(after.packs.sort()).toEqual(['mumbai-20261124', 'trek-z15-20250101.pmtiles']);
  expect(after.strayOps).toBe(0);
  expect(before.kept.filter((key) => !after.keys.includes(key))).toEqual([]); // every change of the real trip is still there
  // Running it again finds nothing more.
  await a.getByRole('button', { name: 'Tidy up now' }).click();
  await expect(a.getByRole('status').filter({ hasText: 'Last run' })).toContainText('nothing needed clearing');
  await phone.close();
});

test('several trips on one phone: add one, switch between them, the one not open still syncs, and a long-finished one is cleared', async ({ browser }) => {
  const first = freshTrip();
  const phone = await browser.newContext();
  const a = await join_(phone, first, 'Asha');
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  // A second trip is started from inside the app. It finished three weeks ago, which matters at the end.
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('link', { name: /^Add another trip/ }).click();
  await a.getByRole('button', { name: 'Start a new trip instead' }).click();
  await a.getByLabel('Trip name').fill('Goa weekend');
  await a.getByLabel('First day').fill(day(-24));
  await a.getByLabel('Last day').fill(day(-21));
  await a.getByLabel('Creator key').fill('dev-creator-key');
  await a.getByRole('button', { name: 'Create trip' }).click();
  await a.getByLabel('Your name').fill('Asha');
  await a.getByRole('button', { name: 'Continue' }).click();
  await a.getByRole('button', { name: 'Skip' }).click();
  await a.getByRole('navigation', { name: 'Main' }).waitFor();
  const goa = await a.evaluate(() => localStorage.getItem('trek.trip'));
  // A choice made inside this trip: its Lists page is left on "Packing".
  await a.goto('/lists');
  await a.getByRole('radio', { name: 'Packing' }).click();
  await a.getByRole('link', { name: 'Back' }).click();

  // Both are listed, the new one open.
  await a.getByRole('link', { name: 'More' }).click();
  const trips = a.getByRole('region', { name: 'Your trips' }).or(a.locator('section').filter({ has: a.getByRole('heading', { name: 'Your trips' }) })).first();
  await expect(trips.getByText('Goa weekend')).toBeVisible();
  await expect(trips.getByText('Annapurna Base Camp')).toBeVisible();
  await expect(trips.getByRole('listitem').filter({ hasText: 'Goa weekend' })).toContainText('Open now');
  await a.screenshot({ path: 'test-results/trips-list.png', fullPage: true });
  await a.goto('/talk');
  await a.getByLabel('Message', { exact: true }).fill('Beach at four');
  await a.getByRole('button', { name: 'Send message' }).click();
  await expect(a.getByText('Beach at four')).toBeVisible();

  // Meanwhile someone writes in the first trip. This phone is not in it, but fetches it in the background.
  const other = await browser.newContext();
  const b = await join_(other, first, 'Bala');
  await b.goto('/talk');
  await b.getByLabel('Message', { exact: true }).fill('Jeep is booked');
  await b.getByRole('button', { name: 'Send message' }).click();
  await b.waitForTimeout(1500);
  await a.evaluate(() => window.dispatchEvent(new Event('online')));
  await a.waitForTimeout(2500);

  // The internet goes, then the phone switches back: the message is already there.
  await phone.route('**/api/**', (route) => route.abort());
  await a.getByRole('link', { name: 'More' }).click();
  await switchTo(a, 'Annapurna Base Camp');
  await a.getByRole('navigation', { name: 'Main' }).waitFor();
  await a.goto('/talk');
  await expect(a.getByText('Jeep is booked')).toBeVisible();
  await expect(a.getByText('Beach at four')).toHaveCount(0); // each trip's chat is its own
  // Settings do not show through either: this trip's Lists page is on its own default...
  await a.goto('/lists');
  await expect(a.getByRole('radio', { name: 'To-dos' })).toBeChecked();
  await phone.unroute('**/api/**');
  // ...and the other trip is exactly as it was left.
  await a.getByRole('link', { name: 'Back' }).click();
  await switchTo(a, 'Goa weekend');
  await a.getByRole('navigation', { name: 'Main' }).waitFor();
  await a.goto('/lists');
  await expect(a.getByRole('radio', { name: 'Packing' })).toBeChecked();
  await a.goto('/talk');
  await expect(a.getByText('Beach at four')).toBeVisible();
  await expect(a.getByText('Jeep is booked')).toHaveCount(0);
  await a.goto('/more');
  await switchTo(a, 'Annapurna Base Camp');
  await a.getByRole('navigation', { name: 'Main' }).waitFor();

  // The finished trip is kept while it has been opened lately...
  await a.goto('/storage');
  const others = a.getByRole('list', { name: 'Other trips' });
  await expect(others).toContainText('Goa weekend');
  await a.getByRole('button', { name: 'Tidy up now' }).click();
  await expect(a.getByText(/Last run/)).toBeVisible();
  await expect(others).toContainText('Goa weekend');
  // ...and cleared once it has also gone unopened for two weeks (it is all on the server).
  await a.evaluate((id) => localStorage.setItem(`trek.opened.${id}`, String(Date.now() - 15 * 86_400_000)), goa);
  await a.getByRole('button', { name: 'Tidy up now' }).click();
  await expect(a.getByRole('list', { name: 'Other trips' })).toHaveCount(0, { timeout: 15_000 });
  await phone.close();
  await other.close();
});

/** A small PNG of one colour, made here so each test picture is a different file. */
function png(width: number, height: number, rgb: [number, number, number]): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = table[(c ^ byte) & 0xff]! ^ (c >>> 8);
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
  header[8] = 8; // 8 bits per colour
  header[9] = 2; // plain RGB
  const row = Buffer.from([0, ...Array.from({ length: width }, () => rgb).flat()]);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

const TINY_PDF = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n';

test('documents: files go on items, kept to one phone unless shared, shared ones open offline for the others, and removing one removes it from the server and the phones', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  // Every file Asha's phone sends to the server.
  const puts: string[] = [];
  phoneA.on('request', (req) => {
    if (req.method() === 'PUT' && /\/api\/trips\/[^/]+\/files\/[0-9a-f]{64}$/.test(req.url())) puts.push(req.url());
  });
  for (const page of [a, b]) {
    await page.goto('/lists');
    await page.getByRole('radio', { name: 'Documents' }).click();
  }
  const whose = (page: Page, name: RegExp) => page.getByRole('radiogroup', { name: 'Whose list' }).getByRole('radio', { name });
  /** Type an item into the list on screen. */
  async function addItem(title: string) {
    const box = a.getByLabel('Add to Documents');
    await box.fill(title);
    await box.press('Enter');
    await expect(a.getByRole('button', { name: `Attach a file to ${title}`, exact: true })).toBeVisible();
  }
  /** Tap Attach on an item: the file chooser opens straight away, the files are picked in it, then the sheet shows. */
  async function attach(item: string, files: { name: string; mimeType: string; buffer: Buffer }[]) {
    const chooser = a.waitForEvent('filechooser');
    await a.getByRole('button', { name: `Attach a file to ${item}`, exact: true }).click();
    await chooser;
    await a.getByLabel(`File for ${item}`, { exact: true }).setInputFiles(files);
    return a.getByRole('dialog', { name: 'Attach a file' });
  }
  const filesOn = (page: Page, item: string) => page.getByRole('list', { name: `Files on ${item}`, exact: true });

  // Two of the group's items. Both phones have them.
  await addItem('Passport');
  await addItem('Flight tickets');
  for (const item of ['Passport', 'Flight tickets']) await expect(b.getByRole('button', { name: `Attach a file to ${item}`, exact: true })).toBeVisible({ timeout: 15_000 });

  // 1. A passport, front and back: Attach, pick, Save. "Only me" is already chosen, and there is no kind to pick.
  const sheet = await attach('Passport', [
    { name: 'scan-1.png', mimeType: 'image/png', buffer: png(100, 70, [200, 40, 40]) },
    { name: 'scan-2.png', mimeType: 'image/png', buffer: png(100, 70, [40, 160, 60]) },
  ]);
  await expect(sheet.getByRole('img')).toHaveCount(2);
  await expect(sheet.getByRole('radio', { name: 'Only me' })).toBeChecked();
  await expect(sheet.getByRole('radio', { name: 'The group' })).not.toBeChecked();
  await expect(sheet.getByRole('radio', { name: 'Passport' })).toHaveCount(0);
  await expect(sheet.getByLabel('Name', { exact: true })).toHaveValue('Passport, Asha');
  await a.screenshot({ path: 'test-results/item-attach.png' });
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet).toBeHidden();
  const passport = filesOn(a, 'Passport').getByRole('button', { name: /Only me/ });
  await expect(passport).toContainText('Only me');
  await expect(passport).toContainText('2 pages');
  await expect(passport.locator('[class*="lucide-lock"]')).toBeVisible();

  // Its pages never left the phone: nothing was uploaded at all.
  const passportHashes = await a.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const open = indexedDB.open('trek');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction('privateDocs').objectStore('privateDocs').getAll();
          all.onerror = () => reject(all.error);
          all.onsuccess = () => {
            resolve((all.result as { files: { hash: string }[] }[]).flatMap((d) => d.files.map((f) => f.hash)));
            open.result.close();
          };
        };
      }),
  );
  expect(passportHashes).toHaveLength(2);
  await a.waitForTimeout(2500); // the time any upload would have needed
  expect(puts).toEqual([]);
  // Bala has the item, but no file on it.
  await expect(b.getByRole('button', { name: 'Attach a file to Passport', exact: true })).toBeVisible();
  await expect(filesOn(b, 'Passport')).toHaveCount(0);

  // 2. A boarding pass on "Flight tickets", switched to The group in the sheet.
  const sheet2 = await attach('Flight tickets', [{ name: 'boarding-pass.png', mimeType: 'image/png', buffer: png(120, 80, [30, 90, 200]) }]);
  await expect(sheet2.getByRole('radio', { name: 'Only me' })).toBeChecked();
  await sheet2.getByRole('radio', { name: 'The group' }).click();
  await expect(sheet2.getByLabel('Name', { exact: true })).toHaveValue('Flight tickets, Asha');
  await sheet2.getByRole('button', { name: 'Save' }).click();
  await expect(sheet2).toBeHidden();
  const tickets = filesOn(a, 'Flight tickets').getByRole('button', { name: /The group/ });
  await expect(tickets).toBeVisible();
  await expect.poll(() => puts.length, { timeout: 15_000 }).toBe(1);
  expect(puts.filter((url) => passportHashes.some((hash) => url.endsWith(hash)))).toEqual([]);

  // Bala sees "Asha's file" on that item. Without opening it, his phone fetches it by itself...
  const ticketsForBala = filesOn(b, 'Flight tickets').getByRole('button', { name: /Asha's file/ });
  await expect(ticketsForBala).toBeVisible({ timeout: 15_000 });
  const ticketsHash = puts[0]!.split('/').pop()!;
  const balaHas = (hash: string) =>
    b.evaluate(
      (h) =>
        new Promise<boolean>((resolve, reject) => {
          const open = indexedDB.open('trek');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const got = open.result.transaction('files').objectStore('files').getKey(h);
            got.onerror = () => reject(got.error);
            got.onsuccess = () => {
              resolve(got.result !== undefined);
              open.result.close();
            };
          };
        }),
      hash,
    );
  await expect.poll(() => balaHas(ticketsHash), { timeout: 20_000 }).toBe(true);
  // ...so with no connection at all he can still open it. He cannot change or delete it.
  await phoneB.route('**/api/**', (route) => route.abort());
  await ticketsForBala.click();
  const view = b.getByRole('dialog', { name: 'Flight tickets, Asha' });
  await expect(view.getByRole('button', { name: 'See Flight tickets, Asha full screen' })).toBeVisible();
  await expect.poll(() => view.locator('img[alt="Flight tickets, Asha"]').evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(view.getByRole('button', { name: 'Edit', exact: true })).toHaveCount(0);
  await expect(view.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
  await expect(view.getByText('Not on this phone yet', { exact: false })).toHaveCount(0);
  await view.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(view).toBeHidden();
  await phoneB.unroute('**/api/**');
  // Still no passport for him.
  await expect(filesOn(b, 'Passport')).toHaveCount(0);

  // 3. On her own list, a file is always hers alone: there is no "The group" to pick. A PDF opens in the phone's viewer.
  await whose(a, /^Mine/).click();
  await addItem('Visa');
  const sheet3 = await attach('Visa', [{ name: 'visa.pdf', mimeType: 'application/pdf', buffer: Buffer.from(TINY_PDF) }]);
  await expect(sheet3.getByRole('radio', { name: 'The group' })).toHaveCount(0);
  await expect(sheet3).toContainText('This item is on your own list');
  await sheet3.getByRole('button', { name: 'Save' }).click();
  await expect(sheet3).toBeHidden();
  const visa = filesOn(a, 'Visa').getByRole('button', { name: /Only me/ });
  await expect(visa.locator('[class*="lucide-lock"]')).toBeVisible();
  await visa.click();
  const pdfView = a.getByRole('dialog', { name: 'Visa, Asha' });
  await expect(pdfView.getByRole('button', { name: 'Open', exact: true })).toBeVisible();
  await pdfView.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(pdfView).toBeHidden();
  await a.waitForTimeout(2500);
  expect(puts).toHaveLength(1);

  // The group's list with its files on the items.
  await whose(a, /^Group/).click();
  await expect(passport).toBeVisible();
  await expect(tickets).toBeVisible();
  await a.screenshot({ path: 'test-results/item-files.png', fullPage: true });

  // What the server holds, asked with Asha's trip key straight from the test.
  const ashaTrip = await a.evaluate(
    () =>
      new Promise<{ id: string; key: string }>((resolve, reject) => {
        const open = indexedDB.open('trek');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const all = open.result.transaction('trips').objectStore('trips').getAll();
          all.onerror = () => reject(all.error);
          all.onsuccess = () => {
            const row = (all.result as { id: string; key: string }[])[0]!;
            resolve({ id: row.id, key: row.key });
            open.result.close();
          };
        };
      }),
  );
  const onServer = async (hash: string) => (await fetch(`${SERVER}/api/trips/${ashaTrip.id}/files/${hash}`, { headers: { Authorization: `Bearer ${ashaTrip.key}` } })).status;
  expect(await onServer(ticketsHash)).toBe(200);

  // 4. Deleting asks first, and says what happens. Then the boarding pass is gone for Bala too, from
  // his phone's storage as well, and from the server. The passport stays with Asha.
  await tickets.click();
  const boarding = a.getByRole('dialog', { name: 'Flight tickets, Asha' });
  await boarding.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(boarding).toContainText("Delete it? It will be removed from the server and from everyone's phones when they next connect. This cannot be undone.");
  await boarding.getByRole('button', { name: 'Yes, delete it' }).click();
  await expect(filesOn(a, 'Flight tickets')).toHaveCount(0);
  await expect(ticketsForBala).toHaveCount(0, { timeout: 15_000 });
  await expect(passport).toBeVisible();
  await expect(filesOn(b, 'Passport')).toHaveCount(0);
  await expect.poll(() => balaHas(ticketsHash), { timeout: 20_000 }).toBe(false);
  await expect.poll(() => onServer(ticketsHash), { timeout: 10_000 }).toBe(404);

  // 5. A new boarding pass with two pages, shared with the group. Bala's phone fetches both.
  const sheet5 = await attach('Flight tickets', [
    { name: 'pass-out.png', mimeType: 'image/png', buffer: png(120, 80, [220, 140, 20]) },
    { name: 'pass-back.png', mimeType: 'image/png', buffer: png(120, 80, [120, 20, 160]) },
  ]);
  await sheet5.getByRole('radio', { name: 'The group' }).click();
  await sheet5.getByRole('button', { name: 'Save' }).click();
  await expect(sheet5).toBeHidden();
  await expect.poll(() => puts.length, { timeout: 15_000 }).toBe(3);
  const twoPages = puts.slice(1).map((url) => url.split('/').pop()!);
  const tickets2 = filesOn(a, 'Flight tickets').getByRole('button', { name: /The group/ });
  await expect(tickets2).toContainText('2 pages');
  for (const hash of twoPages) await expect.poll(() => balaHas(hash), { timeout: 20_000 }).toBe(true);

  // Taking a page off in the edit sheet asks first; "Keep it" keeps it.
  await tickets2.click();
  await a.getByRole('dialog', { name: 'Flight tickets, Asha' }).getByRole('button', { name: 'Edit', exact: true }).click();
  const edit = a.getByRole('dialog', { name: 'Edit file' });
  await expect(edit.getByRole('img')).toHaveCount(2);
  await edit.getByRole('button', { name: 'Remove page 2' }).click();
  await expect(edit.getByText('Remove this page?')).toBeVisible();
  await expect(edit.getByRole('img')).toHaveCount(2);
  await edit.getByRole('button', { name: 'Keep it', exact: true }).click();
  await expect(edit.getByText('Remove this page?')).toHaveCount(0);
  await expect(edit.getByRole('img')).toHaveCount(2);
  await edit.getByRole('button', { name: 'Remove page 2' }).click();
  await edit.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(edit.getByRole('img')).toHaveCount(1);
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(tickets2).not.toContainText('2 pages');
  // The page taken off is deleted from the server and from Bala's phone; the one kept stays.
  const ashaDocPages = () =>
    a.evaluate(
      () =>
        new Promise<string[]>((resolve, reject) => {
          const open = indexedDB.open('trek');
          open.onerror = () => reject(open.error);
          open.onsuccess = () => {
            const all = open.result.transaction('entities').objectStore('entities').getAll();
            all.onerror = () => reject(all.error);
            all.onsuccess = () => {
              const docs = (all.result as { type: string; deleted: boolean; fields: { files?: { hash: string }[] } }[]).filter((e) => e.type === 'doc' && !e.deleted);
              resolve(docs.flatMap((e) => (e.fields.files ?? []).map((f) => f.hash)));
              open.result.close();
            };
          };
        }),
    );
  const kept = (await ashaDocPages())[0]!;
  expect(twoPages).toContain(kept);
  const takenOff = twoPages.find((hash) => hash !== kept)!;
  await expect.poll(() => onServer(takenOff), { timeout: 10_000 }).toBe(404);
  await expect.poll(() => balaHas(takenOff), { timeout: 20_000 }).toBe(false);
  expect(await onServer(kept)).toBe(200);
  expect(await balaHas(kept)).toBe(true);

  // 6. Making it private asks first. "Keep sharing" leaves it shared.
  await tickets2.click();
  await a.getByRole('dialog', { name: 'Flight tickets, Asha' }).getByRole('button', { name: 'Edit', exact: true }).click();
  const edit2 = a.getByRole('dialog', { name: 'Edit file' });
  await edit2.getByRole('radio', { name: 'Only me' }).click();
  await edit2.getByRole('button', { name: 'Save' }).click();
  await expect(edit2).toContainText("Make it private? It will be removed from the server and from the others' phones when they next connect.");
  await edit2.getByRole('button', { name: 'Keep sharing' }).click();
  await expect(edit2.getByRole('radio', { name: 'The group' })).toBeChecked();
  await expect(edit2.getByText('Make it private?')).toHaveCount(0);
  await edit2.getByRole('radio', { name: 'Only me' }).click();
  await edit2.getByRole('button', { name: 'Save' }).click();
  await edit2.getByRole('button', { name: 'Make it private' }).click();
  await expect(edit2).toBeHidden();
  const privatePass = filesOn(a, 'Flight tickets').getByRole('button', { name: /Only me/ });
  await expect(privatePass).toBeVisible();
  // Gone for Bala (from the list and from his phone) and from the server...
  await expect(filesOn(b, 'Flight tickets')).toHaveCount(0, { timeout: 15_000 });
  await expect.poll(() => balaHas(kept), { timeout: 20_000 }).toBe(false);
  await expect.poll(() => onServer(kept), { timeout: 10_000 }).toBe(404);
  // ...while Asha still opens it with no connection: her phone keeps it, privately.
  await phoneA.route('**/api/**', (route) => route.abort());
  await privatePass.click();
  const privateView = a.getByRole('dialog', { name: 'Flight tickets, Asha' });
  await expect.poll(() => privateView.locator('img[alt="Flight tickets, Asha"]').evaluate((img: HTMLImageElement) => img.naturalWidth), { timeout: 15_000 }).toBeGreaterThan(0);
  await expect(privateView).toContainText('Only me');
  await privateView.getByRole('button', { name: 'Close', exact: true }).click();
  await phoneA.unroute('**/api/**');
  expect(puts).toHaveLength(3); // making it private sent nothing

  await phoneA.close();
  await phoneB.close();
});
