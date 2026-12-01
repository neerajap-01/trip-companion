// Re-verify every emergency number against the pages it was researched from.
// A number counts as verified on a page if its digits appear there (Devanagari digits normalised).
// Entries with no verified number on any listed page are demoted to `unconfirmed`.
// Output: out/emergency.json
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHECKED, ENTRIES, UNCONFIRMED } from '../config/emergency.sources.mjs';
import { OUT_DIR, cachedFetch, writeJson } from './lib.mjs';

const DEVANAGARI = '०१२३४५६७८९';
function normalise(text) {
  return text.replace(/[०-९]/g, (d) => String(DEVANAGARI.indexOf(d)));
}

function pdfToText(buf) {
  // Uses `pdftotext` if present (poppler); otherwise the PDF cannot be machine-checked.
  try {
    const dir = mkdtempSync(join(tmpdir(), 'pdf-'));
    const f = join(dir, 'x.pdf');
    writeFileSync(f, buf);
    const out = execFileSync('pdftotext', ['-layout', f, '-'], { encoding: 'utf8' });
    rmSync(dir, { recursive: true, force: true });
    return out;
  } catch { return null; }
}

const pageCache = new Map();
async function pageText(url) {
  if (pageCache.has(url)) return pageCache.get(url);
  let text = null, error = null;
  try {
    const buf = await cachedFetch('web', [url], { as: 'buffer', retries: 2, timeoutMs: 60000, headers: { Accept: 'text/html,application/pdf,*/*' } });
    if (buf.subarray(0, 5).toString() === '%PDF-') {
      text = pdfToText(buf);
      if (text === null) error = 'PDF (pdftotext not available, not machine-checkable)';
    } else text = buf.toString('utf8');
  } catch (e) { error = e.message.slice(0, 120); }
  const r = { text: text === null ? null : normalise(text), error };
  pageCache.set(url, r);
  return r;
}

function digitsOf(phone) {
  const d = phone.replace(/\D/g, '');
  if (d.length <= 4) return { short: d };
  // drop trunk "0" of area code (01-xxxxxxx, 061-xxxxxx) and keep the subscriber part
  if (d.startsWith('01')) return { core: d.slice(2) }; // Kathmandu valley 01-xxxxxxx
  if (d.startsWith('0')) return { core: d.slice(3) }; // other areas 0NN-xxxxxx (Pokhara 061)
  return { core: d };
}

function found(text, phone) {
  const { short, core } = digitsOf(phone);
  if (short) return new RegExp(`(^|[^0-9])${short}([^0-9]|$)`).test(text);
  // collapse common separators between digits, then search the subscriber digits
  const stream = text.replace(/(?<=\d)[\s\-–./()]+(?=\d)/g, '');
  return stream.includes(core);
}

const confirmed = [];
const demoted = [];
for (const e of ENTRIES) {
  const checks = [];
  for (const url of e.sources) {
    const { text, error } = await pageText(url);
    if (!text) { checks.push({ url, ok: null, error }); continue; }
    const hits = e.phones.filter((p) => found(text, p));
    checks.push({ url, ok: hits.length === e.phones.length, found: hits });
  }
  const verifiedPhones = e.phones.filter((p) => checks.some((c) => c.found?.includes(p)));
  const sourcesOk = checks.filter((c) => c.found?.length);
  const entry = {
    name: e.name,
    phone: verifiedPhones.join(' / '),
    phone_e164: verifiedPhones.map((p) => (p.replace(/\D/g, '').length <= 4 ? p : '+977' + p.replace(/\D/g, '').replace(/^0/, ''))),
    what_for: e.what_for,
    source_url: sourcesOk[0]?.url ?? e.sources[0],
    other_sources: sourcesOk.slice(1).map((c) => c.url),
    sources_agreeing: sourcesOk.length,
    checked: CHECKED,
    ...(e.note ? { note: e.note } : {}),
  };
  const missing = e.phones.filter((p) => !verifiedPhones.includes(p));
  if (missing.length) entry.not_found_on_sources = missing;
  if (verifiedPhones.length) confirmed.push(entry);
  else demoted.push({ name: e.name, phone: e.phones.join(' / '), what_for: e.what_for, source_url: e.sources[0], checked: CHECKED,
    note: `Not found by the re-check on: ${checks.map((c) => `${c.url} (${c.error ?? 'digits not on page'})`).join('; ')}. ${e.note ?? ''}`.trim() });
  console.log(`${verifiedPhones.length ? 'OK ' : 'XX '} ${e.name}: ${checks.map((c) => (c.ok === null ? '?' : c.ok ? '✓' : `partial(${c.found.length}/${e.phones.length})`)).join(' ')}`);
}

await writeJson(join(OUT_DIR, 'emergency.json'), {
  generated: CHECKED,
  how_verified: 'Researched by web search on the checked date; then scripts/06-emergency.mjs re-fetched every source page and kept only numbers whose digits appear on at least one source. sources_agreeing = how many listed pages show the number.',
  warning: 'Numbers change (Kathmandu and Pokhara landlines were renumbered). Re-check before departure. On the trail, phone signal is patchy; lodge owners and ACAP checkposts can relay. Helicopter evacuation is arranged through your travel insurer\'s assistance line, which is per-person and entered in the app, not stored here.',
  entries: confirmed,
  unconfirmed: [...demoted, ...UNCONFIRMED.map((u) => ({ ...u, checked: CHECKED }))],
});
console.log(`emergency.json: ${confirmed.length} confirmed, ${demoted.length + UNCONFIRMED.length} unconfirmed`);
