import { DEVICE } from '@/lib/device.ts';
import { canWhatsApp, telLink, whatsAppLink, type Member } from '@trek/core';
import { BellOff, BellRing, MessageCircle, Pencil, Phone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { openEditor } from '@/features/editors.ts';
import { cardLines, cardText, homeContacts } from '@/features/health/card.ts';
import { INSECURE_REASON, insecureAddress } from '@/lib/prefs.ts';
import { nowLocal } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { Notice } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { QrCode } from '@/ui/QrCode.tsx';
import { Screen } from '@/ui/Screen.tsx';
import { toast } from '@/ui/Toast.tsx';

const TAG = 'emergency-card';
const LABEL = 'text-[11px] font-bold uppercase tracking-wider text-ink-soft';

/** One labelled detail on the card. Empty ones are shown as a dash, so a helper can see it was not filled in. */
function Fact({ label, value, wide, small }: { label: string; value: string; wide?: boolean; small?: boolean }) {
  if (small && !value) return null;
  return (
    <div className={cx('border-b border-line py-2.5 last:border-b-0', wide && 'col-span-2')}>
      <dt className={LABEL}>{label}</dt>
      <dd className={cx('whitespace-pre-wrap break-words font-semibold leading-snug', small ? 'text-base' : 'text-lg', !value && 'text-ink-soft')}>{value || '—'}</dd>
    </div>
  );
}

/** One person's emergency card: who they are and who to call, to show to or be scanned by a helper. */
export function Card() {
  const { trip, members, me, readOnly } = useTrip();
  const today = nowLocal().date;
  // A link can ask for one person's card ("/card?who=…"), as the check-in screens do.
  const [whose, setWhose] = useState<string | null>(() => new URLSearchParams(location.search).get('who'));
  const member = members.find((m) => m.id === (whose ?? me?.id)) ?? me ?? members[0];
  if (!member) return <Screen title="My card" back="/more">{null}</Screen>;
  const mine = member.id === me?.id;
  const lines = cardLines(member, members.filter((m) => m.id !== member.id), trip?.name ?? '', today);
  const text = cardText(lines);
  const value = (label: string) => lines.find((l) => l.label === label)?.value ?? '';
  const contacts = homeContacts(member);
  const others = members.filter((m) => m.id !== member.id);
  const missing = ['bloodGroup', 'phone', 'nationality', 'emergencyPhone'].filter((f) => !member[f as keyof Member]).length;

  return (
    <Screen title={mine ? 'My card' : `${member.name}'s card`} back="/more">
<div className="wide-split">
<div>
      {members.length > 1 && (
        <ul className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-3" aria-label="Whose card">
          {members.map((m) => (
            <li key={m.id}>
              <button type="button" aria-pressed={m.id === member.id} onClick={() => setWhose(m.id)} className={cx('flex min-h-11 items-center gap-2 rounded-full border-2 py-1 pl-1 pr-3.5 text-sm font-semibold', m.id === member.id ? 'border-ink bg-ink text-snow' : 'border-line bg-paper')}>
                <MemberAvatar member={m} size="sm" />
                {m.id === me?.id ? 'You' : m.name}
              </button>
            </li>
          ))}
        </ul>
      )}

      <article className="overflow-hidden rounded-lg border-2 border-ink bg-paper" aria-label={`Emergency card of ${member.name}`}>
        <header className="flex items-center gap-3 bg-[#c8102e] px-4 py-3 text-white">
          <MemberAvatar member={member} size="lg" />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-bold uppercase tracking-widest opacity-90">Emergency card</p>
            <h2 className="display truncate text-3xl leading-tight">{member.name}</h2>
          </div>
          <p className="shrink-0 rounded-md bg-white px-3 py-1 text-center text-[#c8102e]">
            <span className="block text-[10px] font-bold uppercase leading-3 tracking-wider">Blood</span>
            <span className="display block text-3xl leading-8">{member.bloodGroup || '?'}</span>
          </p>
        </header>

        <dl className="grid grid-cols-2 gap-x-4 px-4">
          <Fact label="Nationality" value={member.nationality} />
          <Fact label="Born" value={value('Born')} />
          <Fact label="Phone" value={member.phone} wide />
          {member.medical.trim() && (
            <div className="col-span-2 -mx-4 border-y-2 border-marigold bg-amber-wash px-4 py-2.5">
              <dt className={LABEL}>Medical</dt>
              <dd className="whitespace-pre-wrap break-words font-semibold leading-snug">{member.medical.trim()}</dd>
            </div>
          )}
        </dl>

        <section className="border-t-2 border-line px-4 py-3">
          <h3 className={LABEL}>In an emergency, call</h3>
          {contacts.length === 0 && <p className="mt-1 font-semibold text-danger">Nobody saved yet</p>}
          <ul className="mt-1 divide-y divide-line">
            {contacts.map((c) => {
              const dial = c.phone.replace(/[^\d+]/g, '');
              return (
                <li key={c.phone} className="flex items-center gap-2 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-lg font-bold leading-tight">
                      {c.name || 'Emergency contact'}
                      {c.relation && <span className="text-base font-normal text-ink-soft"> · {c.relation}</span>}
                    </p>
                    <p className="tnum text-ink-soft">{c.phone}</p>
                  </div>
                  {canWhatsApp(dial) && (
                    <a href={whatsAppLink(dial)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${c.name || 'contact'}`} className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-wash active:bg-line">
                      <MessageCircle className="size-5" aria-hidden />
                    </a>
                  )}
                  <a href={telLink(dial)} aria-label={`Call ${c.name || 'contact'}`} className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-ink text-snow active:opacity-85">
                    <Phone className="size-5" aria-hidden />
                  </a>
                </li>
              );
            })}
          </ul>
        </section>

        {(value('Insurance') || others.length > 0) && (
          <dl className="border-t-2 border-line px-4">
            <Fact label="Insurance" value={value('Insurance')} wide small />
            <Fact label="Travelling with" value={others.map((m) => [m.name, m.phone].filter(Boolean).join(' ')).join('\n')} wide small />
          </dl>
        )}

        <section className="flex items-center gap-4 border-t-2 border-line bg-white p-4 text-[#11224a]">
          <div className="w-36 shrink-0">
            <QrCode value={text} label={`Code holding the emergency card of ${member.name}`} />
          </div>
          <div className="min-w-0">
            <h3 className="display text-xl leading-tight">Scan to read this card</h3>
            <p className="mt-1 text-sm leading-snug">Any phone camera reads it. No internet and no app needed.</p>
          </div>
        </section>
      </article>

</div>
<div>
      {/* A saved copy shows the card as it was: nothing to fill in, change or pin to the lock screen. */}
      {missing > 0 && !readOnly && (
        <div className="mt-3">
          <Notice tone="warn" title={mine ? 'Your card is not complete' : `${member.name}'s card is not complete`}>
            {missing === 1 ? 'One important detail is' : `${missing} important details are`} missing. Fill them in now, while there is time.
          </Notice>
        </div>
      )}
      {!readOnly && <div className="mt-3">
        {mine ? (
          <Button block icon={<Pencil className="size-4" aria-hidden />} onClick={() => openEditor({ kind: 'profile', memberId: member.id })}>
            Edit my details
          </Button>
        ) : (
          <p className="text-sm text-ink-soft">Only {member.name} can change these details.</p>
        )}
      </div>}

      {mine && !readOnly && <LockScreenCard title={`Emergency card: ${member.name}`} body={lines.filter((l) => l.label !== 'Name').map((l) => `${l.label}: ${l.value}`).join('\n')} />}
</div>
</div>
    </Screen>
  );
}

/** Keeps the card in the phone's notification list, so it can be read without unlocking. */
function LockScreenCard({ title, body }: { title: string; body: string }) {
  const [shown, setShown] = useState(false);
  const [problem, setProblem] = useState('');
  const supported = typeof Notification !== 'undefined' && 'serviceWorker' in navigator;

  useEffect(() => {
    if (!supported || insecureAddress()) return;
    void navigator.serviceWorker.ready.then((r) => r.getNotifications({ tag: TAG })).then((n) => setShown(n.length > 0)).catch(() => {});
  }, [supported]);

  async function show() {
    setProblem('');
    if (insecureAddress()) return setProblem(INSECURE_REASON);
    if (!supported) return setProblem('This browser cannot show notifications. On an iPhone, first add the app to the Home Screen (Share, then Add to Home Screen) and open it from there.');
    const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (permission !== 'granted') return setProblem(`Notifications are switched off for this app. Allow them in the ${DEVICE} settings, then try again.`);
    try {
      const registration = await navigator.serviceWorker.ready;
      await registration.showNotification(title, { body, tag: TAG, requireInteraction: true, silent: true, icon: '/icon-192.png' });
      setShown(true);
      toast('It is in your notifications now');
    } catch {
      setProblem(`The ${DEVICE} refused to show it. Check that notifications are allowed for this app.`);
    }
  }

  async function remove() {
    const registration = await navigator.serviceWorker.ready;
    for (const n of await registration.getNotifications({ tag: TAG })) n.close();
    setShown(false);
  }

  return (
    <section className="mt-3 rounded-lg border-2 border-line bg-paper p-4">
      <h3 className="font-bold">Readable while the {DEVICE} is locked</h3>
      <p className="mb-3 mt-0.5 text-sm text-ink-soft">Keeps this card in your notifications, so a helper can read it without your passcode. Swipe it away any time.</p>
      {shown ? (
        <Button block icon={<BellOff className="size-4" aria-hidden />} onClick={() => void remove()}>
          Remove from notifications
        </Button>
      ) : (
        <Button block variant="ink" icon={<BellRing className="size-4" aria-hidden />} onClick={() => void show()}>
          Show on the lock screen
        </Button>
      )}
      {shown && <p className="mt-2 text-sm text-ink-soft">Lock the {DEVICE} and check you can read it. If it says “contents hidden”, set lock-screen notifications to show all content in the {DEVICE} settings. Show it again after editing your details.</p>}
      {problem && <p className="mt-2 text-sm font-semibold text-danger">{problem}</p>}
    </section>
  );
}
