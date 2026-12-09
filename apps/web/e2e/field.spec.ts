/**
 * Problems found when the app was used by a real group on real phones. Each test here first
 * reproduced the fault, and now guards the fix.
 */
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import gifenc from 'gifenc';

const { applyPalette, GIFEncoder, quantize } = gifenc as unknown as typeof import('gifenc');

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
  if (process.env.DBG) {
    page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', m.text().slice(0, 600)));
    page.on('pageerror', (e) => console.log('PAGEERROR', e.message.slice(0, 600)));
  }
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

const noServer = async (phone: BrowserContext) => {
  await phone.route('**/api/**', (route) => route.abort());
  await phone.routeWebSocket(/\/api\//, (ws) => ws.close());
};

test('picked the wrong name: it can be undone without leaving; and leaving then joining again still works', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  await join_(phoneA, invite, 'Asha');
  const phoneB = await browser.newContext();
  const b = await phoneB.newPage();
  await b.goto(open(invite));

  // B taps Asha's name by mistake. The app asks before making this phone hers.
  await b.getByRole('button', { name: "I'm Asha" }).click();
  await expect(b.getByRole('heading', { name: 'Continue as Asha?' })).toBeVisible();
  await b.screenshot({ path: 'test-results/who-confirm.png' });
  await b.getByRole('button', { name: 'Yes, I am Asha' }).click();
  await b.getByRole('button', { name: 'Skip' }).click();
  await b.getByRole('navigation', { name: 'Main' }).waitFor();

  // Something is written under the wrong name, then B notices. More has a way back to the list.
  await b.goto('/talk');
  await b.getByLabel('Message', { exact: true }).fill('Oops, wrong person');
  await b.getByRole('button', { name: 'Send message' }).click();
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('button', { name: /Not Asha\? Choose who you are/ }).click();
  await b.getByRole('dialog').getByRole('button', { name: 'Choose again' }).click();
  await expect(b.getByRole('heading', { name: 'Who are you?' })).toBeVisible();
  await b.screenshot({ path: 'test-results/who-list.png' });

  // The harder road, which used to leave the phone stuck for good: leave the trip, join again, add yourself.
  await b.getByRole('button', { name: "I'm Asha" }).click();
  await b.getByRole('button', { name: 'Yes, I am Asha' }).click();
  await b.getByRole('navigation', { name: 'Main' }).waitFor();
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('button', { name: /^Leave this trip/ }).click();
  await b.getByRole('dialog').getByRole('button', { name: /^Leave/ }).click();
  await expect(b.getByRole('button', { name: 'Start a new trip instead' })).toBeVisible();
  await b.goto(open(invite));
  await b.getByRole('button', { name: "I'm new here" }).click();
  await b.getByLabel('Your name').fill('Bala');
  await b.getByRole('button', { name: 'Continue' }).click();
  await b.getByRole('button', { name: 'Skip' }).click();
  await b.getByRole('navigation', { name: 'Main' }).waitFor();
  // And what Bala writes now is saved and reaches the server.
  await b.goto('/talk');
  await b.getByLabel('Message', { exact: true }).fill('Now it is really me');
  await b.getByRole('button', { name: 'Send message' }).click();
  await expect(b.getByRole('button', { name: /Sync status/ })).not.toHaveAccessibleName(/waiting/, { timeout: 20_000 });
  await phoneA.close();
  await phoneB.close();
});

test('walkie-talkie: quick presses while the microphone is slow to open never leave it sending', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['microphone'] });
  const phoneB = await browser.newContext({ permissions: ['microphone'] });
  // As on an iPhone showing its "allow the microphone?" question: the microphone takes a while to open.
  await phoneA.addInitScript(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    const w = window as unknown as { __openMics: number };
    w.__openMics = 0;
    navigator.mediaDevices.getUserMedia = async (c) => {
      await new Promise((r) => setTimeout(r, 900));
      const stream = await real(c);
      w.__openMics += 1;
      for (const track of stream.getTracks()) {
        const stop = track.stop.bind(track);
        let stopped = false;
        track.stop = () => (stopped || ((stopped = true), (w.__openMics -= 1)), stop());
      }
      return stream;
    };
  });
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  for (const page of [a, b]) await page.goto('/walkie');
  await expect(a.getByText('Channel clear')).toBeVisible({ timeout: 15_000 });
  await expect(b.getByText('Channel clear')).toBeVisible({ timeout: 15_000 });
  const heard = async () => Number(await b.locator('[data-heard]').getAttribute('data-heard'));

  // Press, let go at once, press again and hold: two openings of the microphone overlap.
  await a.getByRole('button', { name: 'Hold to talk' }).hover();
  await a.mouse.down();
  await a.waitForTimeout(150);
  await a.mouse.up();
  await a.waitForTimeout(150);
  await a.mouse.down();
  await expect(a.getByText('You are on air')).toBeVisible({ timeout: 20_000 });
  await expect.poll(heard, { timeout: 10_000 }).toBeGreaterThan(3);
  await a.mouse.up();
  await expect(a.getByText('Channel clear')).toBeVisible({ timeout: 10_000 });

  // Once the button is up, nothing more is sent, and the channel is free for the other phone.
  await b.waitForTimeout(1500);
  const settled = await heard();
  await b.waitForTimeout(3000);
  expect(await heard()).toBe(settled);
  await expect(b.getByText('Channel clear')).toBeVisible({ timeout: 10_000 });
  // No microphone is left open on A.
  expect(await a.evaluate(() => (window as unknown as { __openMics?: number }).__openMics ?? 0)).toBe(0);
  await phoneA.close();
  await phoneB.close();
});

test('nearby by QR code: it still links when one phone hides its address and the reply is scanned slowly', async ({ browser }) => {
  test.setTimeout(180_000);
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['microphone'] });
  const phoneB = await browser.newContext({ permissions: ['microphone'] });
  // B cannot use the addresses in A's code: on a phone hotspot the stand-in names iPhones give out cannot be looked up.
  await phoneB.addInitScript(() => {
    const real = RTCPeerConnection.prototype.setRemoteDescription;
    RTCPeerConnection.prototype.setRemoteDescription = function (d: RTCSessionDescriptionInit) {
      return real.call(this, { type: d.type, sdp: (d.sdp ?? '').split('\r\n').filter((l) => !l.startsWith('a=candidate')).join('\r\n') });
    };
  });
  const a = await join_(phoneA, invite, 'Asha');
  await noServer(phoneA);
  const b = await join_(phoneB, invite, 'Bala');
  await noServer(phoneB);
  await a.goto('/nearby');
  await b.goto('/nearby');
  await a.getByRole('button', { name: 'Show my code' }).click();
  await a.getByText('Camera not reading it?').click();
  const first = await a.getByLabel('My code, as text').inputValue();
  await b.getByRole('button', { name: "Scan another phone's code" }).click();
  await b.getByText('Type the code instead').click();
  await b.getByLabel('First code').fill(first);
  await b.getByRole('button', { name: 'Use this code' }).click();
  await b.getByText('Camera not reading it?').click();
  const reply = await b.getByLabel('Reply code, as text').inputValue();
  // People are slow: the second scan happens well after the first.
  await a.waitForTimeout(45_000);
  await a.getByRole('button', { name: 'They scanned it. Scan their reply' }).click();
  await a.getByText('Type the code instead').click();
  await a.getByLabel('Reply code').fill(reply);
  await a.getByRole('button', { name: 'Use this code' }).click();
  await expect(a.getByRole('region', { name: 'Linked phones' })).toContainText('Bala', { timeout: 30_000 });
  await expect(b.getByRole('region', { name: 'Linked phones' })).toContainText('Asha', { timeout: 30_000 });
  await phoneA.close();
  await phoneB.close();
});

test('walkie-talkie on a line slower than speech: old sound is skipped, and the channel frees when the button is up', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['microphone'] });
  const phoneB = await browser.newContext({ permissions: ['microphone'] });
  // No direct link in this test: the sound has to go through the server.
  await phoneA.addInitScript(() => {
    delete (window as unknown as { RTCPeerConnection?: unknown }).RTCPeerConnection;
  });
  // A's connection carries sound at half the pace it is spoken: each piece waits its turn.
  await phoneA.routeWebSocket(/\/api\//, (ws) => {
    const server = ws.connectToServer();
    const waiting: (string | Buffer)[] = [];
    const pump = setInterval(() => {
      const next = waiting.shift();
      if (next !== undefined) server.send(next);
    }, 90);
    ws.onMessage((message) => (typeof message === 'string' ? server.send(message) : waiting.push(message)));
    ws.onClose(() => (clearInterval(pump), server.close()));
  });
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  for (const page of [a, b]) await page.goto('/walkie');
  await expect(a.getByText('Channel clear')).toBeVisible({ timeout: 15_000 });
  await expect(b.getByText('Channel clear')).toBeVisible({ timeout: 15_000 });
  // A steady voice, so every piece is sent (the test microphone only beeps now and then).
  await a.evaluate(() => {
    const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async () => {
      await real({ audio: true });
      const ctx = new AudioContext();
      const tone = ctx.createOscillator();
      const out = ctx.createMediaStreamDestination();
      tone.connect(out);
      tone.start();
      return out.stream;
    };
  });
  const heard = async () => Number(await b.locator('[data-heard]').getAttribute('data-heard'));

  await a.getByRole('button', { name: 'Hold to talk' }).hover();
  await a.mouse.down();
  await expect(a.getByText('You are on air')).toBeVisible({ timeout: 20_000 });
  await expect(b.getByText('Asha is talking')).toBeVisible({ timeout: 10_000 });
  await a.waitForTimeout(9000);
  await a.mouse.up();
  await expect(a.getByText('Channel clear')).toBeVisible({ timeout: 10_000 });

  // Nine seconds were spoken and half of it is still on its way. None of that is played late:
  // B's channel is free within moments, and stays free while the leftovers trickle in.
  await expect(b.getByText('Channel clear')).toBeVisible({ timeout: 4000 });
  const settled = await heard();
  await b.waitForTimeout(5000);
  expect(await heard()).toBe(settled);
  await expect(b.getByText('Channel clear')).toBeVisible();
  await phoneA.close();
  await phoneB.close();
});

test('linked phones, one with internet: the other\'s changes reach the server through it, and it stops showing them as waiting', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['microphone'] });
  const phoneB = await browser.newContext({ permissions: ['microphone'] });
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  await a.goto('/nearby');
  await b.goto('/nearby');
  await expect(a.getByRole('region', { name: 'Linked phones' })).toContainText('Bala', { timeout: 30_000 });
  await expect(b.getByRole('region', { name: 'Linked phones' })).toContainText('Asha', { timeout: 30_000 });

  // B loses the internet (still on the shared hotspot). A keeps it, on mobile data.
  await noServer(phoneB);
  await b.evaluate(() => window.dispatchEvent(new Event('offline')));
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('link', { name: /Group chat Messages/ }).click();
  await b.getByLabel('Message', { exact: true }).fill('Sent with no internet of my own');
  await b.getByRole('button', { name: 'Send message' }).click();
  await expect(b.getByRole('button', { name: /Sync status/ })).toHaveAccessibleName(/waiting/);

  // It reaches A directly, A passes it to the server, and B is told so: nothing is left "waiting" on B.
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('link', { name: /Group chat Messages/ }).click();
  await expect(a.getByText('Sent with no internet of my own')).toBeVisible({ timeout: 15_000 });
  await expect(b.getByRole('button', { name: /Sync status/ })).not.toHaveAccessibleName(/waiting/, { timeout: 30_000 });

  // And it really is on the server: a third phone that joins now, over the internet alone, sees it.
  const phoneC = await browser.newContext();
  const c = await join_(phoneC, invite, 'Chitra');
  await c.goto('/talk');
  await expect(c.getByText('Sent with no internet of my own')).toBeVisible({ timeout: 20_000 });
  for (const phone of [phoneA, phoneB, phoneC]) await phone.close();
});

test('the diary of faults: kept on the phone, sent when nothing else is waiting, and readable only by the owner', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext();
  const page = await join_(phone, invite, 'Asha');
  // Something goes wrong in the app.
  await page.evaluate(() => void Promise.reject(new Error('a fault for the diary')));
  await expect(page.getByRole('button', { name: /Sync status/ })).not.toHaveAccessibleName(/waiting/, { timeout: 20_000 });
  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('button', { name: /Report a problem/ }).click();
  // No form to fill in: tap what it was about (or nothing) and send.
  await page.getByRole('button', { name: 'Walkie-talkie', exact: true }).click();
  await page.screenshot({ path: 'test-results/report-sheet.png' });
  await page.getByRole('button', { name: 'Send report' }).click();
  await expect(page.getByText('Report sent. Thank you.')).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: 'test-results/report-problem.png', fullPage: true });

  const [, trip, key] = /#t=([^&]+)&k=(.+)$/.exec(invite)!;
  const read = (creator: string) => fetch(`${SERVER}/api/trips/${trip}/diary`, { headers: { Authorization: `Bearer ${key}`, 'X-Creator-Key': creator } });
  expect((await read('not-the-owner')).status).toBe(403);
  const body = (await (await read(process.env.CREATOR_KEY ?? 'dev-creator-key')).json()) as { pieces: { lines: { area: string; event: string; data?: Record<string, unknown> }[] }[] };
  const lines = body.pieces.flatMap((p) => p.lines);
  expect(lines.some((l) => l.area === 'app' && l.event === 'opened')).toBe(true);
  expect(lines.some((l) => l.event === 'unhandled-promise' && String(l.data?.message).includes('a fault for the diary'))).toBe(true);
  expect(lines.some((l) => l.event === 'reported-a-problem' && l.data?.about === 'Walkie-talkie')).toBe(true);
  // Nothing anyone wrote is in it.
  expect(JSON.stringify(body)).not.toContain('Asha');
  await phone.close();
});

