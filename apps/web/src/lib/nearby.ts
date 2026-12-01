/**
 * Nearby mode: phones on the same Wi-Fi or hotspot talk to each other directly, with no internet and
 * no server. Trip changes, "I am talking" signals and live walkie-talkie audio all travel over it.
 *
 * How two phones find each other with no server: browsers can open a direct connection (WebRTC) once
 * each has been handed a short description of the other. Normally a server passes those descriptions
 * along. Here they are shown as QR codes: phone A shows its code, phone B scans it and shows a reply
 * code, phone A scans that. After that the two are linked until one closes the app or walks away.
 *
 * One phone can link to several others. It then passes signals and audio between them, so three
 * phones need only two pairings (both with the same phone), not three.
 */
import { TYPES, type DeviceInfo, type Op, type Vector } from '@trek/core';
import { describeDevice, DEVICE } from './device.ts';
import { db } from './db.ts';
import { createStore } from './prefs.ts';
import { commit, getDeviceId, onLocalChange, opsSince, receive } from './store.ts';
import { deliverAudio, deliverSignal, onSignal, sendSignal, serverKnows, serverOnlineMembers, setNearbyLink, setNearbyOnline } from './sync.ts';
import { note } from './diary.ts';

interface Peer {
  id: number;
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  /** Member id, once they have proved they are in the same trip. */
  member: string;
  /** Who they say they can reach (themselves and their own direct links). */
  roster: string[];
  /** The list last sent to them, so it is only sent again when it changes. */
  told: string;
  /** Settles when this particular link is up and proven (the member id), or has failed (null). */
  linked: Promise<string | null>;
  settle: (member: string | null) => void;
  /** How it was started, for the diary: by QR code, short code, or by itself through the server. */
  way: string;
  /**
   * Until this time a link that looks dead is kept open. Pairing by hand waits on a person (scanning
   * a reply, typing a code), and the phones may only find each other once they have.
   */
  patientUntil: number;
}

type Message =
  | { t: 'hello'; member: string; proof: string }
  /** "This is what I hold": the receiver answers with whatever is missing from it. */
  | { t: 'have'; vector: Vector; server?: Vector }
  /** "I have something new": the receiver answers with its own "have". */
  | { t: 'news' }
  | { t: 'ops'; ops: Op[] }
  | { t: 'signal'; from: string; data: unknown }
  | { t: 'roster'; members: string[] }
  /** "I am unlinking": the receiver drops the link at once. `pause`: a person pressed Unlink, so do not link to that phone by itself again. */
  | { t: 'bye'; pause?: boolean };

/** Switched on with localStorage 'trek.debugNearby' = '1', for working out why two phones will not link. */
const log = (...parts: unknown[]) => {
  try {
    if (localStorage.getItem('trek.debugNearby') === '1') console.log('[nearby]', ...parts);
  } catch {
    /* no storage */
  }
};

const peers = new Set<Peer>();
let nextId = 1;
let trip = '';
let me = '';

/** Members linked directly to this phone, for the screen that lists them. */
export const nearbyPeers = createStore<string[]>([]);

/**
 * A person who pressed Unlink expects the phones to stay unlinked, so linking by itself (autoLink)
 * pauses: on this phone after Unlink here, and on the other phone towards this one once it hears so.
 * In memory only: reopening the app, or linking by hand on this phone, ends the pause.
 */
let pausedHere = false;
const pausedWith = new Set<string>();
/** True while linking by itself is paused on this phone, for the Nearby screen. */
export const autoLinkPaused = createStore(false);
const showPaused = () => autoLinkPaused.set(pausedHere || pausedWith.size > 0);

function publish(): void {
  const direct = [...peers].filter((p) => p.member).map((p) => p.member);
  nearbyPeers.set([...new Set(direct)]);
  const reachable = new Set<string>(direct);
  for (const p of peers) if (p.member) for (const m of p.roster) reachable.add(m);
  reachable.delete(me);
  setNearbyOnline([...reachable]);
  // Tell each linked phone who can be reached through this one.
  for (const p of peers) {
    if (!p.member) continue;
    const members = [me, ...direct.filter((m) => m !== p.member)].sort();
    if (members.join() === p.told) continue;
    p.told = members.join();
    send(p, { t: 'roster', members });
  }
}

function send(peer: Peer, message: Message): void {
  if (peer.channel?.readyState === 'open') peer.channel.send(JSON.stringify(message));
}

async function proofFor(tripId: string): Promise<string> {
  const row = await db.trips.get(tripId);
  const bytes = new TextEncoder().encode(`${row?.key ?? ''}:nearby:${tripId}`);
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Send a peer whatever they are missing, in pieces small enough for the link. */
async function sendMissing(peer: Peer, theirs: Vector): Promise<void> {
  const ops = await opsSince(trip, theirs, 80);
  if (ops.length === 0) return;
  let batch: Op[] = [];
  let size = 0;
  for (const op of ops) {
    const length = JSON.stringify(op).length;
    if (batch.length > 0 && size + length > 40_000) break;
    batch.push(op);
    size += length;
  }
  send(peer, { t: 'ops', ops: batch });
  // They answer with a new "have" once these are stored, which brings the next piece.
  batch = [];
}

async function announceHave(only?: Peer): Promise<void> {
  const row = await db.trips.get(trip);
  if (!row) return;
  for (const p of only ? [only] : peers) if (p.member) send(p, { t: 'have', vector: row.vector, server: row.serverVector });
}

/**
 * A linked phone says what the server holds. Whatever of that this phone holds too has therefore
 * reached the server (through the other phone's internet), and stops counting as "waiting" here.
 * Returns true if that was news.
 */
async function learnServer(theirs: Vector | undefined): Promise<boolean> {
  if (!theirs || typeof theirs !== 'object') return false;
  return db.transaction('rw', db.trips, async () => {
    const row = await db.trips.get(trip);
    if (!row) return false;
    const serverVector = { ...row.serverVector };
    let news = false;
    for (const [device, n] of Object.entries(theirs)) {
      if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) continue;
      // Only as far as this phone holds the same changes: a number alone proves nothing about ones it lacks.
      const known = Math.min(n, row.vector[device] ?? 0);
      if (known > (serverVector[device] ?? 0)) {
        serverVector[device] = known;
        news = true;
      }
    }
    if (news) await db.trips.update(trip, { serverVector });
    return news;
  });
}

