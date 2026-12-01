import { canWhatsApp, type Alert, type Member } from '@trek/core';
import { Check, MessageCircle, MessageSquareText, Share2, Siren, UserPlus, X } from 'lucide-react';
import { openEditor } from '@/features/editors.ts';
import { homeContacts, smsLink, sosText, whatsAppTextLink, type HomeContact } from '@/features/health/card.ts';
import { inviteLink } from '@/lib/join.ts';
import { nameOf } from '@/lib/position.ts';
import { nowLocal } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { cx } from '@/ui/cx.ts';
import { toast } from '@/ui/Toast.tsx';
import { cancelAlert, resolveAlert, sendAlertNow, setAlertNote, SOS_GRACE_MS } from './alerts.ts';

const REASONS = ['Injured, cannot walk', 'Altitude sickness', 'Lost', 'Stuck by weather'];
const sentAtText = (at: number) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true, timeZoneName: 'short' });

/** The text sent to people at home about `about`'s SOS. `relayedBy` is set when a companion sends it for them. */
export function useSosText(alert: Alert, about: Member | undefined, relayedBy?: Member): string {
  const { members, row } = useTrip();
  if (!about) return '';
  const position = alert.lat !== undefined && alert.lon !== undefined ? { lat: alert.lat, lon: alert.lon, at: alert.posAt || alert.at } : null;
  return sosText({
    member: about,
    companions: members.filter((m) => m.id !== about.id),
    what: alert.note,
    position,
    placeName: position ? nameOf(position) : '',
    now: Date.now(),
    sentAt: sentAtText(alert.at),
    today: nowLocal().date,
    link: inviteLink(row),
    ...(relayedBy ? { relayedBy: { name: relayedBy.name, phone: relayedBy.phone } } : {}),
  });
}

/** One person at home, with the two ways to reach them. Each opens the messaging app with the SOS already written. */
export function HomeContactRow({ contact, text }: { contact: HomeContact; text: string }) {
  const whatsApp = canWhatsApp(contact.phone.replace(/[^\d+]/g, ''));
  const who = contact.name || 'Emergency contact';
  return (
    <li className="rounded-md border-2 border-line bg-paper p-3">
      <p className="font-bold leading-tight">
        {who}
        {contact.relation && <span className="font-normal text-ink-soft"> · {contact.relation}</span>}
      </p>
      <p className="tnum text-sm text-ink-soft">{contact.phone}</p>
      <div className={cx('mt-2 grid gap-2', whatsApp ? 'grid-cols-2' : 'grid-cols-1')}>
        <a href={smsLink(contact.phone, text)} aria-label={`Text message to ${who}`} className="flex h-12 items-center justify-center gap-2 rounded-md bg-ink font-bold text-snow active:opacity-85">
          <MessageSquareText className="size-4" aria-hidden /> Text
        </a>
        {whatsApp && (
          <a href={whatsAppTextLink(contact.phone, text)} target="_blank" rel="noreferrer" aria-label={`WhatsApp to ${who}`} className="flex h-12 items-center justify-center gap-2 rounded-md bg-wash font-bold active:bg-line">
            <MessageCircle className="size-4" aria-hidden /> WhatsApp
          </a>
        )}
      </div>
    </li>
  );
}

/**
 * What the sender sees after pressing SOS: a one-minute countdown they can stop, then confirmation
 * that the group was told, and the people at home one tap away.
 */
