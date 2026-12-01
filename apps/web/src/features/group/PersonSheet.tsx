import { canWhatsApp, describeDate, formatPhone, telLink, toInternational, whatsAppLink } from '@trek/core';
import { useNavigate } from '@tanstack/react-router';
import { BellRing, HeartPulse, MapPin, MessageCircle, Phone } from 'lucide-react';
import { useSyncExternalStore, type ReactNode } from 'react';
import { assess, LEVEL_LABEL, LEVEL_TONE, useHealth } from '@/features/health/data.ts';
import { mapSpot } from '@/features/map/state.ts';
import { onlineMembers } from '@/lib/sync.ts';
import { ago, useNow } from '@/lib/time.ts';
import { useTrip } from '@/lib/trip.tsx';
import { avatarOf, MovingAvatar } from '@/ui/avatars.tsx';
import { cx } from '@/ui/cx.ts';
import { NumberActions } from '@/ui/NumberActions.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';
import { closeEditor, openEditor } from '../editors.ts';
import { sendNudge, useGroup, useSeenLine } from './state.ts';

const QUICK = 'flex min-h-[4.5rem] flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-line bg-paper px-1 py-2 text-center text-sm font-semibold leading-tight active:border-ink active:bg-wash';
const QUICK_OFF = 'flex min-h-[4.5rem] flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-line px-1 py-2 text-center text-sm leading-tight text-ink-soft';

/**
 * Another person in the group: how they are right now, the quick ways to reach them, and their
 * details. To look at, not to change: each person's details are theirs to edit.
 */