async function onMessage(peer: Peer, raw: unknown): Promise<void> {
  // A link already let go (unlinking waits a moment before closing it) is not listened to any more.
  if (!peers.has(peer)) return;
  if (raw instanceof ArrayBuffer) {
    // Live audio: one byte saying how long the speaker's id is, the id, then the sound.
    if (!peer.member) return;
    const bytes = new Uint8Array(raw);
    const idLength = bytes[0] ?? 0;
    if (bytes.length <= 1 + idLength) return;
    const from = new TextDecoder().decode(bytes.subarray(1, 1 + idLength));
    if (from === me) return;
    deliverAudio(from, bytes.subarray(1 + idLength));
    // Pass on what the linked phone itself said (not what it merely passed on), so it is never sent in circles.
    if (from === peer.member) for (const other of peers) if (other !== peer && other.member && other.channel?.readyState === 'open') other.channel.send(raw);
    return;
  }
  let message: Message;
  try {
    message = JSON.parse(String(raw)) as Message;
  } catch {
    return;
  }
  if (message.t !== 'signal') log('peer', peer.id, 'got', message.t);
  if (message.t === 'hello') {
    // Only phones holding this trip's key can produce the proof.
    if (message.proof !== (await proofFor(trip)) || typeof message.member !== 'string' || !message.member) return peer.pc.close();
    const byHand = !peer.way.startsWith('auto');
    // A link made by itself that was already under way when someone pressed Unlink is not kept.
    if (!byHand && (pausedHere || pausedWith.has(message.member))) return drop(peer);
    if (byHand) {
      pausedHere = false;
      pausedWith.clear();
      showPaused();
    }
    peer.member = message.member;
    peer.patientUntil = 0; // linked: from here a dead link is simply dropped
    note('nearby', 'linked', { way: peer.way, peer: peer.id });
    peer.settle(message.member);
    publish();
    // Each side says what it holds, so each gets what it lacks.
    return announceHave(peer);
  }
  if (!peer.member) return;
  if (message.t === 'bye') {
    note('nearby', 'other-phone-unlinked', { way: peer.way, peer: peer.id, byHand: !!message.pause });
    if (message.pause) {
      pausedWith.add(peer.member);
      showPaused();
    }
    return drop(peer);
  }
  if (message.t === 'have') {
    // Pass the news along to any other linked phone, then send what this one lacks.
    if (await learnServer(message.server)) for (const other of peers) if (other !== peer && other.member) void announceHave(other);
    return sendMissing(peer, message.vector ?? {});
  }
  if (message.t === 'news') return announceHave(peer);
  if (message.t === 'ops') {
    const { accepted } = await receive(trip, message.ops ?? []);
    if (accepted === 0) return;
    // There may be more where that came from; and the other linked phones should hear of it too.
    await announceHave(peer);
    for (const other of peers) if (other !== peer && other.member) send(other, { t: 'news' });
    return;
  }
  if (message.t === 'roster') {
    const roster = Array.isArray(message.members) ? message.members.filter((m): m is string => typeof m === 'string') : [];
    if (roster.join() === peer.roster.join()) return;
    peer.roster = roster;
    return publish();
  }
  if (message.t === 'signal') {
    if (message.from === me) return;
    deliverSignal(message.from, message.data);
    if (message.from === peer.member) for (const other of peers) if (other !== peer) send(other, message);
  }
}

function drop(peer: Peer): void {
  peer.settle(null); // no effect if it had already linked
  if (!peers.delete(peer)) return;
  try {
    peer.pc.close();
  } catch {
    /* already closed */
  }
  publish();
}

function wire(peer: Peer, channel: RTCDataChannel): void {
  peer.channel = channel;
  channel.binaryType = 'arraybuffer';
  channel.onopen = async () => {
    log('peer', peer.id, 'channel open');
    send(peer, { t: 'hello', member: me, proof: await proofFor(trip) });
  };
  channel.onmessage = (event) => void onMessage(peer, event.data);
  channel.onclose = () => drop(peer);
  if (channel.readyState === 'open') void channel.onopen?.(new Event('open'));
}

