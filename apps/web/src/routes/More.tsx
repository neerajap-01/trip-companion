import { describeDate, owesLine } from '@trek/core';
import { Link } from '@tanstack/react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, CalendarCog, Check, ChevronRight, CloudOff, Contact, Copy, HardDrive, KeyRound, LifeBuoy, Link2, ListChecks, Lock, LogOut, MessageSquare, Plus, Radio, Settings as SettingsIcon, Share2, ShieldCheck, Siren, UserRoundPen, Users } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { openEditor } from '@/features/editors.ts';
import { useSeenLine } from '@/features/group/state.ts';
import { openFor, useMoney } from '@/features/money/data.ts';
import { useShow } from '@/features/money/view.ts';
import { useNow } from '@/lib/time.ts';
import { InstallRow } from '@/features/Install.tsx';
import { stopTrack } from '@/features/map/tracking.ts';
import { pinSheet } from '@/features/PinSheet.tsx';
import { pocketMode } from '@/features/Pocket.tsx';
import { db } from '@/lib/db.ts';
import { DEVICE } from '@/lib/device.ts';
import { note } from '@/lib/diary.ts';
import { inviteLink } from '@/lib/join.ts';
import { leaveNearby } from '@/lib/nearby.ts';
import { leaveTrip, mb, syncBeforeLeaving, unsynced } from '@/lib/storage.ts';
import { setMyMember } from '@/lib/store.ts';
import { offerDiary } from '@/lib/sync.ts';
import { setCurrentTrip, useTrip } from '@/lib/trip.tsx';
import { listTrips, switchTrip } from '@/lib/trips.ts';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { List, Notice, Row, Section } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { Toggle } from '@/ui/fields.tsx';
import { QrCode } from '@/ui/QrCode.tsx';
import { Screen } from '@/ui/Screen.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';

const ICON = 'size-5 shrink-0 text-ink-soft';
const chevron = <ChevronRight className="size-5 text-ink-soft" aria-hidden />;

/** A row that opens another page. Every row on this screen looks the same: icon, title, one line, arrow. */
function Go({ to, icon, title, detail, className }: { to: string; icon: ReactNode; title: string; detail: string; className?: string }) {
  return (
    <li className={className}>
      <Link to={to} className="flex min-h-14 items-center gap-3 py-2 active:bg-wash">
        {icon}
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{title}</span>
          <span className="block text-sm text-ink-soft">{detail}</span>
        </span>
        {chevron}
      </Link>
    </li>
  );
}
/** A row that does something here (opens a sheet). Same look as `Go`. */
function Do({ onClick, icon, title, detail, danger }: { onClick: () => void; icon: ReactNode; title: string; detail: string; danger?: boolean }) {
  return (
    <li>
      <button type="button" onClick={onClick} className="flex min-h-14 w-full items-center gap-3 py-2 text-left active:bg-wash">
        {icon}
        <span className="min-w-0 flex-1">
          <span className={cx('block font-semibold', danger && 'text-danger')}>{title}</span>
          <span className="block text-sm text-ink-soft">{detail}</span>
        </span>
        {chevron}
      </button>
    </li>
  );
}

/**
 * More: everything that is not one of the four main tabs, in the order people look for it.
 * You, then the group, then the things to do with the group, then the trips on this phone, then the
 * app itself (settings, permissions, storage, help). Settings and permissions have pages of their
 * own, so this one stays short.
 */