test('a phone just opened and not yet touched cannot play sound: it says who is talking and asks for one tap', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['microphone'] });
  const phoneB = await browser.newContext({ permissions: ['microphone'] });
  // As on an iPhone: no sound until the screen has been touched since the app was opened.
  await phoneB.addInitScript(() => {
    let touched = false;
    document.addEventListener('pointerdown', () => (touched = true), { capture: true });
    Object.defineProperty(AudioContext.prototype, 'state', { configurable: true, get: () => (touched ? 'running' : 'suspended') });
  });
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  await a.goto('/walkie');
  // B opens the app afresh and touches nothing.
  await b.reload();
  await b.getByRole('navigation', { name: 'Main' }).waitFor();
  await expect(a.getByText('Channel clear')).toBeVisible({ timeout: 15_000 });
  await a.getByRole('button', { name: 'Hold to talk' }).hover();
  await a.mouse.down();
  await expect(a.getByText('You are on air')).toBeVisible({ timeout: 20_000 });
  const bar = b.getByRole('alert').filter({ hasText: 'Asha is talking. Tap here to hear.' });
  await expect(bar).toBeVisible({ timeout: 10_000 });
  await b.screenshot({ path: 'test-results/tap-to-hear.png' });
  await bar.click();
  await expect(bar).toBeHidden({ timeout: 5000 });
  await a.mouse.up();
  await phoneA.close();
  await phoneB.close();
});

test('walkie-talkie, phones side by side: a talker who hears their own echo has the close phone turn its speaker right down, and it is remembered', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['microphone'] });
  const phoneB = await browser.newContext({ permissions: ['microphone'] });
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  for (const page of [a, b]) await page.goto('/walkie');
  await expect(a.getByText('Channel clear')).toBeVisible({ timeout: 15_000 });
  await expect(b.getByText('Channel clear')).toBeVisible({ timeout: 15_000 });
  const talk = a.getByRole('button', { name: 'Hold to talk' });
  await talk.hover();
  await a.mouse.down();
  await expect(a.getByText('You are on air')).toBeVisible({ timeout: 20_000 });
  // A's phone hears its own voice coming back. (Recognising that is tested on recorded speech; here, what happens next.)
  await a.evaluate(() => ((window as unknown as { __trekEchoHeard: boolean }).__trekEchoHeard = true));
  await expect(a.getByText(/Their speaker was turned right down/)).toBeVisible({ timeout: 15_000 });
  await a.screenshot({ path: 'test-results/echo-talker.png' });
  await a.mouse.up();
  await expect(b.getByText(/Your speaker is turned right down/)).toBeVisible({ timeout: 10_000 });
  await b.screenshot({ path: 'test-results/echo-listener.png' });

  // The next press says so from the start, before any ringing.
  await expect(a.getByText('Channel clear')).toBeVisible({ timeout: 10_000 });
  await a.mouse.down();
  await expect(a.getByText(/Their speaker was turned right down/)).toBeVisible({ timeout: 3000 });
  await a.mouse.up();

  // B is not that close after all and wants to hear: one button, and it stays up when A asks again.
  await b.getByRole('button', { name: 'Turn it back up' }).click();
  await expect(b.getByText(/Your speaker is turned right down/)).toBeHidden();
  await expect(a.getByText('Channel clear')).toBeVisible({ timeout: 10_000 });
  await a.mouse.down();
  await expect(a.getByText('You are on air')).toBeVisible({ timeout: 20_000 });
  await b.waitForTimeout(1500);
  await expect(b.getByText(/Your speaker is turned right down/)).toBeHidden();
  await a.mouse.up();

  // And by hand, which always works: B turns its own speaker down, and up again.
  await b.getByRole('button', { name: /Turn my speaker down/ }).click();
  await expect(b.getByText(/Your speaker is turned right down/)).toBeVisible();
  await b.getByRole('button', { name: 'Turn it back up' }).click();
  await expect(b.getByRole('button', { name: /Turn my speaker down/ })).toBeVisible();
  await phoneA.close();
  await phoneB.close();
});

test('More is short and in order; settings and permissions have their own pages; quick actions are grouped', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext({ permissions: ['microphone', 'camera', 'geolocation'], geolocation: { latitude: 28.41, longitude: 83.82 } });
  const page = await join_(phone, invite, 'Asha');
  await page.getByRole('link', { name: 'More' }).click();
  for (const heading of ['You', 'Group', 'Talk', 'Trip tools', 'Your trips', 'App']) await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/more-page.png', fullPage: true });

  await page.getByRole('link', { name: /^Settings/ }).click();
  await expect(page.getByRole('heading', { name: 'Appearance' })).toBeVisible();
  await expect(page.getByText('Mute sounds')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export trip' })).toBeVisible();
  await page.screenshot({ path: 'test-results/settings-page.png', fullPage: true });

  // Permissions: each can be asked for by hand, and says what the phone answered.
  await page.goto('/permissions');
  const row = (name: string) => page.getByRole('listitem').filter({ hasText: name }).first();
  await row('Microphone').getByRole('button').click();
  await expect(row('Microphone').getByText('Allowed')).toBeVisible({ timeout: 10_000 });
  await row('Location').getByRole('button').click();
  await expect(row('Location').getByText(/Found you/)).toBeVisible({ timeout: 20_000 });
  await row('Sound').getByRole('button', { name: 'Play a test beep' }).click();
  await expect(row('Sound').getByText(/Did you hear a beep/)).toBeVisible();
  await expect(page.getByText(/Only the phone itself can block or unblock these/)).toBeVisible();
  await page.screenshot({ path: 'test-results/permissions-page.png', fullPage: true });

  await page.goto('/');
  await page.getByRole('button', { name: 'Quick actions' }).click();
  for (const group of ['Talk to the group', 'Add to the trip', 'When there is no signal']) await expect(page.getByRole('region', { name: group })).toBeVisible();
  await page.screenshot({ path: 'test-results/quick-actions.png' });
  await page.getByRole('button', { name: 'Expense' }).click();
  await expect(page.getByLabel(/Amount in/)).toBeVisible();
  await phone.close();
});

test('an iPhone Home Screen app whose location is refused is told where the switch really is: under Safari, not the browser that added it', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' });
  await phone.addInitScript(() => Object.defineProperty(navigator, 'standalone', { get: () => true }));
  const page = await join_(phone, invite, 'Asha');
  await page.goto('/permissions');
  const row = page.getByRole('listitem').filter({ hasText: 'For your dot on the map' }).first();
  await row.getByRole('button', { name: 'Ask for it now' }).click();
  await expect(row.getByText('Blocked', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(row.getByText('Safari Websites')).toBeVisible();
  await expect(row.getByText(/The Chrome entry does not count/)).toBeVisible();
  await expect(row.getByText('Reset Location & Privacy')).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/permissions-iphone-location-blocked.png' });
  await phone.close();
});

test('pictures: a few drawings first, the rest and every flag behind one tile, or a photo of your own', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const phoneB = await browser.newContext();
  const b = await phoneB.newPage();
  await b.goto(open(invite));
  await b.getByRole('button', { name: "I'm new here" }).click();
  await b.getByLabel('Your name').fill('Bala');
  // Twelve tiles to start with: ten drawings, the photo tile and the one that opens the rest.
  await expect(b.getByRole('radiogroup', { name: 'Picture' }).getByRole('radio')).toHaveCount(11);
  await b.screenshot({ path: 'test-results/pictures-first.png' });
  await b.getByRole('button', { name: /^\+\d+$/ }).click();
  await expect(b.getByRole('radio', { name: 'Panda' })).toBeVisible();
  await b.screenshot({ path: 'test-results/pictures-more.png', fullPage: true });
  await b.getByRole('tab', { name: /Flags/ }).click();
  await b.getByLabel('Find a country').fill('nep');
  await b.screenshot({ path: 'test-results/pictures-flags.png', fullPage: true });
  await b.getByRole('radio', { name: 'Flag of Nepal' }).click();
  await b.getByRole('button', { name: 'Continue' }).click();
  await b.getByRole('button', { name: 'Skip' }).click();
  await b.getByRole('navigation', { name: 'Main' }).waitFor();

  // Then a photo instead, from the profile. The others see it.
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('button', { name: 'Your name, picture and emergency details' }).click();
  await b.locator('input[type=file][accept="image/*"]').setInputFiles(join(ROOT, 'apps/web/public/icon-192.png'));
  await expect(b.getByRole('radio', { name: /Your photo/ })).toBeChecked();
  await b.getByRole('button', { name: 'Save details' }).click();
  await a.getByRole('link', { name: 'More' }).click();
  await expect(a.getByRole('listitem').filter({ hasText: 'Bala' }).locator('svg image')).toHaveCount(1, { timeout: 20_000 });
  await a.screenshot({ path: 'test-results/pictures-photo.png' });
  await phoneA.close();
  await phoneB.close();
});

test('a trip with no last day: it runs up to today, is never "done", and says so', async ({ browser }) => {
  const phone = await browser.newContext();
  const page = await phone.newPage();
  await page.goto('/?now=2026-12-07T09:00');
  await page.getByRole('button', { name: 'Start a new trip instead' }).click();
  await page.getByLabel('Trip name').fill('Test group');
  await page.getByLabel('First day').fill('2026-11-20');
  await page.getByRole('switch', { name: /No last day/ }).click();
  await expect(page.getByLabel('Last day')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/no-end-create.png' });
  await page.getByLabel('Creator key').fill(process.env.CREATOR_KEY ?? 'dev-creator-key');
  await page.getByRole('button', { name: 'Create trip' }).click();
  await page.getByLabel('Your name').fill('Asha');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  await expect(page.getByText('Day 18', { exact: true })).toBeVisible();
  await expect(page.getByText(/is done/)).toHaveCount(0);
  await page.getByRole('link', { name: 'Plan' }).click();
  await expect(page.getByText(/^Day 18$/).first()).toBeVisible();
  await page.getByRole('link', { name: 'More' }).click();
  await expect(page.getByText(/From 20 Nov, no last day/)).toBeVisible();
  await phone.close();
});

test('trip name and dates can be changed; who was last seen (and their battery) is shown; a meeting point reaches everyone', async ({ browser }) => {
  test.setTimeout(300_000); // the offline map is downloaded on the way
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 28.41, longitude: 83.82 } });
  // B's phone says how much battery it has (as Android phones do).
  const phoneB = await browser.newContext();
  await phoneB.addInitScript(() => {
    (navigator as unknown as { getBattery: () => Promise<unknown> }).getBattery = async () => ({ level: 0.12, charging: false, addEventListener: () => undefined, removeEventListener: () => undefined });
  });
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');

  // The trip is renamed and made a day longer, for everyone.
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('button', { name: /Change this trip's name or dates/ }).click();
  await a.getByRole('textbox', { name: 'Trip name' }).fill('ABC, the long way');
  await a.getByLabel('Last day').fill('2026-12-21');
  await a.screenshot({ path: 'test-results/trip-edit.png' });
  await a.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(a.getByText('ABC, the long way').first()).toBeVisible();
  await expect(a.getByText(/4 Dec to 21 Dec/)).toBeVisible();
  await b.getByRole('link', { name: 'More' }).click();
  await expect(b.getByText(/4 Dec to 21 Dec/)).toBeVisible({ timeout: 20_000 });

  // A sees that B is connected, and how low B's battery is.
  await expect(a.getByRole('button', { name: /Bala\. Connected now · battery 12%/ })).toBeVisible({ timeout: 20_000 });
  // B closes the app: A then sees when B was last seen, still with the battery level.
  await phoneB.close();
  await expect(a.getByRole('button', { name: /Bala\. Last seen .* · battery 12%/ })).toBeVisible({ timeout: 30_000 });
  await a.screenshot({ path: 'test-results/last-seen.png' });

  // A sets a meeting point. It shows on A's Today, and a third phone joining later gets it too.
  await a.goto('/map');
  await a.getByRole('button', { name: /Download the map/ }).click();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Set a meeting point' }).click();
  await a.getByRole('button', { name: 'Meet here', exact: true }).click();
  const card = a.getByRole('region', { name: 'Meeting point' });
  await expect(card).toContainText('Set by you');
  await expect(a.getByRole('button', { name: 'Meeting point, on the map' })).toBeVisible();
  await a.screenshot({ path: 'test-results/meet-map.png' });
  await a.goto('/');
  await expect(a.getByRole('link', { name: /Meeting point set/ })).toContainText('By you');
  await a.screenshot({ path: 'test-results/meet-today.png' });

  const phoneC = await browser.newContext();
  const c = await join_(phoneC, invite, 'Chitra');
  await expect(c.getByRole('link', { name: /Meeting point set/ })).toContainText('By Asha', { timeout: 20_000 });
  // It is in the chat as well, which is what notifies phones that have the app closed.
  await c.goto('/talk');
  await expect(c.getByText('Meet here').first()).toBeVisible({ timeout: 20_000 });
  await expect(c.getByText('No longer the meeting point')).toHaveCount(0);

  // Anyone can remove it, for everyone.
  await a.getByRole('link', { name: /Meeting point set/ }).click();
  await a.locator('canvas').waitFor({ timeout: 60_000 });
  await a.getByRole('region', { name: 'Meeting point' }).getByRole('button', { name: 'Remove the meeting point' }).click();
  await c.goto('/');
  await expect(c.getByRole('link', { name: /Meeting point set/ })).toHaveCount(0, { timeout: 20_000 });
  // The chat says so too (which is what notifies a phone with the app closed), and the old message is marked.
  await c.goto('/talk');
  await expect(c.getByText('Meeting point removed')).toBeVisible({ timeout: 20_000 });
  // The old one is tagged, and can still be opened on the map: where the group was heading is worth knowing.
  const old = c.getByRole('listitem').filter({ hasText: 'No longer the meeting point' });
  await expect(old).toBeVisible();
  await expect(old.getByRole('button', { name: /map/i }).or(old.getByRole('link', { name: /map/i })).first()).toBeVisible();
  await c.screenshot({ path: 'test-results/meet-removed.png' });
  await phoneA.close();
  await phoneC.close();
});