function newPeer(way: string, certificate?: RTCCertificate, patientMs = 0): Peer {
  // No helper servers: on the same Wi-Fi the phones reach each other by their local addresses.
  const pc = new RTCPeerConnection({ iceServers: [], ...(certificate ? { certificates: [certificate] } : {}) });
  let settle: (member: string | null) => void = () => undefined;
  const linked = new Promise<string | null>((resolve) => (settle = resolve));
  const peer: Peer = { id: nextId++, pc, channel: null, member: '', roster: [], told: '', linked, settle, way, patientUntil: patientMs ? Date.now() + patientMs : 0 };
  peers.add(peer);
  pc.onconnectionstatechange = () => {
    log('peer', peer.id, 'connection', pc.connectionState, 'ice', pc.iceConnectionState);
    if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') note('nearby', `connection-${pc.connectionState}`, { way, peer: peer.id, linked: !!peer.member, waiting: Date.now() < peer.patientUntil });
    if (pc.connectionState === 'closed') return drop(peer);
    // While a person is still scanning or typing, "failed" only means "not found yet".
    if (pc.connectionState === 'failed' && Date.now() >= peer.patientUntil) drop(peer);
  };
  if (patientMs) setTimeout(() => !peer.member && drop(peer), patientMs);
  pc.onicecandidate = (event) => log('peer', peer.id, 'candidate', event.candidate?.candidate ?? '(end)');
  return peer;
}

/**
 * Browsers hide a phone's address on the local network unless the page is allowed to use the
 * microphone; a hidden address only works where the network can look up the stand-in name, which
 * many hotspots cannot. So where the microphone is already allowed (anyone who has used the
 * walkie-talkie or sent a voice message), it is opened for the moment the addresses are listed.
 * Returns a function that closes it again. Never asks for permission by itself.
 */
async function showAddresses(ask = false): Promise<() => void> {
  /** For the diary: what the browser says about the microphone permission, where it says anything. */
  const permission = async () => {
    try {
      return (await navigator.permissions.query({ name: 'microphone' as PermissionName })).state;
    } catch {
      return 'unknown';
    }
  };
  try {
    if (!ask) {
      const state = await permission();
      if (state !== 'granted') {
        note('nearby', 'microphone-not-open', { asked: false, permission: state });
        return () => undefined;
      }
    }
    // `ask`: the person is linking by hand, so the phone may put its "allow the microphone?" question.
    // (iPhones never report the microphone as already allowed, so without asking they always hide.)
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    note('nearby', 'microphone-open', { asked: ask, tracks: stream.getAudioTracks().filter((t) => t.readyState === 'live').length });
    return () => stream.getTracks().forEach((t) => t.stop());
  } catch (err) {
    note('nearby', ask ? 'microphone-not-allowed' : 'microphone-not-open', { asked: ask, why: String(err), permission: await permission() });
    return () => undefined;
  }
}

/** What a list of addresses says about where a phone can be found. Counts only; `kinds` names address ranges, never whole addresses. */
interface Addresses {
  /** Real IPv4 addresses other phones can use (not the phone's own loopback). */
  real: number;
  /** Stand-in names (".local") the browser gives out instead of the real address. */
  hidden: number;
  /** IPv6 addresses. Short codes cannot carry these. */
  v6: number;
  /** The address ranges seen, e.g. "192.168,local", for the diary. */
  kinds: string;
}

function rangeOf(address: string): string {
  if (/\.local$/i.test(address)) return 'local';
  if (address.includes(':')) return address === '::1' ? 'ipv6-loopback' : 'ipv6';
  const match = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(address);
  if (!match) return 'other';
  const [a, b] = [Number(match[1]), Number(match[2])];
  if (a === 192 && b === 168) return '192.168';
  if (a === 10) return '10';
  if (a === 172 && b >= 16 && b <= 31) return '172.16-31';
  if (a === 100 && b >= 64 && b <= 127) return '100.64';
  if (a === 169 && b === 254) return '169.254';
  if (a === 127) return '127';
  return 'other-ipv4';
}

/** Tally the reachable-on-this-network addresses in candidate lines (from a connection description, or one by one as they are found). */
function tally(lines: Iterable<string>): Addresses {
  let real = 0;
  let hidden = 0;
  let v6 = 0;
  const kinds = new Set<string>();
  for (const line of lines) {
    const match = /^(?:a=)?candidate:\S+ \d+ udp \d+ (\S+) \d+ typ host/i.exec(line);
    if (!match) continue;
    const kind = rangeOf(match[1]!);
    kinds.add(kind);
    if (kind === 'local') hidden++;
    else if (kind === 'ipv6') v6++;
    else if (kind !== '127' && kind !== 'ipv6-loopback' && kind !== 'other') real++;
  }
  return { real, hidden, v6, kinds: [...kinds].sort().join(',') };
}

/** What kinds of address a connection description lists: real ones other phones can use, and stand-in names. */
const addressesIn = (sdp: string): Addresses => tally(sdp.split(/\r?\n/));

/** Whether a phone can be found: by a usable address, only by a stand-in name, or not at all. */
export type Reach = 'ok' | 'hidden' | 'none';
const reachOf = (a: Addresses): Reach => (a.real > 0 || a.v6 > 0 ? 'ok' : a.hidden > 0 ? 'hidden' : 'none');

/** The kind of network the browser says it is on ("wifi", "cellular", ...), where it says. For the diary. */
function netType(): string | undefined {
  try {
    return (navigator as Navigator & { connection?: { type?: string } }).connection?.type;
  } catch {
    return undefined;
  }
}

