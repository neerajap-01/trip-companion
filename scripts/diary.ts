/**
 * Read the diaries of faults that the devices of a trip have sent in.
 *
 *   node scripts/diary.ts <invite-link> [--since 2026-12-04] [--area nearby]
 *   (the creator key is read from the CREATOR_KEY environment variable)
 *
 * Prints every line, oldest first, one device after another being told apart by a short tag.
 * A line says what happened on a device (a link that failed, a microphone refused, an error),
 * never what anyone wrote or said.
 */
const args = process.argv.slice(2);
const link = args[0];
const option = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const match = /^(https?:\/\/[^/]+)\/join#t=([^&]+)&k=(.+)$/.exec(link ?? '');
if (!match) throw new Error('Usage: node scripts/diary.ts <invite-link> [--since YYYY-MM-DD] [--area name]');
const [, server, trip, key] = match;
const since = option('--since');
const area = option('--area');

interface Piece {
  device: string;
  agent: string;
  received: number;
  lines: { at: number; area: string; event: string; data?: Record<string, unknown> }[];
}
const pieces: Piece[] = [];
let cursor: string | null = null;
do {
  const query = new URLSearchParams({ ...(since ? { since } : {}), ...(cursor ? { cursor } : {}) });
  const res = await fetch(`${server}/api/trips/${trip}/diary?${query}`, { headers: { Authorization: `Bearer ${key}`, 'X-Creator-Key': process.env.CREATOR_KEY ?? '' } });
  if (!res.ok) throw new Error(`Could not read the diaries: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { pieces: Piece[]; cursor: string | null };
  pieces.push(...body.pieces);
  cursor = body.cursor;
} while (cursor);

const devices = new Map<string, string>();
for (const piece of pieces) if (!devices.has(piece.device)) devices.set(piece.device, piece.agent);
console.log(`${pieces.length} pieces from ${devices.size} devices`);
for (const [device, agent] of devices) console.log(`  ${device.slice(0, 6)}  ${agent}`);
console.log('');
const lines = pieces.flatMap((p) => p.lines.map((l) => ({ ...l, device: p.device.slice(0, 6) }))).filter((l) => !area || l.area === area);
lines.sort((a, b) => a.at - b.at);
for (const l of lines) console.log(`${new Date(l.at).toISOString().replace('T', ' ').slice(0, 19)}  ${l.device}  ${l.area.padEnd(7)} ${l.event}${l.data ? `  ${JSON.stringify(l.data)}` : ''}`);