export function More() {
  const { trip, row, members, me, tripId, readOnly } = useTrip();
  const trips = useLiveQuery(async () => ((await db.trips.toArray()).length, listTrips(tripId)), [tripId, trip.name]);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [whoOpen, setWhoOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  /** The other trip being looked at before switching to it. */
  const [switchTo, setSwitchTo] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'danger' | 'warn'; text: string } | null>(null);
  const link = inviteLink(row);
  const others = members.filter((m) => m.id !== me?.id);
  const seenLine = useSeenLine();
  const now = useNow(60_000);

  async function changeTrip(to: string) {
    await stopTrack(); // a walk being recorded belongs to the trip it was started in
    pocketMode.set(false);
    await switchTrip(tripId, to); // reloads the app in the other trip
  }
  async function chooseAgain() {
    await stopTrack();
    pocketMode.set(false);
    leaveNearby(); // direct links were made in the old name
    await setMyMember(tripId, '');
    location.assign('/'); // start afresh, so nothing the app holds in memory still belongs to the old name
  }
  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: trip.name, text: `Join ${trip.name} on Trip Companion`, url: link });
      else await copy();
    } catch {
      /* the share sheet was dismissed */
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setMessage({ tone: 'ok', text: 'Invite link copied.' });
    } catch {
      setMessage({ tone: 'danger', text: 'Could not copy. Press and hold the link to copy it by hand.' });
    }
  }
  const day = (d: string) => `${describeDate(d).day} ${describeDate(d).month}`;

  return (
    <Screen title="More">
      <p className="mt-1 text-ink-soft">{trip.name}</p>

      {message && (
        <div className="mt-4">
          <Notice tone={message.tone}>{message.text}</Notice>
        </div>
      )}

      <div className="more-pane">
        {me && (
          <Section title="You">
            <List>
              <Row leading={<MemberAvatar member={me} />} title={me.name} detail={readOnly ? 'Your name, picture and emergency details, as they were' : 'Your name, picture and emergency details'} trailing={chevron} onClick={() => openEditor({ kind: 'profile', memberId: me.id })} label="Your name, picture and emergency details" />
              {!readOnly && <Do onClick={() => pinSheet.set('mine')} icon={<Lock className={ICON} aria-hidden />} title={me.pinHash ? 'Your account is locked with a code' : 'Lock your account with a code'} detail={me.pinHash ? 'Change or remove the code' : 'Optional. A 4-digit code to protect your account'} />}
              {/* In a saved copy this only changes whose view the trip is seen through, on this device. */}
              <Do onClick={() => setWhoOpen(true)} icon={<UserRoundPen className={ICON} aria-hidden />} title={readOnly ? 'See the trip as someone else' : `Not ${me.name}? Choose who you are`} detail={readOnly ? 'Their balances and check-ins, as they saw them' : `If this ${DEVICE} was set up under the wrong name`} />
            </List>
          </Section>
        )}

        <Section title="Group">
          <List>
            {others.map((m) => (
              <Row
                key={m.id}
                leading={<MemberAvatar member={m} />}
                title={m.name}
                detail={seenLine(m, now).text ? <span className={cx(seenLine(m, now).low && 'font-semibold text-danger')}>{seenLine(m, now).text}</span> : undefined}
                trailing={chevron}
                onClick={() => openEditor({ kind: 'profile', memberId: m.id })}
                label={[m.name, seenLine(m, now).text].filter(Boolean).join('. ')}
              />
            ))}
            {others.length === 0 && <Row leading={<Users className={ICON} aria-hidden />} title={readOnly ? 'Nobody else' : 'Nobody else yet'} detail={readOnly ? 'Nobody else was in this trip' : 'Invite the people you are travelling with'} />}
          </List>
          {!readOnly && (
            <Button variant="primary" className="mt-3" onClick={() => setInviteOpen(true)} icon={<Share2 className="size-5" aria-hidden />}>
              Invite someone
            </Button>
          )}
        </Section>

        <Section title="Talk" className="lg:hidden">
          <List>
            {!readOnly && <Go to="/walkie" icon={<Radio className={ICON} aria-hidden />} title="Walkie-talkie" detail="Hold to talk, for use on the move" />}
            <Go to="/talk" icon={<MessageSquare className={ICON} aria-hidden />} title="Group chat" detail={readOnly ? 'The messages, voice notes and locations sent' : 'Messages, voice notes and locations'} />
            {!readOnly && <Go to="/nearby" icon={<Link2 className={ICON} aria-hidden />} title="Nearby, with no internet" detail="Link phones on one hotspot" />}
          </List>
        </Section>

        <Section title="Trip tools" className="lg:hidden">
          <List>
            <Go to="/lists" icon={<ListChecks className={ICON} aria-hidden />} title="Lists" detail="To-dos, packing, documents" />
            <Go to="/card" icon={<Contact className={ICON} aria-hidden />} title="Emergency card" detail="Who you are, blood group, who to call" />
            {!readOnly && (
              <>
                <Go to="/sos" icon={<Siren className={ICON} aria-hidden />} title="Emergency numbers" detail="Signals, rescue numbers, your location" />
                <Go to="/ready" icon={<CloudOff className={ICON} aria-hidden />} title="Ready for no signal?" detail={`Check this ${DEVICE} before leaving Wi-Fi`} />
                <Go to="/start" icon={<BookOpen className={ICON} aria-hidden />} title="Setup guide" detail="The step-by-step tour, again" />
              </>
            )}
          </List>
        </Section>

        <Section title="Your trips">
          <List>
            {(trips ?? []).map((t) => {
              const open = t.id === tripId;
              const days = t.startDate && t.endDate ? `${day(t.startDate)} to ${day(t.endDate)}` : t.startDate ? `From ${day(t.startDate)}, no last day` : '';
              return (
                <Row
                  key={t.id}
                  title={t.name}
                  detail={[open ? 'Open now' : 'Tap to open', t.saved ? 'Saved copy, view only' : '', days, !open && t.unsent > 0 ? `${t.unsent} to send` : ''].filter(Boolean).join(' · ')}
                  trailing={open ? <Check className="size-5 text-ok" aria-label="Open now" /> : chevron}
                  onClick={open ? undefined : () => setSwitchTo(t.id)}
                  label={open ? undefined : `${t.name}. Open to switch to it`}
                />
              );
            })}
            {!readOnly && <Do onClick={() => openEditor({ kind: 'trip' })} icon={<CalendarCog className={ICON} aria-hidden />} title="Change this trip's name or dates" detail="For everyone in the group" />}
            <Go to="/add-trip" icon={<Plus className={ICON} aria-hidden />} title="Add another trip" detail="Join with a link, start a new one, or open a saved trip" />
            <Do onClick={() => setLeaveOpen(true)} icon={<LogOut className={ICON} aria-hidden />} title={readOnly ? 'Remove this saved copy' : 'Leave this trip'} detail={readOnly ? `From this ${DEVICE} only. You can open the file again any time` : `Removes it from this ${DEVICE} only. The others keep everything`} danger />
          </List>
        </Section>

        <Section title="App">
          <List>
            <Go to="/settings" className="lg:hidden" icon={<SettingsIcon className={ICON} aria-hidden />} title="Settings" detail={readOnly ? 'Theme and sounds' : 'Theme, sounds, notifications, backup'} />
            <Go to="/permissions" className="lg:hidden" icon={<ShieldCheck className={ICON} aria-hidden />} title="Permissions" detail="Microphone, camera, location: check and fix" />
            <Go to="/storage" className="lg:hidden" icon={<HardDrive className={ICON} aria-hidden />} title="Storage" detail={`What is kept on this ${DEVICE}, and freeing space`} />
            <Do onClick={() => setReportOpen(true)} icon={<LifeBuoy className={ICON} aria-hidden />} title="Report a problem" detail="Something went wrong? Tell the person who runs the app" />
            <Go to="/owner" className="lg:hidden" icon={<KeyRound className={ICON} aria-hidden />} title="Owner tools" detail="For the person who runs this app" />
          </List>
          <InstallRow />
        </Section>
      </div>

      <Sheet open={inviteOpen} onOpenChange={setInviteOpen} title="Invite to the trip" description="Anyone with this link can see and change everything in the trip. Share it only with your group.">
        <div className="flex flex-col items-center gap-4">
          <QrCode value={link} label="Invite link as a QR code" />
          <p className="w-full select-all break-all rounded-md bg-wash p-3 text-xs">{link}</p>
          <div className="grid w-full grid-cols-2 gap-2">
            <Button variant="primary" onClick={() => void share()} icon={<Share2 className="size-5" aria-hidden />}>
              Share link
            </Button>
            <Button onClick={() => void copy()} icon={<Copy className="size-5" aria-hidden />}>
              Copy link
            </Button>
          </div>
          <p className="text-sm text-ink-soft">On iPhone, add the app to the Home Screen first, then paste the link inside the app. A link opened in Safari joins Safari, not the app.</p>
        </div>
      </Sheet>

      <LeaveSheet open={leaveOpen} onClose={() => setLeaveOpen(false)} />
      <ReportSheet open={reportOpen} onClose={() => setReportOpen(false)} />
      {(() => {
        const other = (trips ?? []).find((t) => t.id === switchTo);
        const dates = other ? (other.startDate && other.endDate ? `${day(other.startDate)} to ${day(other.endDate)}` : other.startDate ? `From ${day(other.startDate)}, no last day` : 'No dates set') : '';
        return (
          <Sheet
            open={!!other}
            onOpenChange={(o) => !o && !switching && setSwitchTo(null)}
            title={other?.name ?? 'Trip'}
            description={dates}
            footer={
              <Button
                variant="primary"
                size="lg"
                block
                disabled={switching}
                onClick={() => {
                  if (!other) return;
                  setSwitching(true);
                  void changeTrip(other.id);
                }}
              >
                {switching ? 'Opening…' : 'Switch to this trip'}
              </Button>
            }
          >
            <p>
              You are in <span className="font-semibold">{trip.name}</span> now. Switching opens this other trip instead: its plan, money, chat and map.
            </p>
            {other && other.unsent > 0 && <p className="mt-2 font-semibold">{other.unsent} {other.unsent === 1 ? 'change' : 'changes'} made there on this {DEVICE} are still waiting to be sent.</p>}
            <p className="mt-2 text-sm text-ink-soft">The app reloads to do this. {trip.name} stays on this {DEVICE} and keeps syncing; switch back the same way.</p>
          </Sheet>
        );
      })()}
      <Sheet
        open={whoOpen}
        onOpenChange={(o) => !o && setWhoOpen(false)}
        title={readOnly ? 'See the trip as someone else?' : `Is this ${DEVICE} not ${me?.name ?? 'yours'}?`}
        description={readOnly ? 'You go back to the list of names and choose whose view to look through. Nothing in the saved copy changes.' : `You go back to the list of names and choose who you are. Nothing is deleted: you stay in the trip, and what was already added under ${me?.name ?? 'this name'} stays under that name.`}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={() => setWhoOpen(false)}>Cancel</Button>
            <Button variant="primary" onClick={() => void chooseAgain()}>
              Choose again
            </Button>
          </div>
        }
      >
        {null}
      </Sheet>
    </Screen>
  );
}

