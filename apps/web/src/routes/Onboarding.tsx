import { Lock, ScanLine } from 'lucide-react';
import { PinPad } from '@/features/PinSheet.tsx';
import { InstallRow } from '@/features/Install.tsx';
import { checkPin, pinWait } from '@/lib/pin.ts';
import { Scanner } from '@/ui/Scanner.tsx';
import { DEVICE } from '@/lib/device.ts';
import { MEMBER_COLORS, type Member, type MemberColor } from '@trek/core';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { openSavedTrip } from '@/lib/archive.ts';
import type { TripRow } from '@/lib/db.ts';
import { addMyself, createTrip, joinTrip, nextColor, parseInvite, rejoinAs } from '@/lib/join.ts';
import { leaveTrip } from '@/lib/storage.ts';
import { stopTrack } from '@/features/map/tracking.ts';
import { setMyMember } from '@/lib/store.ts';
import { note } from '@/lib/diary.ts';
import { syncNow, syncState } from '@/lib/sync.ts';
import { setCurrentTrip } from '@/lib/trip.tsx';
import { Avatar, Notice } from '@/ui/bits.tsx';
import { AVATAR_IDS, avatarOf, MemberAvatar, PicturePicker } from '@/ui/avatars.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { WideFrame } from '@/ui/WideFrame.tsx';
import { Field, TextInput, Toggle } from '@/ui/fields.tsx';
import { useSyncExternalStore } from 'react';

function Frame({ title, lead, children }: { title: string; lead?: string; children?: React.ReactNode }) {
  return (
    <WideFrame>
    <main className="mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col px-5 pb-[max(24px,var(--safe-bottom))] pt-[calc(var(--safe-top)+40px)] lg:min-h-[34rem] lg:max-w-[34rem] lg:py-12">
      <p className="display text-lg text-ink-soft lg:hidden" aria-hidden>
        [ ▲ ]
      </p>
      <h1 className="display mt-3 text-2xl">{title}</h1>
      {lead && <p className="mt-3 text-ink-soft">{lead}</p>}
      <div className="mt-8 flex flex-1 flex-col">{children}</div>
    </main>
    </WideFrame>
  );
}