test('money: owed in red, any currency for viewing, the rate in an expense, your own payments only, a budget by line, and a summary for an AI', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const phoneB = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const phoneC = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  await join_(phoneC, invite, 'Chitra');
  const sheetA = a.getByRole('dialog');
  const sheetB = b.getByRole('dialog');

  // A budget, in Nepali rupees, line by line. The old "a day on the trail" question is gone from it.
  await a.getByRole('link', { name: 'Money' }).click();
  await expect(a.getByRole('button', { name: /^Chitra/ })).toBeVisible({ timeout: 15_000 });
  await a.getByRole('tab', { name: 'Budget' }).click();
  await a.getByRole('button', { name: 'Set a budget' }).click();
  await sheetA.getByRole('radio', { name: 'NPR' }).click();
  await sheetA.getByLabel('Budget line 1: what for').fill('Trekking');
  await sheetA.getByLabel('Budget line 1: amount for one person').fill('16000');
  await sheetA.getByRole('button', { name: 'Add another line' }).click();
  await sheetA.getByLabel('Budget line 2: what for').fill('Bungee jumping');
  await sheetA.getByLabel('Budget line 2: amount for one person').fill('8000');
  await expect(sheetA.getByText(/24,000 NPR for one person, 72,000 NPR for the 3 of you/)).toBeVisible();
  await expect(sheetA.getByText(/day on the trail/)).toHaveCount(0);
  await a.screenshot({ path: 'test-results/budget-editor.png' });
  await sheetA.getByRole('button', { name: 'Save budget' }).click();
  await expect(sheetA).toBeHidden();
  // Cash to carry is offered, explained, and closed until asked for.
  await expect(a.getByText('Going somewhere with no cash machines? (optional)')).toBeVisible();
  await expect(a.getByRole('button', { name: 'Work out cash to carry' })).toBeHidden();

  // Asha pays 3,000 NPR for the three of them, counted towards Trekking.
  await a.getByRole('tab', { name: 'Expenses' }).click();
  await a.getByRole('button', { name: 'Add expense' }).click();
  await sheetA.getByLabel('Description').fill('Permits');
  await sheetA.getByLabel(/Amount in/).fill('3000');
  await sheetA.getByLabel('Counts towards').click();
  await sheetA.getByRole('option', { name: 'Trekking' }).click();
  await a.screenshot({ path: 'test-results/expense-counts-towards.png' });
  await sheetA.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(a.getByRole('main').getByText('Permits')).toBeVisible();

  // Bala owes: in red, and in whichever currency he chooses to look at. 1,000 NPR is 625 INR.
  await b.getByRole('link', { name: 'Money' }).click();
  await expect(b.getByText('Overall, you owe')).toBeVisible({ timeout: 20_000 });
  const owed = b.locator('.money-summary .display').first();
  await expect(owed).toHaveText('625 INR');
  await expect(owed).toHaveClass(/text-danger/);
  await b.getByRole('radio', { name: 'NPR', exact: true }).click();
  await expect(owed).toHaveText('1,000 NPR');
  await expect(b.getByText(/At today's rate, 1 INR = 1.6 NPR/)).toBeVisible();
  await b.screenshot({ path: 'test-results/money-npr.png' });
  await b.getByRole('radio', { name: 'INR', exact: true }).click();
  await expect(owed).toHaveText('625 INR');

  // The expense says what it was added in, at which rate, and what that makes.
  await b.getByRole('main').getByText('Permits').click();
  const rate = sheetB.getByLabel('Currency and rate');
  await expect(rate).toContainText('Added in3,000 NPR');
  await expect(rate).toContainText('1 INR = 1.6 NPR');
  await expect(rate).toContainText('That makes, in INR1,875 INR');
  await expect(rate).toContainText('Counts towardsTrekking');
  await expect(sheetB.getByText('owe 1,000 NPR')).toBeVisible();
  await b.screenshot({ path: 'test-results/expense-detail.png' });

  // One tap copies everything an AI needs to check this expense: how the app works, then the figures.
  await sheetB.getByRole('button', { name: /Copy for AI/ }).click();
  const brief = await b.evaluate(() => navigator.clipboard.readText());
  expect(brief).toContain('I am Bala.');
  expect(brief).toContain('HOW THIS APP WORKS');
  expect(brief).toContain('A kitty is shared cash for the whole group');
  expect(brief).toContain('"Permits"');
  expect(brief).toContain('3,000 NPR = 1,875 INR at 1 INR = 1.6 NPR');
  expect(brief).toContain('counts towards budget item "Trekking"');
  expect(brief).toContain('Bala 1,000 NPR');
  await b.keyboard.press('Escape');

  // Settling up: Bala can record what he pays Asha. Nothing between two other people is offered.
  await b.getByRole('button', { name: 'Settle up' }).click();
  await expect(sheetB.getByText('Between the others')).toHaveCount(0);
  await expect(sheetB.getByText(/A payment between two other people is theirs to record/)).toBeVisible();
  await sheetB.getByRole('button', { name: /^Asha/ }).click();
  await expect(sheetB.getByRole('radio', { name: 'I paid someone' })).toBeChecked();
  await expect(sheetB.getByLabel('Who you paid')).toContainText('Asha');
  await expect(sheetB.getByLabel('Who paid')).toHaveCount(0);
  await b.screenshot({ path: 'test-results/settle-mine.png' });
  await sheetB.getByRole('button', { name: 'Record payment' }).click();
  await expect(b.getByRole('button', { name: /Asha.*settled up/ })).toBeVisible();

  // The budget, line by line, with Bala's own share against the amount for one person.
  await b.getByRole('tab', { name: 'Budget' }).click();
  const trekking = b.getByRole('listitem').filter({ hasText: 'Trekking' });
  await expect(trekking).toContainText('625 INR of 10,000 INR');
  await expect(trekking).toContainText('All 3: 1,875 INR of 30,000 INR');
  await expect(b.getByRole('listitem').filter({ hasText: 'Bungee jumping' })).toContainText('0 INR of 5,000 INR');
  await b.screenshot({ path: 'test-results/budget-lines.png', fullPage: true });

  // The whole picture for an AI, from one place.
  await b.getByRole('button', { name: 'Check with AI' }).click();
  await sheetB.getByRole('button', { name: /Everything/ }).click();
  const all = await b.evaluate(() => navigator.clipboard.readText());
  for (const part of ['BALANCES NOW', 'EVERY EXPENSE (1)', 'THE KITTY', 'THE BUDGET (planned in NPR', 'Trekking: planned 10,000 INR per person', 'Bala paid Asha 625 INR']) expect(all).toContain(part);
  await b.screenshot({ path: 'test-results/ai-sheet.png' });
  for (const phone of [phoneA, phoneB, phoneC]) await phone.close();
});

test('plan notes: a photo, a tappable number and a link with its title; made by hand, from the clipboard, or shared from another app', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const phoneB = await browser.newContext();
  // The page behind a link is read by the server; here its answer is fixed, so the test does not depend on the internet.
  await phoneA.route('**/link-preview', (route) => route.fulfill({ json: { title: 'Jeeps from Pokhara to Jhinu', site: 'Example Travel' } }));
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  const sheet = a.getByRole('dialog');

  // By hand: a note on the 10th with a number, a link and a photo.
  await a.getByRole('link', { name: 'Plan' }).click();
  const day = a.locator('#day-2026-12-10');
  await day.scrollIntoViewIfNeeded();
  await day.getByRole('button', { name: 'Add to this day' }).click();
  await sheet.getByRole('radio', { name: 'Note' }).click();
  // A note has no times, altitude or "how sure is it".
  await expect(sheet.getByLabel('Starts')).toHaveCount(0);
  await expect(sheet.getByLabel('Altitude there, in metres')).toHaveCount(0);
  await sheet.getByLabel('Title').fill('Jeep driver');
  await sheet.getByLabel('Notes').fill('Ram, call 98510 12345 the evening before.');
  await sheet.getByLabel('Choose a photo for this plan').setInputFiles(join(ROOT, 'apps/web/public/icon-192.png'));
  await expect(sheet.getByRole('img', { name: 'Photo kept with this plan' })).toBeVisible({ timeout: 10_000 });
  await sheet.getByLabel('Web address to add').fill('example.com/jeeps');
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(sheet.getByRole('link', { name: /Jeeps from Pokhara to Jhinu.*Example Travel/ })).toBeVisible();
  await a.screenshot({ path: 'test-results/note-editor.png', fullPage: true });
  await sheet.getByRole('button', { name: 'Add to plan' }).click();
  await expect(sheet).toBeHidden();

  // B gets all of it: the number can be called, the link opens, the photo is there.
  await b.getByRole('link', { name: 'Plan' }).click();
  const theirs = b.locator('#day-2026-12-10');
  await theirs.scrollIntoViewIfNeeded();
  await theirs.getByText('Jeep driver').click();
  await expect(theirs.getByRole('link', { name: '98510 12345' })).toHaveAttribute('href', 'tel:9851012345', { timeout: 20_000 });
  await expect(theirs.getByRole('link', { name: /Jeeps from Pokhara to Jhinu/ })).toHaveAttribute('href', 'https://example.com/jeeps');
  await expect(theirs.getByRole('img', { name: 'Photo kept with this plan' })).toBeVisible({ timeout: 30_000 });
  await b.screenshot({ path: 'test-results/note-in-plan.png' });

  // From the clipboard: the note opens on the first tap, and one button inside it brings in what was copied.
  // The link is taken out of the text and kept as a link; the first line becomes the title.
  await a.evaluate(() => navigator.clipboard.writeText('Lodge at Bamboo\nRoom for three, pay on arrival.\nhttps://example.com/booking/123'));
  const eleventh = a.locator('#day-2026-12-11');
  await eleventh.scrollIntoViewIfNeeded();
  await eleventh.getByRole('button', { name: 'Add a note to this day' }).click();
  await expect(sheet.getByRole('radio', { name: 'Note' })).toBeChecked();
  await expect(sheet.getByLabel('Day')).toContainText('Fri 11 Dec');
  await a.screenshot({ path: 'test-results/note-new.png' });
  await sheet.getByRole('button', { name: 'Paste what I copied' }).click();
  await expect(sheet.getByLabel('Title')).toHaveValue('Lodge at Bamboo');
  await expect(sheet.getByLabel('Notes')).toHaveValue('Room for three, pay on arrival.');
  await expect(sheet.getByRole('link', { name: /Jeeps from Pokhara to Jhinu/ })).toHaveAttribute('href', 'https://example.com/booking/123');
  await sheet.getByRole('button', { name: 'Add to plan' }).click();
  await expect(eleventh.getByText('Lodge at Bamboo').first()).toBeVisible();

  // From another app's Share menu (Android): it opens as a note, with the day still to choose.
  await a.goto('/share?title=Paragliding%20in%20Pokhara&text=Morning%20slots%20only&url=https%3A%2F%2Fexample.com%2Ffly');
  await expect(a).toHaveURL(/\/plan$/);
  await expect(sheet.getByLabel('Title')).toHaveValue('Paragliding in Pokhara');
  await expect(sheet.getByLabel('Notes')).toHaveValue('Morning slots only');
  await expect(sheet.getByRole('link', { name: /Jeeps from Pokhara to Jhinu/ })).toHaveAttribute('href', 'https://example.com/fly');
  await a.screenshot({ path: 'test-results/note-shared.png' });
  await phoneA.close();
  await phoneB.close();
});

test('adding to the plan is short: a few fields first, the rest behind "More details"', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext();
  const page = await join_(phone, invite, 'Asha');
  await page.getByRole('link', { name: 'Plan' }).click();
  const day = page.locator('#day-2026-12-16');
  await day.scrollIntoViewIfNeeded();
  await day.getByRole('button', { name: 'Add to this day' }).click();
  const sheet = page.getByRole('dialog');
  // What it is, where, which day, and a note. Nothing else until asked for.
  for (const label of ['What', 'Where', 'Day', 'Notes']) await expect(sheet.getByLabel(label, { exact: true })).toBeVisible();
  for (const label of ['Starts', 'Booking reference', 'Altitude there, in metres', 'New to-do']) await expect(sheet.getByLabel(label)).toHaveCount(0);
  await page.screenshot({ path: 'test-results/plan-add-short.png' });
  await sheet.getByLabel('What', { exact: true }).fill('Hot spring soak');
  await sheet.getByRole('button', { name: /More details/ }).click();
  await sheet.getByLabel('Starts').fill('10:30');
  await sheet.getByLabel('Booking reference').fill('BJ-7781');
  await sheet.getByRole('button', { name: 'Add to plan' }).click();
  await day.getByRole('button', { name: 'Hot spring soak', exact: true }).click();
  await expect(day.getByText(/Booking BJ-7781/)).toBeVisible();
  // Editing shows everything at once.
  await day.getByRole('button', { name: 'Edit Hot spring soak' }).click();
  await expect(sheet.getByLabel('Booking reference')).toHaveValue('BJ-7781');
  await phone.close();
});