export function PersonSheet({ open, memberId }: { open: boolean; memberId?: string }) {
  const { tripId, members, me, readOnly } = useTrip();
  const navigate = useNavigate();
  const group = useGroup();
  const health = useHealth();
  const seenLine = useSeenLine();
  const now = useNow(30_000);
  const online = useSyncExternalStore(onlineMembers.subscribe, onlineMembers.get);
  const m = members.find((x) => x.id === memberId);
  if (!m || !me) return <Sheet open={false} onOpenChange={() => {}} title="Person">{null}</Sheet>;

  const status = seenLine(m, now);
  const here = online.includes(m.id);
  const phone = m.phone ? toInternational(m.phone, 'IN') : '';
  const at = group?.presence.get(m.id);
  const checkin = health?.latest.get(m.id);
  const result = checkin ? assess(checkin) : null;
  const row = (label: string, value: ReactNode) => (
    <div className="flex items-baseline justify-between gap-4 py-2.5">
      <dt className="shrink-0 text-ink-soft">{label}</dt>
      <dd className="min-w-0 text-right font-semibold">{value}</dd>
    </div>
  );

  async function nudge() {
    const sent = await sendNudge(tripId, me!.id, m!.id);
    toast(sent ? (here ? `${m!.name} has been nudged` : `${m!.name} will be nudged as soon as their phone is reached`) : `You nudged ${m!.name} a moment ago. Give it half a minute.`);
  }

  return (
    <Sheet open={open} onOpenChange={(o) => !o && closeEditor()} title={m.name} description={status.text || undefined}>
      {/* A saved copy has no live presence: just the picture, and none of the ways to reach them. */}
      {readOnly ? (
        <MovingAvatar trip={tripId} clip={m.clip} art={avatarOf(m)} photo={m.photo} color={m.color} size="lg" />
      ) : (
        <div className="flex items-center gap-3">
          {/* A box exactly the size of the picture, so the dot sits on its rim (a plain inline span is as tall as a line of text, not as the picture). */}
          <span className="relative inline-flex shrink-0">
            <MovingAvatar trip={tripId} clip={m.clip} art={avatarOf(m)} photo={m.photo} color={m.color} size="lg" dim={!here} />
            <span className={cx('absolute bottom-0 right-0 size-4 rounded-full border-2 border-snow', here ? 'bg-ok' : 'bg-line')} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className={cx('font-semibold', status.low && 'text-danger')}>{status.text}</p>
            <p className="text-sm text-ink-soft">{at ? `On the map ${ago(at.at, now)}` : 'Not sharing their location'}</p>
          </div>
        </div>
      )}

      {/* The quick ways to reach this one person. */}
      {!readOnly && (
      <>
      <div className="mt-4 grid grid-cols-4 gap-2" role="group" aria-label={`Reach ${m.name}`}>
        <button type="button" className={QUICK} onClick={() => void nudge()}>
          <BellRing className="size-6" aria-hidden />
          Nudge
        </button>
        {phone ? (
          <a className={QUICK} href={telLink(phone)}>
            <Phone className="size-6" aria-hidden />
            Call
          </a>
        ) : (
          <span className={QUICK_OFF}>
            <Phone className="size-6" aria-hidden />
            No number
          </span>
        )}
        {phone && canWhatsApp(phone) ? (
          <a className={QUICK} href={whatsAppLink(phone)} target="_blank" rel="noopener noreferrer">
            <MessageCircle className="size-6" aria-hidden />
            WhatsApp
          </a>
        ) : (
          <span className={QUICK_OFF}>
            <MessageCircle className="size-6" aria-hidden />
            WhatsApp
          </span>
        )}
        {at ? (
          <button
            type="button"
            className={QUICK}
            onClick={() => {
              mapSpot.set({ lat: at.lat, lon: at.lon, member: m.id, at: at.at });
              closeEditor();
              void navigate({ to: '/map' });
            }}
          >
            <MapPin className="size-6" aria-hidden />
            On the map
          </button>
        ) : (
          <span className={QUICK_OFF}>
            <MapPin className="size-6" aria-hidden />
            No location
          </span>
        )}
      </div>
      <p className="mt-2 text-xs text-ink-soft">A nudge buzzes {m.name}'s phone and tells only them. It is not shown in the group chat.</p>
      </>
      )}

      {checkin && result && (
        <button type="button" onClick={() => openEditor({ kind: 'checkinDetail', id: checkin.id })} className="mt-4 flex min-h-14 w-full items-center gap-3 rounded-lg border-2 border-line px-3 py-2 text-left active:bg-wash">
          <HeartPulse className={cx('size-6 shrink-0', (LEVEL_TONE[result.level] === 'danger' || LEVEL_TONE[result.level] === 'warn') && 'text-danger')} aria-hidden />
          <span className="min-w-0 flex-1">
            <span className={cx('block font-semibold', (LEVEL_TONE[result.level] === 'danger' || LEVEL_TONE[result.level] === 'warn') && 'text-danger')}>{LEVEL_LABEL[result.level]}</span>
            <span className="block text-sm text-ink-soft">
              Last check-in, {describeDate(checkin.date).day} {describeDate(checkin.date).month}. Tap to see what was answered.
            </span>
          </span>
        </button>
      )}

      <dl className="mt-4 divide-y divide-line border-y border-line" aria-label={`${m.name}'s details`}>
        {row('Phone', m.phone ? <NumberActions shown={formatPhone(m.phone)} dial={phone} /> : 'Not given')}
        {row('Blood group', m.bloodGroup || 'Not given')}
        {m.medical && row('Allergies, medicines, conditions', m.medical)}
        {m.nationality && row('Nationality', m.nationality)}
        {m.emergencyName && row(`At home: ${m.emergencyName}${m.emergencyRelation ? ` (${m.emergencyRelation})` : ''}`, m.emergencyPhone ? <NumberActions shown={formatPhone(m.emergencyPhone)} dial={toInternational(m.emergencyPhone, 'IN')} /> : '')}
        {m.emergency2Name && row(`At home: ${m.emergency2Name}${m.emergency2Relation ? ` (${m.emergency2Relation})` : ''}`, m.emergency2Phone ? <NumberActions shown={formatPhone(m.emergency2Phone)} dial={toInternational(m.emergency2Phone, 'IN')} /> : '')}
        {m.insurer && row('Insurance', [m.insurer, m.policyNo].filter(Boolean).join(', '))}
      </dl>
      {!readOnly && <p className="mt-2 text-sm text-ink-soft">Only {m.name} can change these. If something is wrong, ask them to correct it under More.</p>}
    </Sheet>
  );
}