/** First launch: no trip on this phone yet. */
export function Welcome({ adding }: { adding?: { onDone: () => void; onCancel: () => void } } = {}) {
  const [mode, setMode] = useState<'join' | 'create'>('join');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [noEnd, setNoEnd] = useState(false);
  const [creatorKey, setCreatorKey] = useState('');
  const [scanning, setScanning] = useState(false);
  const savedFile = useRef<HTMLInputElement>(null);
  const [erased] = useState(() => {
    try {
      const was = sessionStorage.getItem('trek.tripErased') === '1';
      sessionStorage.removeItem('trek.tripErased');
      return was;
    } catch {
      return false;
    }
  });

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
      adding?.onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
      setBusy(false);
    }
  }

  function onJoin(event: FormEvent) {
    event.preventDefault();
    const invite = parseInvite(link);
    if (!invite) return setError('That does not look like an invite link. Paste the whole link, including the part after the #.');
    void run(() => joinTrip(invite));
  }

  function onCreate(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !startDate || (!noEnd && !endDate)) return setError(noEnd ? 'Give the trip a name and a first day.' : 'Give the trip a name and both dates.');
    if (!noEnd && endDate < startDate) return setError('The end date is before the start date.');
    void run(() => createTrip({ name, startDate, endDate: noEnd ? '' : endDate, creatorKey }));
  }

  return (
    <Frame title={adding ? 'Add another trip' : 'Trip Companion'} lead={adding ? `Your other trips stay on this ${DEVICE} and keep syncing. You can switch between them under More.` : 'One place for the plan, the money and each other. It keeps working when the signal does not.'}>
      {adding && (
        <div className="-mt-4 mb-4">
          <Button variant="ghost" className="px-0" onClick={adding.onCancel}>
            Cancel
          </Button>
        </div>
      )}
      {erased && (
        <div className="mb-4">
          <Notice tone="info" title="That trip was deleted">
            It is no longer on the server, so it was removed from this {DEVICE}. If the trip had finished, the person who runs this app has a saved copy of it: ask them for the file and open it below. Otherwise join with a new link or start a new trip.
          </Notice>
        </div>
      )}
      {mode === 'join' ? (
        <form onSubmit={onJoin} className="flex flex-1 flex-col gap-5">
          <Field label="Invite link" hint="Someone in your group can share it from More, then Invite. Paste it here.">
            {(id) => (
              <TextInput id={id} value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…/join#t=…" inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} />
            )}
          </Field>
          {error && <Notice tone="danger">{error}</Notice>}
          <Button type="submit" variant="primary" size="lg" block disabled={busy || !link.trim()}>
            {busy ? 'Joining…' : 'Join trip'}
          </Button>
          {/* The other way in: point the camera at the QR code someone shows from More, then Invite. */}
          {scanning ? (
            <div>
              <Scanner
                accept={(text) => !!parseInvite(text)}
                onCode={(text) => {
                  const invite = parseInvite(text);
                  if (!invite) return;
                  setScanning(false);
                  setLink(text);
                  void run(() => joinTrip(invite));
                }}
              />
              <p className="mt-2 text-center text-sm text-ink-soft">Point the camera at the invite QR code. It joins by itself once it reads it.</p>
              <Button block className="mt-2" onClick={() => setScanning(false)}>
                Stop scanning
              </Button>
            </div>
          ) : (
            <Button block size="lg" disabled={busy} icon={<ScanLine className="size-5" aria-hidden />} onClick={() => (setError(''), setScanning(true))}>
              Scan the invite QR code
            </Button>
          )}
          {!adding && <InstallRow />}
          <div className="mt-auto flex flex-col items-start gap-1 pt-8">
            <Button variant="ghost" onClick={() => (setMode('create'), setError(''))}>
              Start a new trip instead
            </Button>
            {/* For a file someone handed over: a finished trip, to look through. No invite, no connection needed. */}
            <Button variant="ghost" disabled={busy} onClick={() => savedFile.current?.click()}>
              Open a saved trip (a file)
            </Button>
            <input
              ref={savedFile}
              type="file"
              accept=".triparchive,application/octet-stream"
              className="hidden"
              aria-label="Saved trip file"
              onChange={(e) => {
                const chosen = e.target.files?.[0];
                e.target.value = '';
                if (chosen) void run(async () => setCurrentTrip((await openSavedTrip(chosen)).id));
              }}
            />
          </div>
        </form>
      ) : (
        <form onSubmit={onCreate} className="flex flex-1 flex-col gap-5">
          <Field label="Trip name">{(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="Annapurna Base Camp" />}</Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="First day">{(id) => <TextInput id={id} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />}</Field>
            {!noEnd && <Field label="Last day">{(id) => <TextInput id={id} type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} />}</Field>}
          </div>
          <Toggle label="No last day" detail="For a group that carries on, such as a test group or friends who travel often. It is never cleared from a phone by itself." on={noEnd} onChange={setNoEnd} />
          <Field label="Creator key" hint="Only the person who set up this app has it. It stops strangers creating trips.">
            {(id) => <TextInput id={id} type="password" value={creatorKey} onChange={(e) => setCreatorKey(e.target.value)} autoCapitalize="none" />}
          </Field>
          {error && <Notice tone="danger">{error}</Notice>}
          <Button type="submit" variant="primary" size="lg" block disabled={busy}>
            {busy ? 'Creating…' : 'Create trip'}
          </Button>
          <div className="mt-auto pt-8">
            <Button variant="ghost" onClick={() => (setMode('join'), setError(''))}>
              Join with an invite link instead
            </Button>
          </div>
        </form>
      )}
      {/* For someone who landed here without an invite: what this app is. A full page load, since /about is a plain page outside the app. */}
      {!adding && (
        <p className="pt-6 text-sm text-ink-soft">
          New here?{' '}
          <a href="/about" className="font-semibold text-ink underline underline-offset-2">
            See what Trip Companion does
          </a>
          <span aria-hidden> · </span>
          <a href="https://github.com/neerajap-01/trip-companion" target="_blank" rel="noopener noreferrer" className="font-semibold text-ink underline underline-offset-2">
            Open source on GitHub
          </a>
        </p>
      )}
    </Frame>
  );
}