/**
 * Leaving a trip. Anything this phone has not sent yet is shown first, with a way to send it; only
 * then (or on an explicit "leave anyway") is the trip removed from the phone.
 */
function LeaveSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { tripId, trip, me, readOnly } = useTrip();
  // Money still owed either way holds leaving back, the same rule as the owner removing someone.
  const money = useMoney();
  const show = useShow();
  const owed = money && me ? openFor(money, me.id, trip.baseCurrency) : 0;
  // Re-checked whenever the trip's sync state or its files change.
  const stamp = useLiveQuery(async () => `${JSON.stringify((await db.trips.get(tripId))?.serverVector ?? {})}|${await db.files.count()}`, [tripId]);
  const [waiting, setWaiting] = useState<{ changes: number; files: number; privateDocs: number } | null>(null);
  const [syncing, setSyncing] = useState(false);
  // A saved copy leaves the maps alone unless asked: the live trips on this phone use them too.
  const [maps, setMaps] = useState(!readOnly);
  const mapBytes = useLiveQuery(async () => (await db.packs.toArray()).reduce((sum, p) => sum + Math.min(p.bytes, p.have * p.chunkSize), 0), []) ?? 0;
  useEffect(() => {
    if (open) void unsynced(tripId).then(setWaiting);
  }, [open, tripId, stamp]);

  const count = (waiting?.changes ?? 0) + (waiting?.files ?? 0);
  async function sync() {
    setSyncing(true);
    setWaiting(await syncBeforeLeaving(tripId));
    setSyncing(false);
  }
  async function leave() {
    await stopTrack(); // a walk being recorded is saved before the trip goes
    await leaveTrip(tripId, maps && mapBytes > 0);
    setCurrentTrip(null);
  }

  // A saved copy owes nobody anything and has nothing to send: it is only taken off this device.
  if (readOnly) {
    return (
      <Sheet
        open={open}
        onOpenChange={(o) => !o && onClose()}
        title={`Remove the saved copy of ${trip.name}?`}
        description={`It is taken off this ${DEVICE}. The file it came from is not touched, so you can open it again any time.`}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={onClose}>Keep it</Button>
            <Button variant="danger" onClick={() => void leave()}>
              Remove
            </Button>
          </div>
        }
      >
        {mapBytes > 0 ? <Toggle label="Also remove the downloaded maps" detail={`Frees ${mb(mapBytes)}. Other trips on this ${DEVICE} use them too.`} on={maps} onChange={setMaps} /> : null}
      </Sheet>
    );
  }

  if (owed !== 0) {
    return (
      <Sheet
        open={open}
        onOpenChange={(o) => !o && onClose()}
        title={`You can't leave ${trip.name} yet`}
        footer={
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={onClose}>Stay</Button>
            <Button variant="primary" onClick={() => (onClose(), openEditor({ kind: 'settle' }))}>
              Settle up
            </Button>
          </div>
        }
      >
        <p>{owesLine('You', owed, show.fmt)}. Settle up first, then you can leave.</p>
      </Sheet>
    );
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Leave ${trip.name}?`}
      description={`The trip is removed from this ${DEVICE}. The others keep everything, and you can join again with the invite link.`}
      footer={
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={onClose}>Stay</Button>
          <Button variant="danger" disabled={waiting === null || syncing} onClick={() => void leave()}>
            {count > 0 ? 'Leave anyway' : 'Leave'}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        {waiting === null ? (
          <p className="text-sm text-ink-soft" role="status">Checking what has been sent…</p>
        ) : count > 0 ? (
          <Notice tone="warn" title={`${count} ${count === 1 ? 'change has' : 'changes have'} not reached the others yet`}>
            <p>If you leave now, {count === 1 ? 'it is' : 'they are'} lost. Connect to the internet and send {count === 1 ? 'it' : 'them'} first.</p>
            <Button className="mt-3" variant="ink" disabled={syncing} onClick={() => void sync()}>
              {syncing ? 'Sending…' : 'Send them now'}
            </Button>
          </Notice>
        ) : waiting.privateDocs > 0 ? null : (
          <Notice tone="ok">Everything on this {DEVICE} has been sent. Nothing will be lost.</Notice>
        )}
        {(waiting?.privateDocs ?? 0) > 0 && (
          <Notice tone="warn" title={`${waiting!.privateDocs} ${waiting!.privateDocs === 1 ? 'document is' : 'documents are'} set to “Only me”`}>
            <p>{waiting!.privateDocs === 1 ? 'It is' : 'They are'} only on this {DEVICE}, so leaving deletes {waiting!.privateDocs === 1 ? 'it' : 'them'}. To keep one, open it in Lists, Documents and share or save it first.</p>
          </Notice>
        )}
        {mapBytes > 0 && <Toggle label="Also remove the downloaded maps" detail={`Frees ${mb(mapBytes)}. Keep them if you will join again soon.`} on={maps} onChange={setMaps} />}
        <p className="text-sm text-ink-soft">Your name stays in the group's records, so the money and the plan still add up for the others.</p>
      </div>
    </Sheet>
  );
}

const ABOUT = ['Walkie-talkie', 'Linking nearby phones', 'Not syncing', 'Notifications', 'Map or location', 'Joining or signing in', 'Money', 'Something else'];

/**
 * Reporting a problem. The app already keeps a record of what it did (see lib/diary.ts), so there is
 * nothing to write: tap what it was about (optional) and send. The record never holds messages,
 * names or codes.
 */
function ReportSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [about, setAbout] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setAbout([]);
  }, [open]);
  async function send() {
    setBusy(true);
    note('user', 'reported-a-problem', { about: about.join(', ') || 'not said', page: location.pathname });
    const sent = await offerDiary(true);
    setBusy(false);
    onClose();
    toast(sent > 0 ? 'Report sent. Thank you.' : `Report saved on this ${DEVICE}. It is sent by itself once there is internet and nothing else is waiting.`);
  }
  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title="Report a problem"
      description="Best done straight after it happens."
      footer={
        <Button variant="primary" size="lg" block disabled={busy} onClick={() => void send()}>
          {busy ? 'Sending…' : 'Send report'}
        </Button>
      }
    >
      <p className="mb-2 text-sm font-semibold">What was it about? Tap any that fit, or none.</p>
      <div className="flex flex-wrap gap-2">
        {ABOUT.map((topic) => {
          const on = about.includes(topic);
          return (
            <button key={topic} type="button" aria-pressed={on} onClick={() => setAbout((list) => (on ? list.filter((t) => t !== topic) : [...list, topic]))} className={cx('min-h-11 rounded-full border-2 px-4 text-sm font-semibold', on ? 'border-ink bg-ink text-snow' : 'border-line bg-paper')}>
              {topic}
            </button>
          );
        })}
      </div>
      <p className="mt-4 text-sm text-ink-soft">
        This sends a record of what the app did on this {DEVICE} over the last while: errors, links that failed, the microphone being refused. It never includes your messages, names, codes or where you are.
      </p>
    </Sheet>
  );
}