export function SosScreen({ alert, now, onClose }: { alert: Alert; now: number; onClose: () => void }) {
  const { tripId, me, members, allMembers } = useTrip();
  const text = useSosText(alert, me ?? undefined);
  if (!me) return null;
  const counting = now < alert.notifyAt;
  const left = Math.max(0, Math.ceil((alert.notifyAt - now) / 1000));
  const contacts = homeContacts(me);
  const others = members.filter((m) => m.id !== me.id);
  const seenBy = Object.keys(alert.seen).map((id) => allMembers.find((m) => m.id === id)?.name ?? 'someone');

  async function share() {
    try {
      if (navigator.share) await navigator.share({ text });
      else {
        await navigator.clipboard.writeText(text);
        toast('Message copied');
      }
    } catch {
      /* closed without sharing */
    }
  }

  return (
    <div className="fixed inset-0 z-[70] flex justify-center bg-snow" role="dialog" aria-modal="true" aria-label="SOS">
      <div className="flex w-full max-w-[30rem] flex-col">
        <header className="shrink-0 bg-[#c8102e] px-4 pb-4 pt-[calc(var(--safe-top)+12px)] text-white">
          <div className="flex items-center gap-2">
            <Siren className="size-5" aria-hidden />
            <p className="flex-1 text-sm font-bold uppercase tracking-widest">SOS</p>
            {!counting && (
              <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 inline-flex size-11 items-center justify-center rounded-full active:bg-white/20">
                <X className="size-5" aria-hidden />
              </button>
            )}
          </div>
          {counting ? (
            <div className="mt-2 flex items-center gap-4" role="timer" aria-live="off">
              <p className="display tnum inline-flex size-16 shrink-0 items-center justify-center rounded-full bg-white text-4xl leading-none text-[#c8102e]">{left}</p>
              <div className="min-w-0">
                <p className="whitespace-nowrap text-lg font-bold leading-tight">Telling your group in {left} s</p>
                <p className="mt-0.5 text-sm opacity-90">You do not need to do anything. Pressed by mistake? Cancel below.</p>
              </div>
            </div>
          ) : (
            <div className="mt-2 flex items-center gap-3">
              <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-full bg-white text-[#c8102e]">
                <Check className="size-7" aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-xl font-bold leading-tight">{others.length > 0 ? 'Your group has been told' : 'SOS saved'}</p>
                <p className="mt-0.5 text-sm opacity-90">
                  {others.length === 0 ? 'Nobody else is in this trip yet.' : seenBy.length > 0 ? `Seen by ${seenBy.join(', ')}.` : 'Not seen yet. It reaches them as soon as your phones connect.'}
                </p>
              </div>
            </div>
          )}
          {counting && (
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/30" aria-hidden>
              <div className="h-full origin-left bg-white transition-transform duration-1000 ease-linear" style={{ transform: `scaleX(${Math.min(1, (alert.notifyAt - now) / SOS_GRACE_MS)})` }} />
            </div>
          )}
          <div className={cx('mt-4 grid gap-2', counting ? 'grid-cols-2' : 'grid-cols-1')}>
            {counting ? (
              <>
                <button type="button" onClick={() => void cancelAlert(tripId, alert.id)} className="h-14 rounded-md bg-white text-base font-bold text-[#11224a] active:opacity-85">
                  Cancel, I am OK
                </button>
                <button type="button" onClick={() => void sendAlertNow(tripId, alert.id)} className="h-14 rounded-md border-2 border-white text-base font-bold active:bg-white/20">
                  Send now
                </button>
              </>
            ) : (
              <button type="button" onClick={() => void resolveAlert(tripId, alert.id)} className="h-12 rounded-md bg-white text-base font-bold text-[#11224a] active:opacity-85">
                I am OK now, tell them
              </button>
            )}
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(var(--safe-bottom)+24px)] pt-4">
          <section aria-label="What happened">
            <h2 className="text-sm font-bold">What happened? <span className="font-normal text-ink-soft">Optional, one tap</span></h2>
            <div className="mt-2 flex flex-wrap gap-2">
              {REASONS.map((r) => (
                <button key={r} type="button" aria-pressed={alert.note === r} onClick={() => void setAlertNote(tripId, alert.id, alert.note === r ? '' : r)} className={cx('h-11 rounded-full border-2 px-3.5 text-sm font-semibold', alert.note === r ? 'border-ink bg-ink text-snow' : 'border-line bg-paper')}>
                  {r}
                </button>
              ))}
            </div>
          </section>

          <section className="mt-6" aria-label="People at home">
            <h2 className="display text-xl">Tell people at home</h2>
            <p className="mt-1 text-sm text-ink-soft">One tap opens the message, already written with your position and details. Then press send there. A text needs phone signal only, not internet.</p>
            {contacts.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {contacts.map((c) => (
                  <HomeContactRow key={c.phone} contact={c} text={text} />
                ))}
              </ul>
            ) : (
              <div className="mt-3 rounded-md border-2 border-dashed border-line p-3">
                <p className="font-semibold">No emergency contact saved</p>
                <p className="text-sm text-ink-soft">Add someone at home so an SOS can reach them.</p>
                <button type="button" onClick={() => openEditor({ kind: 'profile', memberId: me.id })} className="mt-2 flex h-11 items-center gap-2 rounded-md bg-wash px-3 font-semibold active:bg-line">
                  <UserPlus className="size-4" aria-hidden /> Add a contact
                </button>
              </div>
            )}
            <button type="button" onClick={() => void share()} className="mt-2 flex h-12 w-full items-center justify-center gap-2 rounded-md bg-wash font-semibold active:bg-line">
              <Share2 className="size-4" aria-hidden /> Send to someone else
            </button>
          </section>

          <details className="mt-5 rounded-md bg-wash">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between px-3 text-sm font-semibold">
              Read the message <span className="font-normal underline">Show</span>
            </summary>
            <pre className="whitespace-pre-wrap break-words px-3 pb-3 font-[inherit] text-sm" data-testid="sos-text">
              {text}
            </pre>
          </details>

          <p className="mt-4 text-xs text-ink-soft">Your friends' phones show the same buttons, so they can message your family for you if you cannot.</p>
        </div>
      </div>
    </div>
  );
}