test('a trip years long lists the days around today and the days with plans, not every day', async ({ browser }) => {
  const phone = await browser.newContext();
  const page = await phone.newPage();
  await page.goto('/?now=2026-12-07T09:00');
  await page.getByRole('button', { name: 'Start a new trip instead' }).click();
  await page.getByLabel('Trip name').fill('Four years');
  await page.getByLabel('First day').fill('2026-11-27');
  await page.getByLabel('Last day').fill('2030-12-31');
  await page.getByLabel('Creator key').fill(process.env.CREATOR_KEY ?? 'dev-creator-key');
  await page.getByRole('button', { name: 'Create trip' }).click();
  await page.getByLabel('Your name').fill('Asha');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  await page.getByRole('link', { name: 'Plan' }).click();
  // 1,496 days in all; a week back and about six weeks ahead are listed.
  const days = page.locator('section[data-day]');
  await expect(page.locator('#day-2026-12-07')).toBeVisible();
  expect(await days.count()).toBeLessThan(70);
  await expect(page.getByText(/Day 11 of 1,?496/)).toBeVisible();
  await page.getByRole('button', { name: 'Show 60 more days' }).click();
  expect(await days.count()).toBeGreaterThan(100);

  // A plan far ahead is added by its date, and that day is then listed too.
  await page.locator('#day-2026-12-07').getByRole('button', { name: 'Add to this day' }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('What', { exact: true }).fill('Reunion trek');
  await sheet.getByLabel('Day').fill('2030-06-15');
  await sheet.getByRole('button', { name: 'Add to plan' }).click();
  await expect(page.locator('#day-2030-06-15').getByText('Reunion trek')).toBeAttached();
  await phone.close();
});

test('dropdowns are the app\'s own: searchable on a phone, and a place that is not in the list can still be used', async ({ browser }) => {
  const invite = freshTrip();
  const phone = await browser.newContext();
  const page = await join_(phone, invite, 'Asha');
  const sheet = page.getByRole('dialog');
  // No phone-style dropdown is left anywhere in these forms.
  await page.getByRole('link', { name: 'Plan' }).click();
  const day = page.locator('#day-2026-12-16');
  await day.scrollIntoViewIfNeeded();
  await day.getByRole('button', { name: 'Add to this day' }).click();
  await expect(sheet.locator('select')).toHaveCount(0);

  // Where: typing searches the known places...
  await sheet.getByLabel('What', { exact: true }).fill('Lakeside walk');
  await sheet.getByLabel('Where').fill('pokh');
  await expect(sheet.getByRole('listbox', { name: 'Places' }).getByRole('option').first()).toContainText(/Pokh/i);
  await page.screenshot({ path: 'test-results/picker-places.png' });
  // ...and somewhere the list has never heard of is taken as typed.
  await sheet.getByLabel('Where').fill('Aunty\'s tea stall');
  await expect(sheet.getByText(/“Aunty's tea stall” will be used just as you typed it/)).toBeVisible();

  // Day: a searchable list instead of a wheel of dates.
  await sheet.getByLabel('Day').click();
  await sheet.getByLabel('Search: Days').fill('18 dec');
  await expect(sheet.getByRole('listbox', { name: 'Days' }).getByRole('option')).toHaveCount(1);
  await page.screenshot({ path: 'test-results/picker-days.png' });
  await sheet.getByRole('option', { name: /Fri 18 Dec/ }).click();
  await expect(sheet.getByLabel('Day')).toContainText('Fri 18 Dec');
  await sheet.getByRole('button', { name: 'Add to plan' }).click();
  const eighteenth = page.locator('#day-2026-12-18');
  await eighteenth.getByRole('button', { name: 'Lakeside walk', exact: true }).click();
  await eighteenth.getByRole('button', { name: 'Edit Lakeside walk' }).click();
  await expect(sheet.getByLabel('Where')).toHaveValue("Aunty's tea stall");
  await page.keyboard.press('Escape');

  // The same list everywhere else: here, the blood group.
  await page.getByRole('link', { name: 'More' }).click();
  await page.getByRole('button', { name: 'Your name, picture and emergency details' }).click();
  await expect(sheet.locator('select')).toHaveCount(0);
  await sheet.getByLabel('Blood group').click();
  await sheet.getByLabel('Search: Blood group').fill('ab');
  await expect(sheet.getByRole('listbox', { name: 'Blood group' }).getByRole('option')).toHaveCount(2);
  await sheet.getByRole('option', { name: 'AB+' }).click();
  await expect(sheet.getByLabel('Blood group')).toContainText('AB+');
  await phone.close();
});

test('a call for help: the popup\'s map button opens the map on the person who called, not just the map', async ({ browser }) => {
  test.setTimeout(240_000); // the offline map is downloaded on the way
  const invite = freshTrip();
  // A's phone knows where it is (near Bamboo).
  const phoneA = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 28.457, longitude: 83.857 } });
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  await a.goto('/sos');
  await a.getByRole('button', { name: 'Sound Three blasts' }).click();
  await a.getByRole('button', { name: 'Tell them now' }).click();

  const alert = b.getByRole('alertdialog');
  await expect(alert).toContainText('Asha', { timeout: 25_000 });
  // The popup has the position, and the button says whose it will show.
  await expect(alert).toContainText('28.457', { timeout: 20_000 });
  await b.screenshot({ path: 'test-results/alert-popup.png' });
  await alert.getByRole('link', { name: 'Show Asha on the map' }).click();
  await expect(b).toHaveURL(/\/map$/);
  await b.getByRole('button', { name: /Download the map/ }).click();
  await b.locator('canvas').waitFor({ timeout: 120_000 });
  // The map is on her: her position card is up, with how old the position is.
  await expect(b.getByText("Asha's position")).toBeVisible({ timeout: 20_000 });
  await expect(b.getByRole('button', { name: 'Centre on it' })).toBeVisible();
  await b.screenshot({ path: 'test-results/alert-on-map.png' });
  await phoneA.close();
  await phoneB.close();
});

test('several signals waiting: a stack to swipe through, a list with quick buttons, and a way to tuck it away', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 28.457, longitude: 83.857 } });
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  await a.goto('/sos');
  // The same person signals three times. Each one the others were told about is its own signal.
  for (let i = 0; i < 3; i++) {
    await a.getByRole('button', { name: 'Sound Two blasts' }).click();
    await a.getByRole('button', { name: 'Tell them now' }).click();
    await expect(a.getByText(/Telling the others in/)).toHaveCount(0);
    await a.waitForTimeout(600);
  }
  const alert = b.getByRole('alertdialog');
  await expect(alert.getByText('Latest of 3 waiting')).toBeVisible({ timeout: 25_000 });
  await b.screenshot({ path: 'test-results/alert-stack.png' });

  // Swiping the top one aside answers it and brings up the next.
  const card = alert.getByText('“Come to me”').first();
  const box = (await card.boundingBox())!;
  await b.mouse.move(box.x + 40, box.y + 10);
  await b.mouse.down();
  await b.mouse.move(box.x + 120, box.y + 12, { steps: 4 });
  await b.mouse.move(box.x + 260, box.y + 14, { steps: 6 });
  await b.mouse.up();
  await expect(alert.getByText('Latest of 2 waiting')).toBeVisible({ timeout: 10_000 });

  // View all: each signal with its quick buttons (map, chat, seen), one under another.
  await alert.getByRole('button', { name: 'View all' }).click();
  const list = b.getByRole('alertdialog', { name: '2 signals waiting' });
  await expect(list.getByRole('listitem')).toHaveCount(2);
  await expect(list.getByRole('button', { name: 'Show Asha on the map' })).toHaveCount(2);
  await expect(list.getByRole('button', { name: 'Open the group chat' })).toHaveCount(2);
  await b.screenshot({ path: 'test-results/alert-list.png' });

  // Minimise: still waiting, but out of the way; it opens again from the bar.
  await list.getByRole('button', { name: 'Minimise' }).click();
  await expect(b.getByRole('alertdialog')).toHaveCount(0);
  const bar = b.getByRole('button', { name: /2 signals waiting\. Open/ });
  await expect(bar).toBeVisible();
  await b.screenshot({ path: 'test-results/alert-bar.png' });
  await bar.click();
  await b.getByRole('alertdialog').getByRole('button', { name: 'Seen all of them' }).click();
  await expect(b.getByRole('alertdialog')).toHaveCount(0);
  await expect(b.getByRole('button', { name: /signals? waiting/ })).toHaveCount(0);

  // In the chat: A's own signals carry no map buttons; for B only the newest shows them, older ones fold theirs away.
  await a.goto('/talk');
  await a.getByText('Come to me').first().waitFor({ timeout: 5000 }).catch(() => a.getByRole('button', { name: /updates?$/ }).first().click({ timeout: 5000 }));
  await expect(a.getByText(/Come to me/).first()).toBeVisible();
  await expect(a.getByRole('button', { name: 'Show on map' })).toHaveCount(0);
  await b.goto('/talk');
  await b.getByText('Come to me').first().waitFor({ timeout: 5000 }).catch(() => b.getByRole('button', { name: /updates?$/ }).first().click({ timeout: 5000 }));
  await expect(b.getByText(/Come to me/).first()).toBeVisible();
  await expect(b.getByRole('button', { name: 'Show on map' })).toHaveCount(1);
  await expect(b.getByRole('button', { name: 'Map and other apps' })).toHaveCount(2);
  await b.screenshot({ path: 'test-results/chat-folded.png' });
  await phoneA.close();
  await phoneB.close();
});