/** Opened from an invite link in the browser. */
export function JoinFromLink({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState('');
  const invite = parseInvite(location.hash);

  useEffect(() => {
    if (!invite) return;
    let cancelled = false;
    joinTrip(invite)
      .then(() => !cancelled && onDone())
      .catch((err: unknown) => !cancelled && setError(err instanceof Error ? err.message : 'Could not join.'));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!invite) {
    return (
      <Frame title="This invite link is incomplete" lead="Part of the link is missing, usually the end. Ask for it again and open the whole thing.">
        <Button variant="quiet" onClick={onDone}>
          Paste a link instead
        </Button>
      </Frame>
    );
  }
  if (error) {
    return (
      <Frame title="Could not join yet">
        <Notice tone="danger">{error}</Notice>
        <Button variant="primary" size="lg" block className="mt-6" onClick={() => location.reload()}>
          Try again
        </Button>
      </Frame>
    );
  }
  return <Frame title="Joining the trip…" lead={`Checking the link and downloading the trip to this ${DEVICE}.`} />;
}

/** The trip is joined but its contents have not arrived yet. */
export function GettingTrip({ row }: { row: TripRow }) {
  const state = useSyncExternalStore(syncState.subscribe, syncState.get);
  const stuck = state.phase === 'offline' || state.phase === 'error' || state.phase === 'denied';
  return (
    <Frame
      title={stuck ? 'Waiting for a connection' : 'Getting the trip…'}
      lead={stuck ? 'The trip has to download once before it can work offline. Find some signal or Wi-Fi and try again.' : `Downloading the plan, expenses and everything else to this ${DEVICE}.`}
    >
      {state.phase === 'denied' && <Notice tone="danger">{state.error}</Notice>}
      <div className="mt-6 flex flex-col gap-3">
        <Button variant="primary" size="lg" block onClick={() => void syncNow()} disabled={state.phase === 'syncing'}>
          {state.phase === 'syncing' ? 'Downloading…' : 'Try again'}
        </Button>
        <Button variant="ghost" onClick={() => setCurrentTrip(null)}>
          Use a different invite link
        </Button>
      </div>
      <p className="mt-auto pt-8 text-xs text-ink-soft">Trip {row.id.slice(0, 6)}</p>
    </Frame>
  );
}

/**
 * The owner removed this phone's person from the trip. Nothing else can be done here: one button takes
 * the trip off this device, the same as leaving it.
 */
export function RemovedFromTrip({ tripId, tripName }: { tripId: string; tripName: string }) {
  const [busy, setBusy] = useState(false);
  async function leave() {
    setBusy(true);
    await stopTrack().catch(() => undefined); // a walk being recorded stops with the trip
    await leaveTrip(tripId, false);
    setCurrentTrip(null);
  }
  return (
    <Frame title={`You were removed from ${tripName}`} lead={`The person who runs the trip took you out of the group. The trip will now be removed from this ${DEVICE}. If this was a mistake, ask the group for the invite link and join again.`}>
      <div className="mt-auto pt-8">
        <Button variant="primary" size="lg" block disabled={busy} onClick={() => void leave()}>
          {busy ? 'Removing…' : 'OK'}
        </Button>
      </div>
    </Frame>
  );
}

/** Tell the app which member this phone belongs to. `removed`: people the owner took out, who can come back by typing the same name. */
export function WhoAreYou({ tripId, tripName, members, removed = [], saved }: { tripId: string; tripName: string; members: Member[]; removed?: Member[]; saved?: boolean }) {
  const [adding, setAdding] = useState(members.length === 0);
  const [name, setName] = useState('');
  const [color, setColor] = useState<MemberColor>(() => nextColor(members));
  // Start on a picture nobody else is using.
  const [art, setArt] = useState(() => AVATAR_IDS.find((id) => !members.some((m) => avatarOf(m) === id)) ?? AVATAR_IDS[0]!);
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  // Someone picked a name that has a sign-in code: it is asked for before this device becomes them.
  const [asking, setAsking] = useState<string | null>(null);
  const [pin, setPin] = useState('');
  const [pinProblem, setPinProblem] = useState('');
  const claimed = [...members, ...removed].find((m) => m.id === asking);
  // A name with no code is checked with one question first: a slip of the thumb must not make this phone someone else's.
  const [checking, setChecking] = useState<string | null>(null);
  const picked = members.find((m) => m.id === checking);

  useEffect(() => {
    if (members.length === 0) setAdding(true);
  }, [members.length]);

  async function onPin(code: string) {
    if (!claimed || busy) return;
    setBusy(true);
    const result = await checkPin(tripId, claimed, code);
    setBusy(false);
    if (result === 'ok') return void (claimed.removed ? rejoinAs(tripId, claimed.id) : setMyMember(tripId, claimed.id));
    setPin('');
    setPinProblem(result === 'wait' ? `Too many wrong tries. Try again in ${Math.ceil(pinWait(tripId, claimed.id) / 60_000)} minutes.` : 'Wrong code. Try again.');
  }

  if (claimed) {
    return (
      <Frame title={`Sign in as ${claimed.name}`} lead={`This account is locked. Enter ${claimed.name}'s 4-digit code to continue.`}>
        <div className="flex flex-1 flex-col gap-5">
          <PinPad label={busy ? 'Checking…' : 'Enter the 4-digit code'} value={pin} onChange={(v) => (setPin(v), setPinProblem(''))} onDone={(code) => void onPin(code)} disabled={busy} />
          {pinProblem && <Notice tone="danger">{pinProblem}</Notice>}
          <details className="text-sm text-ink-soft">
            <summary className="cursor-pointer font-semibold underline decoration-line decoration-2 underline-offset-4">Forgot the code?</summary>
            <p className="mt-2">If you are signed in as {claimed.name} on another phone or computer, open More there and tap “Your account is locked with a code” to set a new one. If not, ask the person who runs this app to reset it.</p>
          </details>
          <div className="mt-auto pt-8">
            <Button variant="ghost" onClick={() => (setAsking(null), setPin(''), setPinProblem(''))}>
              Back to the list
            </Button>
          </div>
        </div>
      </Frame>
    );
  }

  // A saved copy has no accounts to sign in to: the question is only whose view to look through.
  if (saved) {
    return (
      <Frame title="Whose view?" lead={`This is a saved copy of ${tripName}. Choose one of the people who were on it to see the trip as they did: their balances, their check-ins. You can change this later under More.`}>
        <ul className="flex flex-col gap-2">
          {members.map((m) => (
            <li key={m.id}>
              <button type="button" onClick={() => void setMyMember(tripId, m.id)} className="flex min-h-16 w-full items-center gap-3 rounded-md border-2 border-line bg-paper px-3 text-left font-semibold active:border-ink">
                <MemberAvatar member={m} />
                <span className="min-w-0 flex-1">{m.name}</span>
              </button>
            </li>
          ))}
        </ul>
        {members.length === 0 && <Notice tone="warn">This copy has nobody in it, so there is nothing to show.</Notice>}
      </Frame>
    );
  }

  if (picked) {
    return (
      <Frame title={`Continue as ${picked.name}?`} lead={`Only if you are ${picked.name}. Everything added on this ${DEVICE} will be saved under that name.`}>
        <div className="flex flex-1 flex-col gap-3">
          <div className="flex items-center gap-3 rounded-md border-2 border-line bg-paper px-3 py-3 font-semibold">
            <MemberAvatar member={picked} />
            <span className="min-w-0 flex-1">{picked.name}</span>
          </div>
          <Button variant="primary" size="lg" block onClick={() => void setMyMember(tripId, picked.id)}>
            Yes, I am {picked.name}
          </Button>
          <Button size="lg" block onClick={() => setChecking(null)}>
            No, go back
          </Button>
        </div>
      </Frame>
    );
  }

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setProblem('');
    // Someone removed from the trip, joining again under the same name, comes back as themselves (with their code, if they set one).
    const same = removed.find((m) => m.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (same?.pinHash) {
      setBusy(false);
      return setAsking(same.id);
    }
    try {
      if (same) await rejoinAs(tripId, same.id);
      else await addMyself(tripId, name, color, art, photo);
    } catch (err) {
      // Said out loud, never a button that silently does nothing.
      note('join', 'add-myself-failed', { error: String(err).slice(0, 200) });
      setProblem('That could not be saved. Close the app, open it again and try once more.');
      setBusy(false);
    }
  }

  return (
    <Frame title="Who are you?" lead={`So ${tripName} knows whose ${DEVICE} this is, for expenses and check-ins.`}>
      {!adding ? (
        <>
          <p className="mb-2 text-sm font-semibold">Joined before? Tap your name</p>
          <ul className="flex flex-col gap-2">
            {members.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => (m.pinHash ? setAsking(m.id) : setChecking(m.id))}
                  className="flex min-h-16 w-full items-center gap-3 rounded-md border-2 border-line bg-paper px-3 text-left font-semibold active:border-ink"
                >
                  <MemberAvatar member={m} />
                  <span className="min-w-0 flex-1">I'm {m.name}</span>
                  {m.pinHash && <Lock className="size-5 shrink-0 text-ink-soft" aria-label="Locked with a code" />}
                </button>
              </li>
            ))}
          </ul>
          <div className="mt-6 border-t border-line pt-5">
            <p className="mb-2 text-sm font-semibold">First time in this trip?</p>
            <Button variant="primary" size="lg" block onClick={() => setAdding(true)}>
              I'm new here
            </Button>
          </div>
        </>
      ) : (
        <form onSubmit={onAdd} className="flex flex-1 flex-col gap-5">
          <Field label="Your name">{(id) => <TextInput id={id} value={name} onChange={(e) => setName(e.target.value)} placeholder="What the others call you" autoComplete="given-name" autoFocus />}</Field>
          <div>
            <p className="mb-2 text-sm font-semibold">Your picture</p>
            <PicturePicker art={art} color={color} photo={photo} onChange={(next) => (setArt(next.art), setColor(next.color), setPhoto(next.photo ?? photo))} taken={members.map((m) => m.color)} />
            <p className="mt-2 text-sm text-ink-soft">This is how the others see you on the map and in the chat. You can change it later.</p>
          </div>
          {problem && <Notice tone="danger">{problem}</Notice>}
          <Button type="submit" variant="primary" size="lg" block disabled={!name.trim() || busy}>
            Continue
          </Button>
          {members.length > 0 && (
            <div className="mt-auto pt-8">
              <Button variant="ghost" onClick={() => setAdding(false)}>
                Back to the list
              </Button>
            </div>
          )}
        </form>
      )}
    </Frame>
  );
}