export const HIDDEN_ADDRESS = `This ${DEVICE} hid its address. Let the app use the microphone when asked (only to show the address; nothing is recorded), then make a new code.`;
export const NO_ADDRESS = `This ${DEVICE} can’t be found on this network. This happens on a phone that shares its hotspot while it has no internet of its own. Phones that join its hotspot can still link with each other.`;
export const OTHER_NO_ADDRESS = 'The other phone can’t be found on this network. This happens on a phone that shares its hotspot while it has no internet of its own. Phones that join its hotspot can still link with each other.';
const BOTH_HIDDEN = 'Both phones hid their addresses, so they can’t find each other. On both, let the app use the microphone when asked (only to show the address; nothing is recorded), then start again with a new code.';
const NOT_LINKED = 'The phones didn’t link.';

/** A warning to show next to a code, given what is known about each phone; empty if nothing looks wrong. */
export function addressWarning(mine: Reach, theirs?: Reach): string {
  if (mine === 'none') return NO_ADDRESS;
  if (theirs === 'none') return OTHER_NO_ADDRESS;
  if (mine === 'hidden') return HIDDEN_ADDRESS;
  return '';
}

/** What to say when a QR pairing timed out, naming the phone at fault where that is known. */
export function timedOutMessage(mine: Reach, theirs: Reach | null): string {
  const warning = addressWarning(mine, theirs ?? undefined);
  if (warning) return `${NOT_LINKED} ${warning}`;
  return `${NOT_LINKED} Make sure both are joined to the same Wi-Fi or hotspot, then make a new code and try again. If it keeps failing, try a short code.`;
}

/** Wait until the phone has listed the addresses it can be reached at (or long enough). */
function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000);
    pc.addEventListener('icegatheringstatechange', () => pc.iceGatheringState === 'complete' && (clearTimeout(timer), resolve()));
  });
}

