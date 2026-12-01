import { Link } from '@tanstack/react-router';
import { Check, QrCode as QrIcon, Radio, ScanLine, Unlink } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { db } from '@/lib/db.ts';
import { readDevice, TYPES, type DeviceInfo } from '@trek/core';
import { addressWarning, autoLinkPaused, invite, inviteShort, join, joinShort, nearbyPeers, timedOutMessage, unlinkByHand, type Invitation, type Reach } from '@/lib/nearby.ts';
import { note } from '@/lib/diary.ts';
import { INSECURE_REASON, insecureAddress } from '@/lib/prefs.ts';
import { onlineMembers } from '@/lib/sync.ts';
import { useEntities, useTrip } from '@/lib/trip.tsx';
import { getDeviceId } from '@/lib/store.ts';
import { TextInput } from '@/ui/fields.tsx';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { Notice } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { QrCode } from '@/ui/QrCode.tsx';
import { Scanner } from '@/ui/Scanner.tsx';
import { Screen } from '@/ui/Screen.tsx';
import { toast } from '@/ui/Toast.tsx';

type Step =
  | { at: 'idle' }
  | { at: 'working'; label: string }
  | { at: 'show-first'; invitation: Invitation }
  | { at: 'scan-reply'; invitation: Invitation }
  | { at: 'scan-first' }
  | { at: 'show-reply'; reply: string; cancel: () => void; linked: Promise<string | null>; reach: Reach; theirs: Reach }
  /** Short typed codes: choose whose phone will type it, show it, or type one. */
  | { at: 'short-pick' }
  | { at: 'short-show'; code: string; who: string; cancel: () => void; linked: Promise<string | null> }
  | { at: 'short-enter' };

const isCode = (text: string) => text.trim().startsWith('TREK1');

/** A code as a QR picture, with the text underneath for the rare case a camera will not read it. */
function Code({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex flex-col items-center">
      <QrCode value={value} label={label} large />
      <details className="mt-2 w-full text-sm">
        <summary className="cursor-pointer text-center text-ink-soft underline">Camera not reading it? Show the code as text</summary>
        <textarea readOnly value={value} rows={4} aria-label={`${label}, as text`} className="mt-2 w-full break-all rounded-md border-2 border-line bg-paper p-2 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
      </details>
    </div>
  );
}

/** The camera, with a box to type a code into instead. */
function Scan({ label, onCode }: { label: string; onCode: (text: string) => void }) {
  const [typed, setTyped] = useState('');
  return (
    <div>
      <Scanner accept={isCode} onCode={onCode} />
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-center text-ink-soft underline">Type the code instead</summary>
        <textarea value={typed} onChange={(e) => setTyped(e.target.value)} rows={3} aria-label={label} className="mt-2 w-full rounded-md border-2 border-line bg-paper p-2 font-mono text-xs" />
        <Button block className="mt-2" disabled={!isCode(typed)} onClick={() => onCode(typed.trim())}>
          Use this code
        </Button>
      </details>
    </div>
  );
}

/**
 * Nearby mode: link phones that share a Wi-Fi or hotspot, with no internet. Once linked they swap
 * trip changes and carry the walkie-talkie between them.
 */