test('a check-in can be opened to see what was answered, by the person and by the others; whoever made it can correct it', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  const sheetA = a.getByRole('dialog');
  const sheetB = b.getByRole('dialog');

  // Bala ticks a red flag: the result is "Emergency".
  await b.getByRole('button', { name: 'Check in' }).click();
  await sheetB.getByRole('radiogroup', { name: 'Headache' }).getByRole('radio', { name: 'Severe' }).click();
  await sheetB.getByLabel('Out of breath while resting').check();
  await sheetB.getByLabel('Anything else').fill('Could not sleep');
  await sheetB.getByRole('button', { name: 'Save check-in' }).click();
  await expect(sheetB.getByRole('heading', { name: 'Emergency' })).toBeVisible();
  await sheetB.getByRole('button', { name: 'Done' }).click();

  // He can open his own result and see exactly what he answered.
  await b.getByRole('button', { name: /Your check-in: Emergency/ }).click();
  const answered = sheetB.getByLabel('What was answered');
  await expect(answered).toContainText('HeadacheSevere');
  await expect(answered).toContainText('Could not sleep');
  await expect(sheetB.getByText('Out of breath while resting')).toBeVisible();
  await b.screenshot({ path: 'test-results/checkin-detail.png' });
  await b.keyboard.press('Escape');

  // So can Asha, who cannot change it (it is not hers and she did not record it).
  await a.getByRole('button', { name: /Bala's check-in: Emergency/ }).click({ timeout: 20_000 });
  await expect(sheetA.getByText('Out of breath while resting')).toBeVisible();
  await expect(sheetA.getByLabel('What was answered')).toContainText('HeadacheSevere');
  await expect(sheetA.getByRole('button', { name: 'Correct this one' })).toHaveCount(0);
  // The red button opens Bala's emergency card, not Asha's own and not the general emergency page.
  await sheetA.getByRole('link', { name: "Open Bala's emergency card" }).click();
  await expect(a.getByRole('article', { name: 'Emergency card of Bala' })).toBeVisible();
  await expect(a.getByRole('heading', { name: "Bala's card" })).toBeVisible();
  await a.screenshot({ path: 'test-results/checkin-card.png' });
  await a.goBack();

  // It was a slip: Bala corrects it. The same check-in changes; no new one is added.
  await b.getByRole('button', { name: /Your check-in: Emergency/ }).click();
  await sheetB.getByRole('button', { name: 'Correct this one' }).click();
  await expect(sheetB.getByRole('heading', { name: 'Correct this check-in' })).toBeVisible();
  await expect(sheetB.getByLabel('Out of breath while resting')).toBeChecked();
  await sheetB.getByLabel('Out of breath while resting').uncheck();
  await sheetB.getByRole('radiogroup', { name: 'Headache' }).getByRole('radio', { name: 'Mild' }).click();
  await sheetB.getByRole('button', { name: 'Save the correction' }).click();
  await sheetB.getByRole('button', { name: 'Done' }).click();
  await expect(b.getByRole('button', { name: /Your check-in: Emergency/ })).toHaveCount(0);
  await expect(a.getByRole('button', { name: /Bala's check-in: Emergency/ })).toHaveCount(0, { timeout: 20_000 });
  await a.getByRole('button', { name: /Bala's check-in/ }).click();
  await expect(sheetA.getByText('Corrected since it was first saved.')).toBeVisible();
  await expect(sheetA.getByLabel('What was answered')).toContainText('HeadacheMild');
  await phoneA.close();
  await phoneB.close();
});

test('another person opens to look at, with quick ways to reach them; only your own details can be changed; a nudge reaches only them', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 28.41, longitude: 83.82 } });
  const phoneC = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  const c = await join_(phoneC, invite, 'Chitra');
  const sheetA = a.getByRole('dialog');
  const sheetB = b.getByRole('dialog');

  // Bala fills in his own details, and shares his location.
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('button', { name: 'Your name, picture and emergency details' }).click();
  await sheetB.getByLabel('Blood group').click();
  await sheetB.getByRole('option', { name: 'O+' }).click();
  await sheetB.getByLabel('Phone', { exact: true }).fill('98450 12345').catch(() => undefined);
  await sheetB.getByRole('button', { name: 'Save details' }).click();
  await expect(b.getByText('Details saved')).toBeVisible(); // saved before moving on
  await b.goto('/sos');
  await b.getByRole('tab', { name: 'Location' }).click();
  await b.getByLabel(/Share my live location with the group/).check();

  // Asha opens Bala from the group list: his state, the quick actions and his details, with nothing to edit.
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('button', { name: /^Bala\. / }).click({ timeout: 20_000 });
  await expect(sheetA.getByRole('heading', { name: 'Bala' })).toBeVisible();
  await expect(sheetA.getByText(/Connected now/).first()).toBeVisible();
  await expect(sheetA.getByLabel("Bala's details")).toContainText('Blood groupO+', { timeout: 20_000 });
  await expect(sheetA.getByText('Only Bala can change these.')).toBeVisible();
  await expect(sheetA.getByRole('textbox')).toHaveCount(0);
  await expect(sheetA.getByRole('button', { name: 'Save details' })).toHaveCount(0);
  const reach = sheetA.getByRole('group', { name: 'Reach Bala' });
  await expect(reach.getByRole('button', { name: 'On the map' })).toBeVisible({ timeout: 20_000 });
  await a.screenshot({ path: 'test-results/person-sheet.png' });

  // A nudge: only Bala's phone says so. Chitra's does not, and nothing appears in the group chat.
  await reach.getByRole('button', { name: 'Nudge' }).click();
  await expect(a.getByText('Bala has been nudged')).toBeVisible();
  await expect(b.getByRole('alert').filter({ hasText: 'Asha nudged you' })).toBeVisible({ timeout: 15_000 });
  await b.screenshot({ path: 'test-results/nudge-bar.png' });
  await c.waitForTimeout(2000);
  await expect(c.getByText(/nudged/)).toHaveCount(0);
  await c.goto('/talk');
  await expect(c.getByText(/nudge/i)).toHaveCount(0);
  // Straight away again does nothing but say so.
  await reach.getByRole('button', { name: 'Nudge' }).click();
  await expect(a.getByText(/You nudged Bala a moment ago/)).toBeVisible();

  // The emergency page offers Asha an edit button for herself only.
  await a.keyboard.press('Escape');
  await a.goto('/sos');
  await a.getByRole('tab', { name: /People|Group|Details/ }).first().click().catch(() => undefined);
  await expect(a.getByRole('button', { name: "Edit Bala's details" })).toHaveCount(0);
  for (const phone of [phoneA, phoneB, phoneC]) await phone.close();
});

test('maps: one list everywhere; a download carries on while the app is used and warns before closing; the Nepal map alone opens the map', async ({ browser }) => {
  test.setTimeout(240_000);
  const phone = await browser.newContext();
  const page = await join_(phone, freshTrip(), 'Asha');
  // A slow connection, so the download is still going while the app is used.
  await phone.route('**/api/trips/*/packs/**', async (route) => {
    await new Promise((r) => setTimeout(r, 250));
    await route.continue().catch(() => undefined); // a piece cut off by Pause has nothing left to continue
  });

  // The Map tab with nothing downloaded: every map there is, grouped by country, the trek first.
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  const nepal = page.getByRole('list', { name: 'Maps of Nepal' }).getByRole('listitem');
  await expect(nepal).toHaveCount(3);
  await expect(nepal.nth(0)).toContainText('Annapurna trek');
  await expect(nepal.nth(1)).toContainText('All of Nepal');
  await expect(nepal.nth(2)).toContainText('3D terrain');
  for (const city of ['Bengaluru', 'Delhi', 'Mumbai']) await expect(page.getByRole('button', { name: `Download ${city}` })).toBeVisible();
  await page.screenshot({ path: 'test-results/maps-all.png', fullPage: true });

  // Start the whole-Nepal map, then go and do something else.
  await page.getByRole('button', { name: 'Download All of Nepal' }).click();
  await expect(page.getByRole('progressbar', { name: 'All of Nepal download' })).toBeVisible();
  await page.getByRole('link', { name: 'Plan' }).click();
  const pill = page.getByRole('status').filter({ hasText: 'keep the app open' });
  await expect(pill).toBeVisible();
  await expect(pill).toHaveAccessibleName(/Downloading All of Nepal, \d+%/);
  await page.waitForTimeout(700);
  await page.screenshot({ path: 'test-results/maps-pill.png' });
  // Closing the app now would cut it short, so the browser is asked to check first.
  const asksBeforeClosing = () =>
    page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
  expect(await asksBeforeClosing()).toBe(true);
  // It keeps counting up on another screen...
  const percent = async () => Number(/(\d+)%/.exec((await pill.getAttribute('aria-label')) ?? '')?.[1] ?? -1);
  const before = await percent();
  await page.getByRole('link', { name: 'Money' }).click();
  await expect.poll(percent, { timeout: 30_000 }).toBeGreaterThan(before);
  // ...and the pill leads to the list, where it can be paused and carried on.
  await pill.click();
  await page.getByRole('button', { name: 'Pause the All of Nepal download' }).click();
  await expect(page.getByRole('button', { name: 'Download All of Nepal' })).toContainText(/Carry on, \d+%/);
  expect(await asksBeforeClosing()).toBe(false);
  await phone.unroute('**/api/trips/*/packs/**');
  await page.getByRole('button', { name: 'Download All of Nepal' }).click();
  await expect(page.getByRole('button', { name: 'Remove All of Nepal from this phone' })).toBeVisible({ timeout: 120_000 });
  expect(await asksBeforeClosing()).toBe(false);

  // With only that map on the phone, the Map tab opens on it: no trek map needed.
  await page.getByRole('link', { name: 'Map', exact: true }).click();
  await page.locator('canvas').waitFor({ timeout: 30_000 });
  await page.waitForTimeout(7000);
  await page.screenshot({ path: 'test-results/maps-nepal-only.png' });
  // The same list is one tap away on the map, with what is on the phone marked.
  await page.getByRole('button', { name: 'Map tools' }).click();
  await page.getByRole('button', { name: 'More maps and 3D terrain' }).click();
  await expect(page.getByRole('dialog').getByRole('listitem').filter({ hasText: 'All of Nepal' })).toContainText('On this phone');
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Download the map of the Annapurna trek' })).toBeVisible();
  await phone.close();
});

test('times belong to the place: a phone on India time sees Nepal times marked, a phone on Nepal time sees them plain', async ({ browser }) => {
  const invite = freshTrip();
  // A phone still on India time, looking at the Nepal days.
  const india = await browser.newContext({ timezoneId: 'Asia/Kolkata' });
  const a = await join_(india, invite, 'Asha');
  await expect(a.getByText('Nepal time is 15 minutes ahead')).toBeVisible();
  await expect(a.getByText(/Times in the plan are the place's own, marked NPT/)).toBeVisible();
  await a.screenshot({ path: 'test-results/zone-today.png' });
  await a.getByRole('link', { name: 'Plan' }).click();
  const busDay = a.locator('#day-2026-12-05');
  await busDay.scrollIntoViewIfNeeded();
  // The 7:00 bus is still 7:00, and says whose 7:00.
  await expect(busDay.getByText(/7:00.*NPT/).first()).toBeVisible();
  await a.screenshot({ path: 'test-results/zone-plan.png' });

  // Adding something in a third place: any zone in the world can be searched for.
  const day = a.locator('#day-2026-12-19');
  await day.scrollIntoViewIfNeeded();
  await day.getByRole('button', { name: 'Add to this day' }).click();
  const sheet = a.getByRole('dialog');
  await sheet.getByLabel('What', { exact: true }).fill('Layover coffee');
  await sheet.getByRole('button', { name: /More details/ }).click();
  await sheet.getByLabel('Starts').fill('06:15');
  await sheet.getByLabel('Times are in').click();
  await sheet.getByLabel('Search: Time zones').fill('singap');
  await sheet.getByRole('listbox', { name: 'Time zones' }).getByRole('option').first().click();
  await expect(sheet.getByText(/Singapore time is 2 hours 30 minutes ahead of this phone's clock/)).toBeVisible();
  await a.screenshot({ path: 'test-results/zone-editor.png' });
  await sheet.getByRole('button', { name: 'Add to plan' }).click();
  await expect(day.getByText(/6:15.*Singapore/).first()).toBeVisible();

  // A phone whose clock is already on Nepal time: the same plan, with nothing to mark on the Nepal days.
  const nepal = await browser.newContext({ timezoneId: 'Asia/Kathmandu' });
  const b = await join_(nepal, invite, 'Bala');
  await expect(b.getByText(/Nepal time is/)).toHaveCount(0);
  await b.getByRole('link', { name: 'Plan' }).click();
  const busDayB = b.locator('#day-2026-12-05');
  await busDayB.scrollIntoViewIfNeeded();
  await expect(busDayB.getByText(/7:00/).first()).toBeVisible();
  await expect(busDayB.getByText(/NPT/)).toHaveCount(0);
  // The Singapore entry is marked for this phone too.
  const dayB = b.locator('#day-2026-12-19');
  await dayB.scrollIntoViewIfNeeded();
  await expect(dayB.getByText(/6:15.*Singapore/).first()).toBeVisible({ timeout: 20_000 });
  await india.close();
  await nepal.close();
});

test('a finished trip as one file: the owner saves and downloads it, anyone opens it to look through, and nothing in it can be changed', async ({ browser }) => {
  test.setTimeout(180_000);
  const invite = freshTrip();
  const phoneA = await browser.newContext({ acceptDownloads: true });
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  // Something from the trip itself, so the copy has more than the plan.
  await b.goto('/talk');
  await b.getByLabel('Message', { exact: true }).fill('Last one down buys the momos');
  await b.getByRole('button', { name: 'Send message' }).click();
  await a.goto('/talk');
  await expect(a.getByText('Last one down buys the momos')).toBeVisible({ timeout: 20_000 });

  // Owner tools: save a copy now, see it in the list, download it.
  await a.goto('/more');
  await a.getByRole('link', { name: /Owner tools/ }).click();
  await a.getByLabel('Creator key').fill('dev-creator-key');
  await a.getByRole('button', { name: 'Continue' }).click();
  await a.getByRole('button', { name: 'Save a copy of Annapurna Base Camp now' }).click();
  await expect(a.getByText('A copy of Annapurna Base Camp as it is now has been saved. The trip itself is untouched.')).toBeVisible({ timeout: 30_000 });
  const copies = a.getByRole('list', { name: 'Saved copies' });
  await expect(copies.getByRole('listitem').first()).toContainText('Annapurna Base Camp');
  await expect(copies.getByRole('listitem').first()).toContainText('4 Dec to 20 Dec');
  await copies.scrollIntoViewIfNeeded();
  await a.screenshot({ path: 'test-results/saved-copies-owner.png' });
  const [download] = await Promise.all([a.waitForEvent('download'), copies.getByRole('button', { name: 'Download the copy of Annapurna Base Camp' }).first().click()]);
  expect(download.suggestedFilename()).toBe('annapurna-base-camp.triparchive');
  const file = join(mkdtempSync(join(tmpdir(), 'trek-archive-')), 'annapurna-base-camp.triparchive');
  await download.saveAs(file);
  // The trip goes on as before for the people in it.
  await a.goto('/talk');
  await a.getByLabel('Message', { exact: true }).fill('Still here');
  await a.getByRole('button', { name: 'Send message' }).click();
  await expect(b.getByText('Still here')).toBeVisible({ timeout: 20_000 });

  // Someone who was never in the trip, on a phone that has never seen it, opens the file.
  const phoneC = await browser.newContext();
  const asked: string[] = [];
  phoneC.on('request', (request) => /\/api\/trips\//.test(request.url()) && asked.push(request.url()));
  const c = await phoneC.newPage();
  await c.goto(`${SERVER}/?now=2026-12-07T09:00`);
  await expect(c.getByRole('button', { name: 'Open a saved trip (a file)' })).toBeVisible();
  await c.screenshot({ path: 'test-results/saved-open-welcome.png' });
  await c.getByLabel('Saved trip file').setInputFiles(file);
  // No account to sign in to: only whose view to look through.
  await expect(c.getByRole('heading', { name: 'Whose view?' })).toBeVisible({ timeout: 20_000 });
  await c.screenshot({ path: 'test-results/saved-whose-view.png' });
  await c.getByRole('button', { name: 'Bala' }).click();
  await c.getByRole('navigation', { name: 'Main' }).waitFor();
  const tag = c.getByRole('status').filter({ hasText: 'View only' });
  await expect(tag).toContainText('Saved copy of Annapurna Base Camp');
  await expect(c.getByText('Share your location with the group?')).toHaveCount(0); // nothing to set up in a copy
  await c.screenshot({ path: 'test-results/saved-today.png' });
  // The same screens as a live trip, with what was in it when the copy was made.
  await c.getByRole('link', { name: 'Plan' }).click();
  await expect(c.getByText('Night in Thamel').first()).toBeVisible();
  await expect(tag).toBeVisible();
  await expect(c.getByRole('button', { name: 'Quick actions' })).toHaveCount(0);
  await c.goto('/talk');
  await expect(c.getByText('Last one down buys the momos')).toBeVisible();
  await expect(c.getByText('Still here')).toHaveCount(0); // said after the copy was made
  await c.screenshot({ path: 'test-results/saved-chat.png' });

  // Trying to change something does nothing, and says why.
  await expect(c.getByLabel('Message', { exact: true })).toBeHidden(); // no box to type in
  await c.goto('/lists');
  const firstBox = c.getByRole('checkbox').first();
  const was = await firstBox.isChecked();
  await firstBox.click();
  await expect(c.getByText('This is a saved copy of a finished trip. Nothing in it can be changed.').first()).toBeVisible();
  expect(await firstBox.isChecked()).toBe(was);
  await c.screenshot({ path: 'test-results/saved-refused.png' });

  // It is listed with the trips on the phone, marked for what it is; opening the same file again adds nothing.
  await c.goto('/more');
  await expect(c.getByText(/Saved copy, view only/)).toHaveCount(1);
  await c.goto('/add-trip');
  await c.getByLabel('Saved trip file').setInputFiles(file);
  await c.getByRole('navigation', { name: 'Main' }).waitFor();
  await c.goto('/more');
  await expect(c.getByText(/Saved copy, view only/)).toHaveCount(1);
  await c.screenshot({ path: 'test-results/saved-more.png', fullPage: true });
  // All of that without one word to the server about any trip.
  expect(asked).toEqual([]);

  // A file that is not a saved trip is refused in plain words.
  const junk = join(mkdtempSync(join(tmpdir(), 'trek-archive-')), 'holiday.triparchive');
  writeFileSync(junk, 'not a trip at all');
  await c.goto('/add-trip');
  await c.getByLabel('Saved trip file').setInputFiles(junk);
  await expect(c.getByText('That file is not a saved trip from this app.')).toBeVisible();

  // The owner can remove the copy from the server.
  await a.goto('/more');
  await a.getByRole('link', { name: /Owner tools/ }).click();
  await a.getByLabel('Creator key').fill('dev-creator-key');
  await a.getByRole('button', { name: 'Continue' }).click();
  await a.getByRole('button', { name: 'Delete the copy of Annapurna Base Camp' }).first().click();
  await a.getByRole('button', { name: 'Yes, delete this copy' }).click();
  await expect(a.getByText('The saved copy of Annapurna Base Camp has been deleted from the server.')).toBeVisible();
  for (const phone of [phoneA, phoneB, phoneC]) await phone.close();
});

test('a moving picture: recorded from the camera in three seconds, it plays on the map and in the profile, and stays a still picture elsewhere', async ({ browser }) => {
  test.setTimeout(240_000);
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['geolocation', 'camera'], geolocation: { latitude: 28.41, longitude: 83.82 } });
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  const sheetA = a.getByRole('dialog');

  // Asha records one from her own details.
  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('button', { name: 'Your name, picture and emergency details' }).click();
  await sheetA.getByRole('button', { name: 'Record one' }).click();
  const recorder = sheetA.getByRole('group', { name: 'Record a moving picture' });
  await expect(recorder.getByText(/No sound is recorded/)).toBeVisible({ timeout: 15_000 });
  await a.screenshot({ path: 'test-results/clip-ready.png' });
  await recorder.getByRole('button', { name: 'Record 3 seconds' }).click();
  await expect(recorder.getByRole('status')).toContainText(/Recording/);
  // She sees the result before deciding, with its size: small enough for a weak signal.
  await expect(recorder.getByRole('img', { name: 'Your moving picture' })).toBeVisible({ timeout: 30_000 });
  const size = Number(/(\d+) KB/.exec((await recorder.textContent()) ?? '')?.[1]);
  expect(size).toBeGreaterThan(5);
  expect(size).toBeLessThan(600);
  await a.screenshot({ path: 'test-results/clip-made.png' });
  await recorder.getByRole('button', { name: 'Use this' }).click();
  // It becomes her picture: the photo tile is chosen, and shows it moving.
  const tile = sheetA.getByRole('radio', { name: /Your photo/ });
  await expect(tile).toBeChecked();
  await expect(tile.locator('img')).toHaveAttribute('src', /^blob:/);
  await expect(sheetA.getByRole('button', { name: 'Record a new one' })).toBeVisible();
  await sheetA.getByRole('button', { name: 'Save details' }).click();
  await expect(a.getByText('Details saved')).toBeVisible();
  // What was saved really is a looping GIF of the right shape.
  const saved = await a.evaluate(async () => {
    const open = indexedDB.open('trek');
    const db = await new Promise<IDBDatabase>((resolve) => (open.onsuccess = () => resolve(open.result)));
    const rows = await new Promise<{ type: string; blob: Blob }[]>((resolve) => {
      const all = db.transaction('files').objectStore('files').getAll();
      all.onsuccess = () => resolve(all.result);
    });
    const gif = rows.find((r) => r.type === 'image/gif');
    if (!gif) return null;
    const bytes = new Uint8Array(await gif.blob.arrayBuffer());
    return { head: new TextDecoder().decode(bytes.subarray(0, 6)), width: bytes[6]! | (bytes[7]! << 8), height: bytes[8]! | (bytes[9]! << 8), loops: new TextDecoder('latin1').decode(bytes).includes('NETSCAPE2.0') };
  });
  expect(saved).toEqual({ head: 'GIF89a', width: 120, height: 120, loops: true });
  await a.goto('/sos');
  await a.getByRole('tab', { name: 'Location' }).click();
  await a.getByLabel(/Share my live location with the group/).check();

  // Bala's phone fetches it. In Asha's profile it moves...
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('button', { name: /^Asha\. / }).click({ timeout: 20_000 });
  const sheetB = b.getByRole('dialog');
  await expect(sheetB.locator('img[src^="blob:"]')).toBeVisible({ timeout: 40_000 });
  await b.screenshot({ path: 'test-results/clip-profile.png' });
  await b.keyboard.press('Escape');
  // ...in the group list it is her still picture, not a second thing moving.
  await expect(b.locator('main img[src^="blob:"]')).toHaveCount(0);
  // ...and on the map her pin moves.
  await b.getByRole('link', { name: 'Map', exact: true }).click();
  await b.getByRole('button', { name: 'Download the map of the Annapurna trek' }).click();
  await b.locator('canvas').waitFor({ timeout: 120_000 });
  const pin = b.getByRole('button', { name: 'Asha, on the map' });
  await expect(pin.locator('img[src^="blob:"]')).toBeVisible({ timeout: 40_000 });
  await b.waitForTimeout(1500);
  await b.screenshot({ path: 'test-results/clip-map.png' });

  // Choosing an ordinary drawing again puts the moving picture away everywhere.
  await a.goto('/more');
  await a.getByRole('button', { name: 'Your name, picture and emergency details' }).click();
  await sheetA.getByRole('radiogroup', { name: 'Picture' }).getByRole('radio').first().click();
  await sheetA.getByRole('button', { name: 'Save details' }).click();
  await expect(pin.locator('img')).toHaveCount(0, { timeout: 30_000 });
  await phoneA.close();
  await phoneB.close();
});

/** A GIF as someone might have on their phone: wide, not square, a block moving across it. */
function sampleGif(width: number, height: number, frames: number): Buffer {
  const gif = GIFEncoder();
  for (let f = 0; f < frames; f++) {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const block = Math.abs(x - (f * width) / frames) < 12;
        data.set(block ? [240, 180, 0, 255] : [20, 40 + (y % 60), 120, 255], i);
      }
    const palette = quantize(data, 64);
    gif.writeFrame(applyPalette(data, palette), width, height, { palette, delay: 80, repeat: 0 });
  }
  gif.finish();
  return Buffer.from(gif.bytes());
}

test('a GIF of your own becomes the moving picture: chosen with its own button or through the photo tile, cut square and made small', async ({ browser }) => {
  const invite = freshTrip();
  const phoneA = await browser.newContext();
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  const sheet = a.getByRole('dialog');
  const savedGif = () =>
    a.evaluate(async () => {
      const open = indexedDB.open('trek');
      const db = await new Promise<IDBDatabase>((resolve) => (open.onsuccess = () => resolve(open.result)));
      const rows = await new Promise<{ type: string; blob: Blob; createdAt: number }[]>((resolve) => {
        const all = db.transaction('files').objectStore('files').getAll();
        all.onsuccess = () => resolve(all.result);
      });
      const gifs = rows.filter((r) => r.type === 'image/gif').sort((x, y) => y.createdAt - x.createdAt);
      if (!gifs[0]) return null;
      const bytes = new Uint8Array(await gifs[0].blob.arrayBuffer());
      return { count: gifs.length, width: bytes[6]! | (bytes[7]! << 8), height: bytes[8]! | (bytes[9]! << 8), size: bytes.length };
    });

  await a.getByRole('link', { name: 'More' }).click();
  await a.getByRole('button', { name: 'Your name, picture and emergency details' }).click();
  // Both ways of making one are offered side by side.
  await expect(sheet.getByRole('button', { name: 'Record one' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Choose a GIF' })).toBeVisible();
  await a.screenshot({ path: 'test-results/gif-choose.png' });

  // Something that is not a GIF is turned away in plain words.
  await sheet.getByLabel('GIF file').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(sheet.getByText(/That is not a GIF/)).toBeVisible();

  // A wide GIF with many frames: it is taken, and the tile shows it moving.
  const big = sampleGif(320, 180, 60);
  await sheet.getByLabel('GIF file').setInputFiles({ name: 'dance.gif', mimeType: 'image/gif', buffer: big });
  const tile = sheet.getByRole('radio', { name: /Your photo/ });
  await expect(tile.locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
  await expect(tile).toBeChecked();
  await expect(sheet.getByText(/That is not a GIF/)).toHaveCount(0);
  await a.screenshot({ path: 'test-results/gif-chosen.png' });
  await sheet.getByRole('button', { name: 'Save details' }).click();
  await expect(a.getByText('Details saved')).toBeVisible();
  // Kept as a square the size of a recorded one, and smaller than what was chosen.
  const first = await savedGif();
  expect(first).toMatchObject({ count: 1, width: 120, height: 120 });
  expect(first!.size).toBeLessThan(big.length);

  // Bala sees it move in her profile.
  await b.getByRole('link', { name: 'More' }).click();
  await b.getByRole('button', { name: /^Asha\. / }).click({ timeout: 20_000 });
  await expect(b.getByRole('dialog').locator('img[src^="blob:"]')).toBeVisible({ timeout: 40_000 });

  // The ordinary photo tile does the same when what is picked there is a GIF, instead of freezing it.
  await a.getByRole('button', { name: 'Your name, picture and emergency details' }).click();
  await sheet.getByRole('button', { name: 'Change your photo' }).click().catch(() => undefined);
  await sheet.locator('input[type=file][accept="image/*"]').setInputFiles({ name: 'wave.gif', mimeType: 'image/gif', buffer: sampleGif(100, 160, 8) });
  await a.waitForTimeout(1500);
  await expect(tile.locator('img')).toHaveAttribute('src', /^blob:/);
  await sheet.getByRole('button', { name: 'Save details' }).click();
  await expect(a.getByText('Details saved').first()).toBeVisible();
  expect(await savedGif()).toMatchObject({ count: 2, width: 120, height: 120 });
  await phoneA.close();
  await phoneB.close();
});

test('a person\'s picture opens their profile wherever it is shown; the map\'s person tile has a Profile button', async ({ browser }) => {
  test.setTimeout(240_000);
  const invite = freshTrip();
  const phoneA = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 28.41, longitude: 83.82 } });
  const phoneB = await browser.newContext();
  const a = await join_(phoneA, invite, 'Asha');
  const b = await join_(phoneB, invite, 'Bala');
  const sheet = b.getByRole('dialog');
  const opensAsha = async (where: string) => {
    await expect(sheet.getByRole('heading', { name: 'Asha' }), where).toBeVisible();
    await expect(sheet.getByRole('group', { name: 'Reach Asha' }), where).toBeVisible();
    await sheet.getByRole('button', { name: 'Close' }).last().click();
    await expect(sheet).toHaveCount(0);
  };
  // Asha says something and shares her location, so she appears in the chat and on the map.
  await a.goto('/talk');
  await a.getByLabel('Message', { exact: true }).fill('At the bridge');
  await a.getByRole('button', { name: 'Send message' }).click();
  await expect(a.getByText('At the bridge')).toBeVisible();
  await a.waitForTimeout(800);
  await a.goto('/sos');
  await a.getByRole('tab', { name: 'Location' }).click();
  await a.getByLabel(/Share my live location with the group/).check();

  // Today: "How everyone is".
  await b.getByRole('button', { name: "Open Asha's profile" }).first().click();
  await opensAsha('Today');
  // Your own picture opens your own details, to edit.
  await b.getByRole('button', { name: 'Open your details' }).first().click();
  await expect(sheet.getByRole('button', { name: 'Save details' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).last().click();

  // Group chat: the row of people at the top, and the picture beside a message.
  await b.goto('/talk');
  await expect(b.getByText('At the bridge')).toBeVisible({ timeout: 20_000 });
  const inChat = b.getByRole('button', { name: "Open Asha's profile" });
  await expect(inChat).toHaveCount(2);
  await inChat.first().click();
  await opensAsha('chat, people row');
  await inChat.last().click();
  await opensAsha('chat, beside a message');

  // Walkie-talkie.
  await b.goto('/walkie');
  await b.getByRole('list', { name: 'Who is on the channel' }).getByRole('button', { name: "Open Asha's profile" }).click();
  await opensAsha('walkie-talkie');

  // Money.
  await b.goto('/money');
  await b.getByRole('button', { name: "Open Asha's profile" }).first().click();
  await opensAsha('money');

  // The map: her pin opens the small tile; the tile has a Profile button, and its picture does the same.
  await b.getByRole('link', { name: 'Map', exact: true }).click();
  await b.getByRole('button', { name: 'Download the map of the Annapurna trek' }).click();
  await b.locator('canvas').waitFor({ timeout: 120_000 });
  await b.getByRole('button', { name: 'Asha, on the map' }).click({ timeout: 40_000 });
  await expect(b.getByRole('button', { name: 'Profile', exact: true })).toBeVisible();
  await b.screenshot({ path: 'test-results/map-person-tile.png' });
  await b.getByRole('button', { name: 'Profile', exact: true }).click();
  await opensAsha('map tile, Profile button');
  await b.getByRole('button', { name: "Open Asha's profile" }).click();
  await opensAsha('map tile, picture');
  // The list of people on the map: the picture opens the person, the row still finds them.
  await b.getByRole('button', { name: 'Map tools' }).click();
  await b.getByRole('button', { name: /People/ }).click();
  await b.getByRole('dialog').getByRole('button', { name: "Open Asha's profile" }).click();
  await opensAsha('map, people list');
  await phoneA.close();
  await phoneB.close();
});

test('a wrong turn: leaving the route is said once on any screen, the map shows the way back, mute is in the map menu, and coming back is confirmed', async ({ browser }) => {
  const invite = freshTrip();
  // On the trail between Chhomrong and Sinuwa.
  const ON = { latitude: 28.42618, longitude: 83.82264 };
  const phone = await browser.newContext({ permissions: ['geolocation'], geolocation: { ...ON, accuracy: 8 } });
  // Count the notes the app plays, since a test cannot listen.
  await phone.addInitScript(() => {
    const w = window as unknown as { __notes: number };
    w.__notes = 0;
    const make = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function (this: AudioContext) {
      w.__notes += 1;
      return make.call(this);
    };
  });
  const a = await join_(phone, invite, 'Asha');
  const notes = () => a.evaluate(() => (window as unknown as { __notes: number }).__notes);
  /** Walk away from the trail to the south-east: `step` 2 is about 130 m off it, 3 about 195 m. */
  const at = (step: number) => phone.setGeolocation({ latitude: ON.latitude - step * 0.0005, longitude: ON.longitude + step * 0.0006, accuracy: 8 });

  await a.goto('/map');
  await a.getByRole('button', { name: /Download the map/ }).click();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Routes', exact: true }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Use Ghandruk to Base Camp for the group' }).click();
  await expect(a.getByRole('dialog').getByRole('listitem').filter({ hasText: 'Ghandruk to Base Camp' })).toContainText("The group's route");
  await a.keyboard.press('Escape');

  // Standing on the route, on another screen altogether: nothing is said.
  await a.getByRole('link', { name: 'Plan' }).click();
  await at(0.01);
  await a.waitForTimeout(1500);
  await expect(a.getByRole('alert')).toHaveCount(0);

  // One stray position is not a wrong turn. Several in a row, over ten seconds, is.
  await at(2);
  await a.waitForTimeout(1500);
  await expect(a.getByRole('alert')).toHaveCount(0);
  const before = await notes();
  for (const step of [2.2, 2.4, 2.6, 2.8, 3]) {
    await a.waitForTimeout(2500);
    await at(step);
  }
  const bar = a.getByRole('alert').filter({ hasText: 'You have left the route' });
  await expect(bar).toContainText(/\(\d{3} m away\)\. Tap for the way back\./, { timeout: 10_000 });
  expect((await notes()) - before).toBe(4); // two soft pairs of notes
  await a.screenshot({ path: 'test-results/off-route-bar.png' });

  // The bar opens the map on the way back, with how far the route is and which way.
  await bar.click();
  const card = a.getByRole('region', { name: 'Off the route' });
  await expect(card).toContainText('You are off the route');
  await expect(card).toContainText(/It is about \d{3} m to the (north|north-west|west)\./);
  await a.waitForTimeout(2500);
  await a.screenshot({ path: 'test-results/off-route-map.png' });

  // Standing there says nothing more.
  await at(3.01);
  await a.waitForTimeout(1500);
  await expect(a.getByRole('alert')).toHaveCount(0);
  expect((await notes()) - before).toBe(4);

  // Mute is one tap away in the map's menu, and is the same switch as in Settings.
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.screenshot({ path: 'test-results/map-menu-mute.png' });
  await a.getByRole('button', { name: 'Mute sounds' }).click();
  await expect(a.getByText('Sounds muted. A call for help is still heard.')).toBeVisible();
  await a.getByRole('button', { name: 'Map tools' }).click();
  await expect(a.getByRole('button', { name: 'Turn sounds on' })).toBeVisible();
  await expect(card).toHaveCount(0); // out of the menu's way while it is open
  await a.getByRole('button', { name: 'Map tools' }).click();

  // "Stop warning me" is offered once.
  await card.getByRole('button', { name: 'Stop warning me' }).click();
  await expect(card.getByRole('button', { name: 'Stop warning me' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Show the way back' })).toBeVisible();

  // Back on the route: the card goes, it is confirmed, and (being muted) without a sound.
  const muted = await notes();
  await at(0.02);
  await a.waitForTimeout(1500);
  await at(0.03);
  await expect(a.getByText('Back on the route')).toBeVisible({ timeout: 10_000 });
  await expect(card).toHaveCount(0);
  expect(await notes()).toBe(muted);

  // Settings has the switch for the warning itself, and shows the mute set from the map.
  await a.goto('/settings');
  await expect(a.getByRole('switch', { name: /Mute sounds/ })).toBeChecked();
  await expect(a.getByRole('switch', { name: /Warn me when I leave the route/ })).toBeChecked();
  await a.screenshot({ path: 'test-results/off-route-settings.png', fullPage: true });
  await phone.close();
});

test('how long the walk takes: on the home screen against the daylight, from where the phone is once it is on the trail, and on the map to any place', async ({ browser }) => {
  const invite = freshTrip();
  // A phone that shares no position: the estimate is for the whole of the planned walk.
  const plain = await browser.newContext({ timezoneId: 'Asia/Kathmandu' });
  const b = await join_(plain, invite, 'Bina');
  const walk = b.getByRole('group', { name: 'Walking time' });
  await expect(walk).toContainText('10 km on the trail, about 6 h of walking');
  await expect(walk).toContainText(/Leaving now, you are there by about 3:0[05] PM\./);
  await expect(walk).toContainText(/The valley keeps its light until about 4:2\d PM: 1 h \d+ min to spare\./);
  // Progress: with no position there is no bar for today yet, but the whole trek is counted by its days.
  const progress = b.getByRole('group', { name: 'Progress' });
  await expect(progress).toContainText("Today's progress shows once this phone has been located on the trail.");
  await expect(progress.getByRole('progressbar', { name: 'The whole trek' })).toHaveAttribute('aria-valuenow', '0');
  await expect(progress).toContainText(/0\.0 km done, \d+ km to go, about \d+ h( \d+ min)? of walking/);
  await expect(progress).toContainText(/Walking day 1 of \d+ in the plan\./);
  await b.screenshot({ path: 'test-results/walk-time-home.png', fullPage: true });

  // Setting off after lunch would end in the dark, and the screen says so.
  await b.goto(`/?now=2026-12-07T13:00`);
  await expect(walk.getByRole('alert')).toContainText('You would arrive after dark');
  await expect(walk.getByRole('alert')).toContainText(/Stop at a lodge sooner, or have headlamps ready\./);
  await b.screenshot({ path: 'test-results/walk-time-late.png', fullPage: true });

  // The evening before, the plan's own start time is what counts.
  await b.goto(`/?now=2026-12-07T05:00`);
  await expect(walk).toContainText(/Leaving at 5:30 AM as planned, you are there by about 11:30 AM\./);
  await expect(walk).toContainText(/The latest start that still arrives in the light is 10:2\d AM\./);
  await plain.close();

  // A phone on the trail, 1.4 km short of Chhomrong on the Sinuwa side: it counts from there.
  const phone = await browser.newContext({ timezoneId: 'Asia/Kathmandu', permissions: ['geolocation'], geolocation: { latitude: 28.42618, longitude: 83.82264, accuracy: 8 } });
  const a = await join_(phone, invite, 'Asha');
  const mine = a.getByRole('group', { name: 'Walking time' });
  await expect(mine).toContainText(/From where you are: 1\.4 km to go, about 1 h 10 min\. There by about 10:1[05] AM\./, { timeout: 20_000 });
  // And its progress along today's walk: 1.4 km of the 10 km are left.
  const mineSoFar = a.getByRole('group', { name: 'Progress' });
  await expect(mineSoFar.getByRole('progressbar', { name: "Today's walk" })).toHaveAttribute('aria-valuenow', '86');
  await expect(mineSoFar).toContainText('8.6 km done, 1.4 km to go, about 1 h 10 min of walking');
  await expect(mineSoFar).toContainText(/[\d,]+ m climbed, [\d,]+ m still to climb/);
  await expect(mineSoFar.getByRole('progressbar', { name: 'The whole trek' })).not.toHaveAttribute('aria-valuenow', '0');
  await a.screenshot({ path: 'test-results/walk-time-on-trail.png', fullPage: true });

  await a.goto('/map');
  await a.getByRole('button', { name: /Download the map/ }).click();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  const locate = a.getByRole('button', { name: 'Show my position' });
  if (await locate.isVisible()) await locate.click();
  await expect(a.getByText(/10 km on the trail, about .* up and .* down: about 6 h of walking/)).toBeVisible();
  await expect(a.getByText(/From you: 1\.4 km to go, about 1 h 10 min\. There by about 10:[12]\d AM; light until about 4:2\d PM\./)).toBeVisible({ timeout: 20_000 });
  await expect(a.getByRole('group', { name: 'Progress' })).toContainText(/Today.*86%, 1\.4 km left.*Trek.*\d+%, \d+ km left/);
  await a.screenshot({ path: 'test-results/walk-time-map.png' });

  // Any place on the trails: how far on foot, and how long.
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Find a place', exact: true }).click();
  await a.getByLabel('Place name').fill('Bamboo');
  await a.getByRole('dialog').getByRole('button', { name: /^Bamboo/ }).first().click();
  await expect(a.getByText(/6\.3 km from you on the trail, about 3 h 30 min of walking/)).toBeVisible();
  await a.screenshot({ path: 'test-results/walk-time-place.png' });
  await phone.close();
});

test("today's goal: a place found on the map becomes the day's goal for the whole group, and the time, the progress and the directions count to it; the plan is left alone", async ({ browser }) => {
  const invite = freshTrip();
  // The plan says Ghandruk to Chhomrong today. This phone is already past Chhomrong, on the way to Sinuwa.
  const phone = await browser.newContext({ timezoneId: 'Asia/Kathmandu', permissions: ['geolocation'], geolocation: { latitude: 28.42618, longitude: 83.82264, accuracy: 8 } });
  const a = await join_(phone, invite, 'Asha');
  const other = await browser.newContext({ timezoneId: 'Asia/Kathmandu' });
  const b = await join_(other, invite, 'Bina');

  await a.goto('/map');
  await a.getByRole('button', { name: /Download the map/ }).click();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  const locate = a.getByRole('button', { name: 'Show my position' });
  if (await locate.isVisible()) await locate.click();
  await expect(a.getByText(/From you: 1\.4 km to go/)).toBeVisible({ timeout: 20_000 });

  // Find Bamboo and make it today's goal.
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Find a place', exact: true }).click();
  await a.getByLabel('Place name').fill('Bamboo');
  await a.getByRole('dialog').getByRole('button', { name: /^Bamboo/ }).first().click();
  await a.screenshot({ path: 'test-results/goal-place.png' });
  await a.getByRole('button', { name: "Make this today's goal" }).click();
  await expect(a.getByText("Today's goal: Bamboo, for everyone. Counted from Ghandruk.")).toBeVisible();
  // The place now says it is the goal, and offers to take it away again.
  await expect(a.getByRole('button', { name: "Remove today's goal" })).toBeVisible();
  await a.screenshot({ path: 'test-results/goal-set.png' });
  await a.getByRole('button', { name: 'Close' }).click();
  // The map's card for the day is about the goal: the whole walk from where the day began, and what is left from here.
  await expect(a.getByText("Today's goal, Mon 7 Dec")).toBeVisible();
  await expect(a.getByText('Ghandruk to Bamboo')).toBeVisible();
  await expect(a.getByText(/18 km on the trail, about .* up and .* down: about \d+ h( \d+ min)? of walking/)).toBeVisible();
  await expect(a.getByText(/From you: 6\.3 km to go, about 3 h 30 min\. There by about 12:[23]\d PM/)).toBeVisible({ timeout: 20_000 });
  await expect(a.getByRole('group', { name: 'Progress' })).toContainText(/Today.*65%, 6\.3 km left/);
  await a.screenshot({ path: 'test-results/goal-map.png' });

  // Directions follow the way to the goal.
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Turn directions on' }).click();
  const directions = a.getByRole('region', { name: 'Directions' });
  await expect(directions).toContainText('Ghandruk to Bamboo', { timeout: 20_000 });
  await expect(directions).toContainText(/Bamboo: 6\.3 km to go, about 3 h 30 min/);
  await a.screenshot({ path: 'test-results/goal-directions.png' });

  // A place's name written on the map can be tapped too, and offers the same. Directions to it are this
  // phone's own: they take over from the goal's on this phone, and the group's goal stays as it is.
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Find a place', exact: true }).click();
  await a.getByLabel('Place name').fill('Dovan');
  await a.getByRole('dialog').getByRole('button', { name: /^Dovan/ }).first().click();
  await a.getByRole('button', { name: 'Close' }).click();
  await a.waitForTimeout(1500); // the map settles on Dovan, and its name is drawn
  const box = (await a.locator('canvas').boundingBox())!;
  const toHere = a.getByRole('button', { name: 'Directions to here' });
  // The name sits by the middle of the map; lodges' dots are close by, and a tap on one of those opens the lodge instead.
  for (const [dx, dy] of [[0, 0], [0, 26], [0, -26], [36, 26], [-36, 26], [36, 0], [-36, 0], [36, -26], [-36, -26], [0, 52], [0, -52], [60, 0], [-60, 0]] as const) {
    await a.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
    if (await a.getByText('Dovan', { exact: true }).isVisible().catch(() => false)) break;
  }
  await expect(a.getByText('Dovan', { exact: true })).toBeVisible();
  await expect(a.getByRole('button', { name: "Make this today's goal instead" })).toBeVisible();
  await a.screenshot({ path: 'test-results/goal-tapped-name.png' });
  await toHere.click();
  await expect(a.getByText('Directions to Dovan, on this phone only')).toBeVisible();
  await expect(directions).toContainText('the way to Dovan', { timeout: 20_000 });
  await expect(directions).toContainText(/Dovan: 8\.\d km to go/);
  await a.screenshot({ path: 'test-results/goal-directions-to.png' });
  // Stopping them hands the directions back to the goal.
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Find a place', exact: true }).click();
  await a.getByLabel('Place name').fill('Dovan');
  await a.getByRole('dialog').getByRole('button', { name: /^Dovan/ }).first().click();
  await a.getByRole('button', { name: 'Stop directions to here' }).click();
  await expect(directions).toContainText('Ghandruk to Bamboo', { timeout: 20_000 });

  // The home screen: the goal first, with its time and progress; the plan underneath, unchanged.
  await a.goto('/');
  const goal = a.getByRole('region', { name: "Today's goal" });
  await expect(goal).toContainText('Ghandruk to Bamboo');
  await expect(goal).toContainText(/Set by you at \d+:\d\d [AP]M, for the whole group\. The plan is not changed\./);
  await expect(goal.getByRole('group', { name: 'Walking time' })).toContainText(/From where you are: 6\.3 km to go, about 3 h 30 min\./, { timeout: 20_000 });
  await expect(goal.getByRole('progressbar', { name: "Today's walk" })).toHaveAttribute('aria-valuenow', '65');
  await expect(goal).toContainText(/11 km done, 6\.3 km to go, about 3 h 30 min of walking/);
  await expect(a.getByText('In the plan for today')).toBeVisible();
  await goal.scrollIntoViewIfNeeded();
  await a.screenshot({ path: 'test-results/goal-home.png' });

  // Everyone has it: the other phone, which shares no position, sees the same goal and the whole of the walk.
  const theirs = b.getByRole('region', { name: "Today's goal" });
  await expect(theirs).toContainText('Ghandruk to Bamboo', { timeout: 20_000 });
  await expect(theirs).toContainText(/Set by Asha at/);
  await expect(theirs.getByRole('group', { name: 'Walking time' })).toContainText(/18 km on the trail, about \d+ h( \d+ min)? of walking/);
  await theirs.scrollIntoViewIfNeeded();
  await b.screenshot({ path: 'test-results/goal-home-other.png' });

  // Anyone can take it away, and the plan's own walk counts again on every phone.
  await theirs.getByRole('button', { name: 'Remove goal' }).click();
  await expect(b.getByRole('region', { name: "Today's goal" })).toHaveCount(0);
  await expect(a.getByRole('region', { name: "Today's goal" })).toHaveCount(0, { timeout: 20_000 });
  await expect(a.getByRole('group', { name: 'Walking time' })).toContainText('10 km on the trail, about 6 h of walking');
  await phone.close();
  await other.close();
});

test('a recording can be paused: nothing is added and its clock stands still, Resume carries on, and walking on while paused carries it on by itself with the gap filled in along the trail', async ({ browser }) => {
  const invite = freshTrip();
  // At Chhomrong, the end of today's walk in the plan.
  const phone = await browser.newContext({ timezoneId: 'Asia/Kathmandu', permissions: ['geolocation'], geolocation: { latitude: 28.4162, longitude: 83.8196, accuracy: 8 } });
  const a = await join_(phone, invite, 'Asha');
  await a.goto('/map');
  await a.getByRole('button', { name: /Download the map/ }).click();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  await a.waitForTimeout(2000);
  await a.getByRole('button', { name: 'Start recording my walk' }).click();
  const panel = a.getByRole('status', { name: 'Recording your walk' });
  await expect(panel).toBeVisible();
  for (let step = 1; step <= 3; step++) {
    await phone.setGeolocation({ latitude: 28.4162 + step * 0.0001, longitude: 83.8196 + step * 0.0001, accuracy: 8 });
    await a.waitForTimeout(700);
  }
  // The way to where the recording began is filled in first, so the distance is already some kilometres.
  await expect(panel).toContainText(/7\.9 km/, { timeout: 10_000 });

  // Pause: the panel says so, and neither the distance nor the time moves, though the phone does a little.
  await panel.getByRole('button', { name: 'Pause recording' }).click();
  const paused = a.getByRole('status', { name: 'Recording paused' });
  await expect(paused).toContainText('Paused: nothing is added. It carries on by itself once you walk on.');
  const stood = await paused.locator('dl').innerText();
  await phone.setGeolocation({ latitude: 28.4162 + 0.0006, longitude: 83.8196 + 0.0006, accuracy: 8 });
  await a.waitForTimeout(2500);
  expect(await paused.locator('dl').innerText()).toBe(stood);
  await a.screenshot({ path: 'test-results/walk-paused.png' });
  // Made small, and on other screens, it still says it is paused.
  await paused.getByRole('button', { name: 'Make this smaller' }).click();
  await expect(a.getByRole('button', { name: /Recording paused: 7\.9 km/ })).toContainText('Paused');
  await a.getByRole('button', { name: /Recording paused: .*Show details/ }).click();

  // Resume by hand: recording again, and the short way moved meanwhile is simply walked on from.
  await paused.getByRole('button', { name: 'Resume recording' }).click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Pause recording' })).toBeVisible();

  // Paused again and forgotten: once the phone is well along the trail (Lower Sinuwa, 2.8 km on), the recording
  // carries on by itself, and the way there is filled in along the trail.
  await panel.getByRole('button', { name: 'Pause recording' }).click();
  await expect(paused).toBeVisible();
  const legs = JSON.parse(readFileSync(join(ROOT, 'apps/web/src/data/route.json'), 'utf8')) as { from: string; to: string; line: [number, number, number][] }[];
  const sinuwa = legs.find((l) => l.from === 'chhomrong' && l.to === 'lower-sinuwa')!.line.at(-1)!;
  await phone.setGeolocation({ latitude: sinuwa[1], longitude: sinuwa[0], accuracy: 8 });
  await expect(a.getByText('Recording again: you have walked on from where you paused')).toBeVisible({ timeout: 10_000 });
  await expect(panel).toContainText(/1[01] km/, { timeout: 10_000 });
  await a.screenshot({ path: 'test-results/walk-resumed.png' });

  await panel.getByRole('button', { name: 'Stop recording' }).click();
  await expect(a.getByText(/Walk saved: 1[01] km in \d+:\d\d/)).toBeVisible();
  await phone.close();
});

test('directions on the trail: switched on from the map menu, they show what comes next, say it shortly before, turn round with the walker, and can be silenced or switched off', async ({ browser }) => {
  const invite = freshTrip();
  // The trail from Chhomrong to Lower Sinuwa, as the app has it.
  const legs = JSON.parse(readFileSync(join(ROOT, 'apps/web/src/data/route.json'), 'utf8')) as { from: string; to: string; line: [number, number, number][] }[];
  const trail = legs.find((l) => l.from === 'chhomrong' && l.to === 'lower-sinuwa')!.line;
  /** The point of that trail about `m` metres before Lower Sinuwa. */
  const before = (m: number) => {
    let walked = 0;
    for (let i = trail.length - 1; i > 0; i--) {
      walked += Math.hypot((trail[i]![0] - trail[i - 1]![0]) * 97_900, (trail[i]![1] - trail[i - 1]![1]) * 110_540);
      if (walked >= m) return { latitude: trail[i - 1]![1], longitude: trail[i - 1]![0], accuracy: 8 };
    }
    return { latitude: trail[0]![1], longitude: trail[0]![0], accuracy: 8 };
  };
  // 1.4 km past Chhomrong, near the bottom of the way down to the river.
  const phone = await browser.newContext({ permissions: ['geolocation'], geolocation: { latitude: 28.42618, longitude: 83.82264, accuracy: 8 } });
  // A test cannot listen, so what the app asks the phone's voice to say is written down instead.
  await phone.addInitScript(() => {
    const w = window as unknown as { __said: string[] };
    w.__said = [];
    SpeechSynthesis.prototype.speak = function (words: SpeechSynthesisUtterance) {
      w.__said.push(words.text);
    };
  });
  const a = await join_(phone, invite, 'Asha');
  const said = () => a.evaluate(() => (window as unknown as { __said: string[] }).__said);

  await a.goto('/map');
  await a.getByRole('button', { name: /Download the map/ }).click();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Routes', exact: true }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Use Jhinu Danda to Base Camp for the group' }).click();
  await a.keyboard.press('Escape');

  // Off until asked for. Switched on from the three dots, where the whole menu still fits the screen.
  const card = a.getByRole('region', { name: 'Directions' });
  await expect(card).toHaveCount(0);
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.screenshot({ path: 'test-results/directions-menu.png' });
  await a.getByRole('button', { name: 'Turn directions on' }).click();
  await expect(card).toContainText('Jhinu Danda to Base Camp');
  // The climb out of the river is about 100 m ahead, so it is said straight away, after the hello.
  await expect(card).toContainText(/In \d+ m: Climb of 630 m/, { timeout: 20_000 });
  await expect(card).toContainText('Over 4.8 km, about 2 h 45 min');
  // The day's stop is not ahead on this route, so what is left is counted to the next village.
  await expect(card).toContainText(/Lower Sinuwa: 1\.\d km to go, about 1 h/);
  await expect.poll(said).toEqual(['Directions on.', expect.stringMatching(/^Following Jhinu Danda to Base Camp\. In about 100 metres: The trail climbs 630 metres over 4\.8 kilometres\. About 2 hours 45 minutes\.$/)]);
  await a.screenshot({ path: 'test-results/directions-card.png' });

  // Coming up to the village: it is named once, and the card says how much of the climb is left.
  await phone.setGeolocation(before(80));
  await expect.poll(said, { timeout: 20_000 }).toHaveLength(3);
  expect((await said())[2]).toMatch(/^In about 100 metres: Lower Sinuwa\.$/);
  await expect(card).toContainText(/Lower Sinuwa/);
  await expect(card).toContainText(/Climbing: [\d,]+ m more up, over \d\.\d km/);
  await phone.setGeolocation(before(60));
  await a.waitForTimeout(1500);
  expect(await said()).toHaveLength(3);
  await a.screenshot({ path: 'test-results/directions-climbing.png' });

  // The voice has its own switch on the card. Turning back, the directions turn round too, in silence.
  await card.getByRole('button', { name: 'Turn the voice off' }).click();
  await phone.setGeolocation(before(500));
  await expect(card).toContainText('Jhinu Danda to Base Camp, the other way', { timeout: 20_000 });
  await expect(card).toContainText(/Descent of|Climb of|Chhomrong/);
  expect(await said()).toHaveLength(3);
  // Switched back on, it says where things stand.
  await card.getByRole('button', { name: 'Turn the voice on' }).click();
  await expect.poll(said).toHaveLength(4);

  // The app's Mute silences the voice as well, and the card says why its button does nothing.
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Mute sounds' }).click();
  await expect(card.getByRole('button', { name: 'Turn the voice on' })).toBeVisible();
  await card.getByRole('button', { name: 'Turn the voice on' }).click();
  await expect(a.getByText("The app's sounds are muted. Turn sounds on in the three-dots menu first.")).toBeVisible();

  // Off again from the card; the same switch is in Settings.
  await card.getByRole('button', { name: 'Turn directions off' }).click();
  await expect(card).toHaveCount(0);
  await a.goto('/settings');
  const inSettings = a.getByRole('switch', { name: /Directions on the trail/ });
  await expect(inSettings).not.toBeChecked();
  await expect(a.getByRole('switch', { name: /Speak the directions/ })).toHaveCount(0);
  await inSettings.click();
  await expect(a.getByRole('switch', { name: /Speak the directions/ })).toBeChecked();
  await a.screenshot({ path: 'test-results/directions-settings.png', fullPage: true });
  await phone.close();

  // Every so often (half an hour; a few seconds here) it also says how far is left to the day's stop.
  // This phone is on today's walk from the plan, part of the way up from Kimrong Khola to Chhomrong.
  const climb = legs.find((l) => l.from === 'kimrong-khola' && l.to === 'chhomrong')!.line;
  const on = (i: number) => ({ latitude: climb[i]![1], longitude: climb[i]![0], accuracy: 8 });
  const half = Math.floor(climb.length / 2);
  const second = await browser.newContext({ permissions: ['geolocation'], geolocation: on(half) });
  await second.addInitScript(() => {
    const w = window as unknown as { __said: string[] };
    w.__said = [];
    SpeechSynthesis.prototype.speak = function (words: SpeechSynthesisUtterance) {
      w.__said.push(words.text);
    };
    localStorage.setItem('trek.directionsEvery', '0.05');
  });
  const b = await join_(second, invite, 'Bina');
  const heard = () => b.evaluate(() => (window as unknown as { __said: string[] }).__said);
  await b.goto('/settings');
  await b.getByRole('switch', { name: /Directions on the trail/ }).click();
  await expect.poll(heard, { timeout: 20_000 }).toEqual(['Directions on.', expect.stringMatching(/^Following Ghandruk to Chhomrong\./)]);
  await b.waitForTimeout(3500);
  await second.setGeolocation(on(half + 12));
  await expect.poll(async () => (await heard()).at(-1), { timeout: 40_000 }).toMatch(/^(\d+ metres|\d(\.\d)? kilometres) to go to Chhomrong, about (\d+ hours?( \d+ minutes)?|\d+ minutes)\./);
  await b.goto('/map');
  await b.getByRole('button', { name: /Download the map/ }).click();
  await b.locator('canvas').waitFor({ timeout: 120_000 });
  await expect(b.getByRole('region', { name: 'Directions' })).toContainText(/Chhomrong: \d\.\d km to go, about/, { timeout: 20_000 });
  await b.screenshot({ path: 'test-results/directions-to-go.png' });
  await second.close();
});

test('a recording reads as one unbroken walk: the way to where it began is filled in along the trail, and it carries on by itself after the app was closed, filling in the gap', async ({ browser }) => {
  const invite = freshTrip();
  // Today's walk in the plan is Ghandruk to Chhomrong. The phone is already half way up the last climb when recording starts.
  const legs = JSON.parse(readFileSync(join(ROOT, 'apps/web/src/data/route.json'), 'utf8')) as { from: string; to: string; line: [number, number, number][] }[];
  const climb = legs.find((l) => l.from === 'kimrong-khola' && l.to === 'chhomrong')!.line;
  const on = (i: number) => ({ latitude: climb[i]![1], longitude: climb[i]![0], accuracy: 8 });
  const half = Math.floor(climb.length / 2);
  const phone = await browser.newContext({ permissions: ['geolocation'], geolocation: on(half) });
  const a = await join_(phone, invite, 'Asha');
  await a.goto('/map');
  await a.getByRole('button', { name: /Download the map/ }).click();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  await a.waitForTimeout(1500);

  // Ghandruk to Komrong Danda (3.5 km), on to Kimrong Khola (2.3 km) and half of the 4.2 km climb: about 8 km before a step is recorded.
  await a.getByRole('button', { name: 'Start recording my walk' }).click();
  const panel = a.getByRole('status', { name: 'Recording your walk' });
  // (The test's pretend GPS only speaks when the position changes, so the phone takes a step.)
  await phone.setGeolocation(on(half + 1));
  await expect(panel).toContainText(/[78]\.\d km/, { timeout: 15_000 });
  const before = Number(/(\d+\.\d) km/.exec((await panel.textContent()) ?? '')![1]);
  await a.screenshot({ path: 'test-results/walk-filled-in.png' });

  // The app is closed, the walker carries on up the trail, and the app is opened again further along.
  await a.waitForTimeout(1500);
  await phone.setGeolocation(on(half + 60));
  await a.reload();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  await expect(a.getByText('Recording your walk again, from where it stopped')).toBeVisible({ timeout: 20_000 });
  await phone.setGeolocation(on(half + 61));
  // The recording is the same one, and has grown by the stretch walked while the app was closed.
  await expect.poll(async () => Number(/(\d+\.\d) km/.exec((await a.getByRole('button', { name: /Recording your walk: / }).or(panel).first().textContent()) ?? '')?.[1] ?? 0), { timeout: 20_000 }).toBeGreaterThan(before + 0.4);
  await a.screenshot({ path: 'test-results/walk-carried-on.png' });
  const showAll = a.getByRole('button', { name: /Recording your walk: .*Show details/ });
  if (await showAll.isVisible()) await showAll.click();
  await panel.getByRole('button', { name: 'Stop recording' }).click();
  await expect(a.getByText(/Walk saved: (8|9)\.\d km/)).toBeVisible();

  // One walk in the list, not two; and once stopped, opening the app again does not start it up.
  await a.getByRole('button', { name: 'Map tools' }).click();
  await a.getByRole('button', { name: 'Recorded walks' }).click();
  await expect(a.getByRole('dialog').getByRole('listitem')).toHaveCount(1);
  await a.reload();
  await a.locator('canvas').waitFor({ timeout: 120_000 });
  await a.waitForTimeout(2500);
  await expect(a.getByRole('button', { name: 'Start recording my walk' })).toBeVisible();
  await phone.close();
});