// ------------------------------------------------------------------ the codes shown as QR

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function pipe(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

/** A connection description squeezed into text short enough for a QR code. `kind` is o(ffer) or a(nswer). */
async function encode(kind: 'o' | 'a', sdp: string): Promise<string> {
  // Addresses reached over TCP are never needed between two phones on one Wi-Fi; leaving them out keeps the code small.
  const slim = sdp.split(/\r?\n/).filter((line) => line && !(line.startsWith('a=candidate') && / tcp /i.test(line))).join('\n');
  const bytes = new TextEncoder().encode(slim);
  if (typeof CompressionStream === 'undefined') return `TREK1${kind}p${b64(bytes)}`;
  return `TREK1${kind}z${b64(await pipe(bytes, new CompressionStream('deflate-raw')))}`;
}
async function decode(code: string, kind: 'o' | 'a'): Promise<string> {
  const match = /^TREK1([oa])([pz])([A-Za-z0-9_-]+)$/.exec(code.trim());
  if (!match) throw new Error('That is not a code from this app.');
  if (match[1] !== kind) throw new Error(kind === 'o' ? 'That is a reply code. Scan the first phone’s code here.' : 'That is a first code. Scan the other phone’s reply here.');
  const bytes = unb64(match[3]!);
  const plain = match[2] === 'z' ? await pipe(bytes, new DecompressionStream('deflate-raw')) : bytes;
  return `${new TextDecoder().decode(plain).split('\n').join('\r\n')}\r\n`;
}

// ------------------------------------------------------------------ pairing

function start(tripId: string, member: string): void {
  trip = tripId;
  me = member;
  setNearbyLink({
    signal: (data) => {
      for (const p of peers) if (p.member) send(p, { t: 'signal', from: me, data });
    },
    audio: (audio) => {
      const id = new TextEncoder().encode(me);
      const frame = new Uint8Array(1 + id.length + audio.length);
      frame[0] = id.length;
      frame.set(id, 1);
      frame.set(audio, 1 + id.length);
      let sent = false;
      for (const p of peers) {
        if (!p.member || p.channel?.readyState !== 'open') continue;
        // Live sound that cannot leave now is dropped, not queued (see sendAudio).
        if (p.channel.bufferedAmount > 16_000) continue;
        p.channel.send(frame);
        sent = true;
      }
      return sent;
    },
  });
}

let listening = false;
function listenForChanges(): void {
  if (listening) return;
  listening = true;
  onLocalChange((changed) => {
    if (changed === trip) for (const p of peers) if (p.member) send(p, { t: 'news' });
  });
  // This phone learned the server holds more (it has internet): the linked phones are told.
  serverKnows.subscribe(() => void announceHave());
}

export interface Invitation {
  /** Show this as a QR code to the phone that is joining. */
  code: string;
  /** Hand over the reply code scanned from the joining phone. Resolves with whether that phone can be found. */
  finish: (reply: string) => Promise<Reach>;
  cancel: () => void;
  /** Settles with the other person's id once this link is up, or null if it failed. Judged on this link alone: the two may already be linked another way. */
  linked: Promise<string | null>;
  /** Whether this phone listed a usable address. If only a hidden one, the link only works if the other phone lists a usable one; with none at all it cannot work. */
  reach: Reach;
}

/** How long a pairing done by hand waits for the people doing it. */
const HAND_MS = 4 * 60_000;

/** First phone, step 1: make the code the other phone scans. `byHand`: a person is doing this (not the app by itself). */
export async function invite(tripId: string, member: string, byHand = false): Promise<Invitation> {
  start(tripId, member);
  listenForChanges();
  const peer = newPeer(byHand ? 'qr-show' : 'auto-offer', undefined, byHand ? HAND_MS : 0);
  wire(peer, peer.pc.createDataChannel('trek', { ordered: true }));
  const hide = await showAddresses(byHand);
  await peer.pc.setLocalDescription(await peer.pc.createOffer());
  await gathered(peer.pc);
  hide();
  const mine = addressesIn(peer.pc.localDescription!.sdp);
  if (byHand) note('nearby', 'qr-code-made', { ...mine, net: netType(), gathering: peer.pc.iceGatheringState });
  return {
    code: await encode('o', peer.pc.localDescription!.sdp),
    finish: async (reply) => {
      const sdp = await decode(reply, 'a');
      const theirs = addressesIn(sdp);
      if (byHand) note('nearby', 'qr-reply-taken', { ...theirs, mineReal: mine.real, mineV6: mine.v6 });
      await peer.pc.setRemoteDescription({ type: 'answer', sdp });
      return reachOf(theirs);
    },
    cancel: () => drop(peer),
    linked: peer.linked,
    reach: reachOf(mine),
  };
}

/** Second phone: take the first phone's code and return the reply code to show back to it. */
export async function join(tripId: string, member: string, code: string, byHand = false): Promise<{ reply: string; cancel: () => void; linked: Promise<string | null>; reach: Reach; theirs: Reach }> {
  const sdp = await decode(code, 'o');
  start(tripId, member);
  listenForChanges();
  const peer = newPeer(byHand ? 'qr-scan' : 'auto-answer', undefined, byHand ? HAND_MS : 0);
  peer.pc.ondatachannel = (event) => wire(peer, event.channel);
  const hide = await showAddresses(byHand);
  try {
    await peer.pc.setRemoteDescription({ type: 'offer', sdp });
    await peer.pc.setLocalDescription(await peer.pc.createAnswer());
  } catch (err) {
    drop(peer);
    hide();
    note('nearby', 'code-refused', { why: String(err) });
    throw new Error('That code could not be used. Ask the other phone to make a new one.');
  }
  await gathered(peer.pc);
  hide();
  const theirs = addressesIn(sdp);
  const mine = addressesIn(peer.pc.localDescription!.sdp);
  if (byHand) {
    note('nearby', 'qr-reply-made', {
      real: mine.real,
      hidden: mine.hidden,
      v6: mine.v6,
      kinds: mine.kinds,
      theirsReal: theirs.real,
      theirsHidden: theirs.hidden,
      theirsV6: theirs.v6,
      theirsKinds: theirs.kinds,
      net: netType(),
      gathering: peer.pc.iceGatheringState,
    });
  }
  const [myReach, theirReach] = [reachOf(mine), reachOf(theirs)];
  if (byHand && myReach !== 'ok' && theirReach !== 'ok') {
    // Neither phone gave an address the other can use (a stand-in name cannot be looked up on a phone hotspot). It will not link; say so now.
    drop(peer);
    throw new Error(myReach === 'none' ? NO_ADDRESS : theirReach === 'none' ? OTHER_NO_ADDRESS : BOTH_HIDDEN);
  }
  return { reply: await encode('a', peer.pc.localDescription!.sdp), cancel: () => drop(peer), linked: peer.linked, reach: myReach, theirs: theirReach };
}

// ------------------------------------------------------------------ short typed codes
//
// A QR code is long because it carries two things: who the phone is (a certificate fingerprint, which
// is what keeps the link private) and where it is on the network. The first cannot be made shorter.
// But it does not have to travel in the code: each device keeps one certificate and, while it has
// internet, publishes its fingerprint into the trip like any other change. Later, with no internet,
// every phone already knows the others' fingerprints, so a code only has to say where to find the
// phone: its address and port. That fits in 8 to 12 letters and digits, typed once, one way.
//
// Nothing is weaker for it: the link is still encrypted to the published fingerprint (a phone that
// is not in the trip cannot have published one), and the "I am in this trip" proof is still asked
// for the moment the link opens.

const KV_CERT = 'nearbyCert';
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
let certificate: Promise<RTCCertificate | null> | undefined;

/** This device's long-lived certificate, made once and kept. Null where the browser cannot keep one. */
function myCertificate(): Promise<RTCCertificate | null> {
  certificate ??= (async () => {
    try {
      const kept = (await db.kv.get(KV_CERT))?.v as RTCCertificate | undefined;
      if (kept && typeof kept.expires === 'number' && kept.expires - Date.now() > 30 * 24 * 60 * 60 * 1000) return kept;
      const fresh = await RTCPeerConnection.generateCertificate({ name: 'ECDSA', namedCurve: 'P-256', expires: YEAR_MS } as AlgorithmIdentifier);
      await db.kv.put({ k: KV_CERT, v: fresh }); // if it cannot be stored, short codes are simply not offered
      return fresh;
    } catch {
      return null;
    }
  })();
  return certificate;
}

const FINGERPRINT = /a=fingerprint:sha-256 ([0-9A-Fa-f:]+)/;
async function fingerprintOf(cert: RTCCertificate): Promise<string> {
  const pc = new RTCPeerConnection({ certificates: [cert] });
  try {
    pc.createDataChannel('x');
    return FINGERPRINT.exec((await pc.createOffer()).sdp ?? '')?.[1]?.toUpperCase() ?? '';
  } finally {
    pc.close();
  }
}

/** Tell the trip which certificate this device uses, so the others can recognise it later. Saved like any change; sent when there is a connection. */
export async function publishDevice(tripId: string, member: string): Promise<void> {
  const cert = await myCertificate();
  if (!cert) return;
  const fingerprint = await fingerprintOf(cert);
  if (!fingerprint) return;
  const id = await getDeviceId();
  const now = (await db.entities.get([tripId, TYPES.device, id]))?.fields;
  const label = describeDevice();
  // "Last opened" is kept to the day: enough to tell a device in use from an old browser tab, without a change on every launch.
  const fresh = typeof now?.seen === 'number' && Date.now() - now.seen < 24 * 60 * 60 * 1000;
  if (now?.fingerprint === fingerprint && now.member === member && now.kind === DEVICE && now.label === label && fresh) return;
  await commit(tripId, { type: TYPES.device, eid: id, fields: { member, fingerprint, kind: DEVICE, label, seen: Date.now() } });
}

// Letters and digits that are hard to mix up when read aloud or typed: no I, L, O or U.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function toText(bytes: number[]): string {
  let bits = 0n;
  for (const b of bytes) bits = (bits << 8n) | BigInt(b);
  const chars = Math.ceil((bytes.length * 8) / 5);
  bits <<= BigInt(chars * 5 - bytes.length * 8);
  let out = '';
  for (let i = chars - 1; i >= 0; i--) out += ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
  return out.replace(/(.{4})(?=.)/g, '$1-');
}
function fromText(text: string): number[] | null {
  const clean = text.toUpperCase().replace(/[IL]/g, '1').replace(/O/g, '0').replace(/U/g, 'V').replace(/[^0-9A-Z]/g, '');
  const length = clean.length === 8 ? 5 : clean.length === 10 ? 6 : clean.length === 12 ? 7 : 0;
  if (!length) return null;
  let bits = 0n;
  for (const c of clean) {
    const v = ALPHABET.indexOf(c);
    if (v < 0) return null;
    bits = (bits << 5n) | BigInt(v);
  }
  bits >>= BigInt(clean.length * 5 - length * 8);
  const bytes: number[] = [];
  for (let i = length - 1; i >= 0; i--) bytes.push(Number((bits >> BigInt(i * 8)) & 255n));
  return bytes;
}
/** Six bits that stand for a device, so the phone typing a code can tell whose it is. */
function tagOf(deviceId: string): number {
  let h = 2166136261;
  for (let i = 0; i < deviceId.length; i++) h = Math.imul(h ^ deviceId.charCodeAt(i), 16777619);
  return (h >>> 0) % 64;
}
/**
 * The code: which kind of address (2 bits), whose code it is (6 bits), the part of the address that
 * varies, and the port. Home Wi-Fi and Android hotspots (192.168.x.x) and iPhone hotspots
 * (172.20.10.x) need 8 characters; other networks 10 or 12.
 */