export function Nearby() {
  const { tripId, members, me, memberName } = useTrip();
  const linked = useSyncExternalStore(nearbyPeers.subscribe, nearbyPeers.get);
  const online = useSyncExternalStore(onlineMembers.subscribe, onlineMembers.get);
  const paused = useSyncExternalStore(autoLinkPaused.subscribe, autoLinkPaused.get);
  const [step, setStep] = useState<Step>({ at: 'idle' });
  const [error, setError] = useState('');
  const devices = useEntities(tripId, TYPES.device, readDevice);
  const [myDevice, setMyDevice] = useState('');
  const lastSyncAt = useLiveQuery(async () => (await db.trips.get(tripId))?.lastSyncAt ?? 0, [tripId]) ?? 0;
  const [typed, setTyped] = useState('');
  useEffect(() => void getDeviceId().then(setMyDevice), []);

  // A pairing is over the moment its own link is up. (Not "when the list of linked phones grows":
  // two phones that are online are often linked already, and pairing them again adds nobody new.)
  const done = (member: string | null) => {
    if (!member) return;
    toast(`Linked with ${member === me?.id ? 'your other device' : memberName(member)}`);
    navigator.vibrate?.([40, 60, 40]);
    setStep({ at: 'idle' });
  };
  const pending = step.at === 'show-first' || step.at === 'scan-reply' ? step.invitation.linked : step.at === 'show-reply' || step.at === 'short-show' ? step.linked : null;
  const doneRef = useRef(done);
  doneRef.current = done;
  useEffect(() => {
    let live = true;
    void pending?.then((member) => live && doneRef.current(member));
    return () => {
      live = false;
    };
  }, [pending]);

  if (!me) return <Screen title="Nearby" back="/more">{null}</Screen>;
  /** Show what went wrong on the screen the person goes back to: the Nearby screen, or the step they were on. */
  const fail = (err: unknown, back: Step = { at: 'idle' }) => (setError(err instanceof Error ? err.message : 'That did not work. Try again.'), setStep(back));

  async function startInvite() {
    setError('');
    setStep({ at: 'working', label: 'Making the code…' });
    try {
      setStep({ at: 'show-first', invitation: await invite(tripId, me!.id, true) });
    } catch (err) {
      fail(err);
    }
  }
  async function gotFirst(code: string) {
    setError('');
    setStep({ at: 'working', label: 'Making the reply…' });
    try {
      setStep({ at: 'show-reply', ...(await join(tripId, me!.id, code, true)) });
    } catch (err) {
      fail(err);
    }
  }
  async function gotReply(invitation: Invitation, code: string) {
    setError('');
    setStep({ at: 'working', label: 'Linking…' });
    try {
      const theirs = await invitation.finish(code);
      // If the link does not come up, say so rather than waiting for ever.
      const member = await Promise.race([invitation.linked, new Promise<null>((resolve) => setTimeout(() => resolve(null), 30_000))]);
      if (member) return done(member);
      invitation.cancel();
      note('nearby', 'qr-link-timed-out', { mine: invitation.reach, theirs });
      setError(timedOutMessage(invitation.reach, theirs));
      setStep({ at: 'idle' });
    } catch (err) {
      invitation.cancel();
      fail(err);
    }
  }
  async function showShort(target: DeviceInfo, who: string) {
    setError('');
    setStep({ at: 'working', label: 'Making the code…' });
    try {
      setStep({ at: 'short-show', who, ...(await inviteShort(tripId, me!.id, target)) });
    } catch (err) {
      // Back to the list of phones, with the reason on it, not to the Nearby screen.
      fail(err, { at: 'short-pick' });
    }
  }
  async function linkWithShort() {
    setError('');
    setStep({ at: 'working', label: 'Linking…' });
    try {
      const { already } = await joinShort(tripId, me!.id, typed, devices ?? []);
      setTyped('');
      toast(already ? `Already linked to ${already === me!.id ? 'your other device' : memberName(already)}.` : 'Linked');
      navigator.vibrate?.([40, 60, 40]);
      setStep({ at: 'idle' });
    } catch (err) {
      note('nearby', 'short-code-failed', { why: err instanceof Error ? err.message : String(err) });
      // Back to the typed code, with the reason under it, so it can be tried again.
      fail(err, { at: 'short-enter' });
    }
  }
  function cancel() {
    if (step.at === 'short-show') step.cancel();
    if (step.at === 'show-first' || step.at === 'scan-reply') step.invitation.cancel();
    if (step.at === 'show-reply') step.cancel();
    setError('');
    setStep({ at: 'idle' });
  }

  const reachable = members.filter((m) => m.id !== me.id && online.includes(m.id));
  // Every other device that can be linked by a short code, named so one person's phone and laptop can be told apart.
  // Every other device that can be linked by a short code. One person can have several (a browser tab,
  // the home-screen app, a laptop), so each says what it is and when the app was last opened there.
  //
  // A device that has stopped opening the app is dropped from the list after a week: an old browser
  // tab, a phone someone no longer uses. "A week" is counted up to the last time THIS phone had
  // internet, not up to now. Otherwise a week on the trail with no signal, when nobody's "last
  // opened" can reach anyone else, would empty the list exactly when short codes are needed.
  const WEEK = 7 * 24 * 60 * 60 * 1000;
  const asOf = lastSyncAt || Date.now();
  const all = (devices ?? []).filter((d) => d.id !== myDevice && members.some((m) => m.id === d.member));
  // Entries from before devices described themselves have nothing to tell them apart by; they come back by name when that device next opens the app.
  const others = all.filter((d) => d.label && d.seen > asOf - WEEK).sort((x, y) => y.seen - x.seen);
  const hidden = all.length - others.length;
  const ownerOf = (d: DeviceInfo) => (d.member === me.id ? 'You' : memberName(d.member));
  const openedWhen = (d: DeviceInfo) => {
    const days = Math.floor((Date.now() - d.seen) / (24 * 60 * 60 * 1000));
    return !d.seen ? '' : days <= 0 ? 'opened today' : days === 1 ? 'opened yesterday' : `last opened ${days} days ago`;
  };
  const pick = (d: DeviceInfo) => void showShort(d, `${d.member === me.id ? 'your' : `${memberName(d.member)}'s`} ${d.label || d.kind}`);
  const deviceRow = (d: DeviceInfo) => {
    const owner = members.find((m) => m.id === d.member);
    return (
      <li key={d.id}>
        <button type="button" onClick={() => pick(d)} aria-label={`${ownerOf(d)}: ${d.label || d.kind}`} className="flex min-h-14 w-full items-center gap-3 py-2 text-left active:bg-wash">
          {owner && <MemberAvatar member={owner} size="sm" />}
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{d.label || `A ${d.kind}`}</span>
            <span className="block text-sm text-ink-soft">{[ownerOf(d), openedWhen(d)].filter(Boolean).join(', ')}</span>
          </span>
        </button>
      </li>
    );
  };

  return (
    <Screen title="Nearby" back="/more">
      {insecureAddress() && (
        <div className="mb-3">
          <Notice tone="warn">{INSECURE_REASON}</Notice>
        </div>
      )}

      {step.at === 'idle' && (
        <>
<div className="more-pane">
          <p className="text-ink-soft">Link phones that are on the same Wi-Fi or hotspot. No internet needed: they swap trip changes and carry the walkie-talkie directly.</p>

          <section className="mt-4 rounded-lg border-2 border-line bg-paper p-4" aria-label="Linked phones">
            {linked.length === 0 ? (
              <>
                <p className="font-semibold">No phone linked yet</p>
                {paused && <p className="mt-1 text-sm text-ink-soft">Linking by itself is paused until you link by hand or reopen the app.</p>}
              </>
            ) : (
              <>
                <p className="flex items-center gap-2 font-bold text-ok">
                  <Check className="size-5" aria-hidden /> Linked
                </p>
                <ul className="mt-2 flex flex-wrap gap-3">
                  {reachable.map((m) => (
                    <li key={m.id} className="flex items-center gap-2 rounded-full bg-wash py-1 pl-1 pr-3 text-sm font-semibold">
                      <MemberAvatar member={m} size="sm" />
                      {m.name}
                      {!linked.includes(m.id) && <span className="font-normal text-ink-soft">via {memberName(linked[0] ?? '')}</span>}
                    </li>
                  ))}
                </ul>
                <Link to="/walkie" className="mt-3 flex h-12 items-center justify-center gap-2 rounded-md bg-marigold font-bold text-on-marigold active:bg-marigold-press">
                  <Radio className="size-5" aria-hidden /> Open the walkie-talkie
                </Link>
              </>
            )}
          </section>

          {error && <p className="mt-3 text-sm font-semibold text-danger">{error}</p>}

          <div className="mt-4 grid gap-2 lg:grid-cols-2">
            <Button variant="ink" size="lg" block icon={<QrIcon className="size-5" aria-hidden />} onClick={() => void startInvite()}>
              Show my code
            </Button>
            <Button size="lg" block icon={<ScanLine className="size-5" aria-hidden />} onClick={() => (setError(''), setStep({ at: 'scan-first' }))}>
              Scan another phone's code
            </Button>
          </div>

          <section className="mt-5 rounded-lg border-2 border-line p-4" aria-label="Short code">
            <h2 className="font-bold">Or link with a short code</h2>
            <p className="mt-0.5 text-sm text-ink-soft">
              For when a camera cannot scan the QR code. One phone shows a code of 8 to 12 letters and digits, and the other types it in. It works with no internet, but only between phones that have each opened this trip online at least once.
            </p>
            <div className="mt-3 grid gap-2 lg:grid-cols-2">
              <Button onClick={() => (setError(''), setStep({ at: 'short-pick' }))}>Show a short code</Button>
              <Button onClick={() => (setError(''), setTyped(''), setStep({ at: 'short-enter' }))}>Type a short code</Button>
            </div>
          </section>

          <ol className="mt-5 list-decimal space-y-1.5 pl-5 text-sm text-ink-soft">
            <li>Put both phones on the same Wi-Fi. With no Wi-Fi around, switch on one phone's hotspot and join it from the other.</li>
            <li>On one phone tap “Show my code”. On the other tap “Scan another phone's code” and point it at the first.</li>
            <li>The second phone then shows a reply code. Scan that with the first phone. Done.</li>
            <li>For a third phone, repeat with either of the linked phones. It reaches everyone through that one.</li>
          </ol>
          <p className="mt-3 text-sm text-ink-soft">The link lasts while the app stays open and the phones stay in range. If it drops, link again the same way.</p>

          {linked.length > 0 && (
            <Button variant="ghost" className="mt-3 px-0" icon={<Unlink className="size-5" aria-hidden />} onClick={unlinkByHand}>
              Unlink
            </Button>
          )}
</div>
        </>
      )}

      {step.at === 'short-pick' && (
        <Steps n={1} title="Whose phone will type the code?" hint="The code is made for one phone, so only that one can use it." error={error} onCancel={cancel}>
          {others.length === 0 && (
            <Notice tone="info" title="No phone to link with yet">
              A short code only works between phones that have each opened this trip with internet at least once. That is how they learn to recognise each other, which is what lets the code be short. Open the app online on both phones once, or use the QR code now.
            </Notice>
          )}
          {others.length > 0 && <ul className="divide-y divide-line border-y border-line">{others.map(deviceRow)}</ul>}
          {others.length > 0 && <p className="mt-2 text-sm text-ink-soft">The same phone can appear more than once: the app on its home screen and a browser tab each count separately. Pick the one that is open on it right now.</p>}
          {hidden > 0 && (
            <p className="mt-2 text-sm text-ink-soft">
              {hidden === 1 ? 'One device is' : `${hidden} devices are`} not listed because the app has not been opened there for over a week. Opening it there, online, brings it back.
            </p>
          )}
        </Steps>
      )}
      {step.at === 'short-show' && (
        <Steps n={2} title={`Type this on ${step.who}`} hint="On that phone: More, then Nearby, then “Type a short code”. Both must be on the same Wi-Fi or hotspot." onCancel={cancel}>
          <p className="display tnum select-all rounded-lg border-2 border-ink bg-paper py-6 text-center text-3xl tracking-wider" aria-label="Short code">
            {step.code}
          </p>
          <p className="mt-3 text-center text-sm text-ink-soft" role="status">
            Waiting for it to be typed. This screen closes by itself when the phones link.
          </p>
        </Steps>
      )}
      {step.at === 'short-enter' && (
        <Steps n={1} title="Type the code shown on the other phone" hint="Capitals or small letters, with or without the dashes." error={error} onCancel={cancel}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void linkWithShort();
            }}
          >
            <TextInput value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="K7QM-2XPA" aria-label="Short code" autoCapitalize="characters" autoCorrect="off" autoComplete="off" spellCheck={false} className="display text-center text-2xl tracking-wider" />
            <Button type="submit" variant="ink" size="lg" block className="mt-3" disabled={typed.replace(/[^0-9a-z]/gi, '').length < 8}>
              Link
            </Button>
          </form>
        </Steps>
      )}

      {step.at === 'working' && <p className="py-10 text-center font-semibold" role="status">{step.label}</p>}

      {step.at === 'show-first' && (
        <Steps n={1} title="Scan this with the other phone" hint="On the other phone: More, then Nearby, then “Scan another phone's code”." onCancel={cancel}>
          {addressWarning(step.invitation.reach) && (
            <div className="mb-3">
              <Notice tone="warn">{addressWarning(step.invitation.reach)}</Notice>
            </div>
          )}
          <Code value={step.invitation.code} label="My code" />
          <Button variant="ink" size="lg" block className="mt-4" onClick={() => setStep({ at: 'scan-reply', invitation: step.invitation })}>
            They scanned it. Scan their reply
          </Button>
        </Steps>
      )}
      {step.at === 'scan-reply' && (
        <Steps n={2} title="Now scan the reply on their screen" hint="The other phone is showing a reply code." onCancel={cancel}>
          <Scan label="Reply code" onCode={(code) => void gotReply(step.invitation, code)} />
        </Steps>
      )}
      {step.at === 'scan-first' && (
        <Steps n={1} title="Scan the code on the other phone" hint="On the other phone: More, then Nearby, then “Show my code”." onCancel={cancel}>
          <Scan label="First code" onCode={(code) => void gotFirst(code)} />
        </Steps>
      )}
      {step.at === 'show-reply' && (
        <Steps n={2} title="Show this reply to the other phone" hint="On the other phone tap “They scanned it. Scan their reply”. This screen closes by itself once the phones are linked." onCancel={cancel}>
          {addressWarning(step.reach, step.theirs) && (
            <div className="mb-3">
              <Notice tone="warn">{addressWarning(step.reach, step.theirs)}</Notice>
            </div>
          )}
          <Code value={step.reply} label="Reply code" />
        </Steps>
      )}
    </Screen>
  );
}

function Steps({ n, title, hint, error, onCancel, children }: { n: number; title: string; hint: string; error?: string; onCancel: () => void; children: React.ReactNode }) {
  return (
    <div className="more-pane">
      <p className="text-sm font-bold uppercase tracking-wide text-ink-soft">Step {n} of 2</p>
      <h2 className="display text-2xl leading-tight">{title}</h2>
      <p className="mb-4 mt-1 text-sm text-ink-soft">{hint}</p>
      {error && (
        <p className="mb-4 text-sm font-semibold text-danger" role="alert">
          {error}
        </p>
      )}
      {children}
      <Button variant="ghost" className="mt-3 px-0" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