function shortCode(ip: number[], port: number, device: string): string {
  const [a, b, c, d] = ip as [number, number, number, number];
  const kind = a === 192 && b === 168 ? 0 : a === 172 && b === 20 ? 1 : a === 10 ? 2 : 3;
  const rest = kind === 0 || kind === 1 ? [c, d] : kind === 2 ? [b, c, d] : [a, b, c, d];
  return toText([(kind << 6) | tagOf(device), ...rest, port >> 8, port & 255]);
}
function readShortCode(text: string): { ip: string; port: number; tag: number } | null {
  const bytes = fromText(text);
  if (!bytes) return null;
  const kind = bytes[0]! >> 6;
  const rest = bytes.slice(1, -2);
  if (rest.length !== (kind <= 1 ? 2 : kind === 2 ? 3 : 4)) return null;
  const ip = kind === 0 ? [192, 168, ...rest] : kind === 1 ? [172, 20, ...rest] : kind === 2 ? [10, ...rest] : rest;
  return { ip: ip.join('.'), port: (bytes.at(-2)! << 8) | bytes.at(-1)!, tag: bytes[0]! & 63 };
}

/** The two halves of the handshake password, worked out the same way on both phones from the trip's key. */
async function iceNames(tripId: string, offerer: string, joiner: string): Promise<{ offer: [string, string]; answer: [string, string] }> {
  const row = await db.trips.get(tripId);
  const hex = async (role: string) => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${row?.key ?? ''}:nearby-ice:${tripId}:${offerer}:${joiner}:${role}`));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  };
  const [o, a] = [await hex('offer'), await hex('answer')];
  return { offer: [o.slice(0, 8), o.slice(8, 40)], answer: [a.slice(0, 8), a.slice(8, 40)] };
}
const withNames = (sdp: string, [ufrag, pwd]: [string, string]) => sdp.replace(/a=ice-ufrag:.*/g, `a=ice-ufrag:${ufrag}`).replace(/a=ice-pwd:.*/g, `a=ice-pwd:${pwd}`);
/** The other phone's side of the handshake, written out from what is already known about it. */
function described(type: 'offer' | 'answer', fingerprint: string, [ufrag, pwd]: [string, string], address?: { ip: string; port: number }): string {
  return [
    'v=0',
    'o=- 1 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    ...(address ? [`a=candidate:1 1 udp 2113937151 ${address.ip} ${address.port} typ host generation 0`] : []),
    `a=ice-ufrag:${ufrag}`,
    `a=ice-pwd:${pwd}`,
    `a=fingerprint:sha-256 ${fingerprint}`,
    `a=setup:${type === 'offer' ? 'actpass' : 'active'}`,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    '',
  ].join('\r\n');
}

const NEEDS_BOTH_ONLINE_ONCE = 'A short code only works between phones that have each opened this trip with internet at least once. Open the app online on both once, or use the QR code now.';

/** True if this device can make and use short codes. */
export const canUseShortCodes = async () => !!(await myCertificate());

/** First phone: make a short code for one particular device to type in. The link completes by itself when they do. */
export async function inviteShort(tripId: string, member: string, target: DeviceInfo): Promise<{ code: string; cancel: () => void; linked: Promise<string | null> }> {
  const cert = await myCertificate();
  if (!cert) throw new Error('This browser cannot make short codes. Use the QR code.');
  start(tripId, member);
  listenForChanges();
  const mine = await getDeviceId();
  const names = await iceNames(tripId, mine, target.id);
  const peer = newPeer('short-show', cert, HAND_MS);
  const addresses: { ip: number[]; port: number; cost: number }[] = [];
  const found: string[] = [];
  peer.pc.addEventListener('icecandidate', (event) => {
    found.push(event.candidate?.candidate ?? '');
    const match = / udp \d+ (\d+)\.(\d+)\.(\d+)\.(\d+) (\d+) typ host/i.exec(event.candidate?.candidate ?? '');
    // The browser rates each network it is on; mobile data rates 250 or more (Wi-Fi 10, unknown 50).
    const cost = Number(/ network-cost (\d+)/.exec(event.candidate?.candidate ?? '')?.[1] ?? 0);
    if (match) addresses.push({ ip: match.slice(1, 5).map(Number), port: Number(match[5]), cost });
  });
  wire(peer, peer.pc.createDataChannel('trek', { ordered: true }));
  const hide = await showAddresses(true);
  try {
    await peer.pc.setLocalDescription({ type: 'offer', sdp: withNames((await peer.pc.createOffer()).sdp ?? '', names.offer) });
    await gathered(peer.pc);
    // A private address on the shared network is the one the other phone can reach. The order the
    // browser lists them in means nothing: a phone sharing its hotspot also lists its mobile-data
    // address (often 10.x.x.x), which the phones joined to it cannot use. So Wi-Fi and hotspot
    // ranges (192.168, 172.16-31) come first, 10.x after, and mobile data last where the browser says.
    const RANK: Record<string, number> = { '192.168': 0, '172.16-31': 1, '10': 2, '100.64': 3 };
    const rank = (a: { ip: number[]; cost: number }) => (a.cost >= 250 ? 10 : 0) + (RANK[rangeOf(a.ip.join('.'))] ?? 4);
    const local = addresses.filter((a) => a.ip[0] !== 127).sort((x, y) => rank(x) - rank(y))[0];
    const seen = tally(found);
    note('nearby', 'short-code-made', { addresses: addresses.length, usable: !!local, picked: local ? rangeOf(local.ip.join('.')) : '', pickedCost: local?.cost, hidden: seen.hidden, v6: seen.v6, kinds: seen.kinds, net: netType(), gathering: peer.pc.iceGatheringState });
    if (!local) {
      // A short code can only carry an IPv4 address (see shortCode), so an IPv6 one is no use here.
      throw new Error(seen.v6 > 0 ? `This ${DEVICE}’s address on this network doesn’t fit in a short code. Use the QR code instead.` : seen.hidden > 0 ? HIDDEN_ADDRESS : NO_ADDRESS);
    }
    await peer.pc.setRemoteDescription({ type: 'answer', sdp: described('answer', target.fingerprint, names.answer) });
    return { code: shortCode(local.ip, local.port, mine), cancel: () => drop(peer), linked: peer.linked };
  } catch (err) {
    drop(peer);
    throw err instanceof Error ? err : new Error('That did not work. Use the QR code.');
  } finally {
    hide();
  }
}

/** Second phone: link using a typed short code. Resolves once the two are linked; `already` names the member if this phone was linked to them before. */
export async function joinShort(tripId: string, member: string, text: string, devices: DeviceInfo[]): Promise<{ already?: string }> {
  const cert = await myCertificate();
  if (!cert) throw new Error('This browser cannot use short codes. Use the QR code.');
  const code = readShortCode(text);
  if (!code) throw new Error('That is not a complete code. It has 8, 10 or 12 letters and digits.');
  const mine = await getDeviceId();
  const from = devices.filter((d) => d.id !== mine && tagOf(d.id) === code.tag);
  if (from.length === 0) throw new Error(`That code is not from a phone this one knows yet. ${NEEDS_BOTH_ONLINE_ONCE}`);
  // Already linked to that person: nothing to do. (Links are known by person, not by device.)
  const linkedNow = new Set([...peers].filter((p) => p.member).map((p) => p.member));
  const notYet = from.filter((d) => !linkedNow.has(d.member));
  if (notYet.length === 0) {
    note('nearby', 'short-code-already-linked', { peers: linkedNow.size });
    return { already: from[0]!.member };
  }
  start(tripId, member);
  listenForChanges();
  let lastError: Error = new Error(`${NOT_LINKED} Make sure both are joined to the same Wi-Fi or hotspot and the code is right, then try again.`);
  // Without the microphone open, Chrome on Android uses only its main route, which may be mobile
  // data rather than the shared Wi-Fi.
  const hide = await showAddresses(true);
  try {
    // Nearly always exactly one device matches; if two share a tag, each is tried in turn.
    for (const other of notYet) {
      const names = await iceNames(tripId, other.id, mine);
      // Kept a little longer than the wait below, so the diary records how far the link got rather than "closed".
      const peer = newPeer('short-type', cert, 25_000);
      // This phone's own addresses: with none at all the other phone can never be reached from here.
      const found: string[] = [];
      peer.pc.addEventListener('icecandidate', (event) => found.push(event.candidate?.candidate ?? ''));
      const opened = new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => resolve(false), 20_000);
        peer.pc.ondatachannel = (event) => {
          wire(peer, event.channel);
          event.channel.addEventListener('open', () => (clearTimeout(timer), resolve(true)));
          if (event.channel.readyState === 'open') (clearTimeout(timer), resolve(true));
        };
      });
      try {
        await peer.pc.setRemoteDescription({ type: 'offer', sdp: described('offer', other.fingerprint, names.offer, code) });
        await peer.pc.setLocalDescription({ type: 'answer', sdp: withNames((await peer.pc.createAnswer()).sdp ?? '', names.answer) });
        if (await opened) return {};
        const seen = tally(found);
        note('nearby', 'short-code-no-answer', { ice: peer.pc.iceConnectionState, real: seen.real, hidden: seen.hidden, v6: seen.v6, kinds: seen.kinds, net: netType() });
        if (reachOf(seen) === 'none') lastError = new Error(`${NOT_LINKED} ${NO_ADDRESS}`);
      } catch (err) {
        note('nearby', 'short-code-refused', { why: String(err) });
        lastError = new Error('This browser would not link with a short code. Use the QR code.');
      }
      drop(peer);
    }
    throw lastError;
  } finally {
    hide();
  }
}

/**
 * Unlink every nearby phone. Each linked phone is told first, so it drops the link at once instead
 * of showing "linked" until the link times out. `byHand`: a person pressed Unlink (see pausedHere).
 */
export function leaveNearby(byHand = false): void {
  const leaving = [...peers];
  if (byHand) {
    pausedHere = true;
    showPaused();
    note('nearby', 'unlinked-by-hand', { count: leaving.filter((p) => p.member).length });
  }
  for (const peer of leaving) {
    // A link still being made has nobody to tell.
    if (!peer.member) {
      drop(peer);
      continue;
    }
    peers.delete(peer);
    send(peer, { t: 'bye', pause: byHand });
    try {
      peer.channel?.close(); // closes once what is queued has gone
    } catch {
      /* already closed */
    }
    // Give the goodbye a moment to leave before the connection itself is closed.
    void (async () => {
      const until = Date.now() + 1000;
      await new Promise((resolve) => setTimeout(resolve, 200));
      while ((peer.channel?.bufferedAmount ?? 0) > 0 && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
      try {
        peer.pc.close();
      } catch {
        /* already closed */
      }
    })();
  }
  publish();
}

/** The Unlink button: unlink every nearby phone, and keep them unlinked until linked by hand again. */
export const unlinkByHand = () => leaveNearby(true);

// ------------------------------------------------------------------ linking by itself

/** How long to wait before trying a phone again that could not be reached directly. */
const RETRY_MS = 3 * 60_000;

/**
 * While phones of the same trip are connected through the server, link them directly as well, with
 * no codes to scan: the server passes the two connection descriptions along. If the internet then
 * goes away while they share a Wi-Fi or hotspot, the direct link is already up and carries on.
 * (With no internet from the start there is nobody to pass the descriptions, hence the QR codes.)
 * Call once per trip; returns a function that stops it.
 */
export function autoLink(tripId: string, member: string): () => void {
  start(tripId, member);
  listenForChanges();
  void publishDevice(tripId, member).catch(() => undefined); // so this device can be linked by a short code later
  const tried = new Map<string, number>();
  const waiting = new Map<string, Invitation>();
  const linkedTo = (other: string) => [...peers].some((p) => p.member === other);

  async function consider(): Promise<void> {
    log('consider', member, 'server online:', serverOnlineMembers.get().join(','));
    if (pausedHere) return; // someone pressed Unlink here
    for (const other of serverOnlineMembers.get()) {
      // Of each pair, the one whose id sorts first makes the offer, so they never both do.
      if (other === member || member > other || linkedTo(other) || pausedWith.has(other) || Date.now() - (tried.get(other) ?? 0) < RETRY_MS) continue;
      tried.set(other, Date.now());
      try {
        const invitation = await invite(tripId, member);
        waiting.set(other, invitation);
        sendSignal({ kind: 'nearby-offer', to: other, code: invitation.code });
        // Not reachable directly (different networks): give up quietly and try again later.
        setTimeout(() => {
          if (waiting.get(other) === invitation && !linkedTo(other)) invitation.cancel();
          if (waiting.get(other) === invitation) waiting.delete(other);
        }, 20_000);
      } catch {
        /* this phone cannot make direct links; nothing is lost */
      }
    }
  }

  const offSignal = onSignal((from, data) => {
    const signal = data as { kind?: string; to?: string; code?: string } | null;
    if (!from || signal?.to !== member || typeof signal.code !== 'string') return;
    if (signal.kind === 'nearby-offer' && !linkedTo(from) && !pausedHere && !pausedWith.has(from)) {
      void join(tripId, member, signal.code)
        .then(({ reply, cancel }) => {
          sendSignal({ kind: 'nearby-answer', to: from, code: reply });
          setTimeout(() => !linkedTo(from) && cancel(), 20_000);
        })
        .catch(() => undefined);
    }
    if (signal.kind === 'nearby-answer') void waiting.get(from)?.finish(signal.code).catch(() => undefined);
  });
  const offOnline = serverOnlineMembers.subscribe(() => void consider());
  const timer = setInterval(() => void consider(), 60_000);
  void consider();
  return () => {
    offSignal();
    offOnline();
    clearInterval(timer);
  };
}
