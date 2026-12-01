import { pinSheet } from '@/features/PinSheet.tsx';
import { addDays, describeDate, MAX_STOP_LINKS, MAX_STOP_PHOTOS, newEntityId, orderBetween, zoneDifference, zoneName, zoneOffsetLabel, STOP_KINDS, STOP_STATUSES, TRANSPORT_MODES, TYPES, type Json, type Stop } from '@trek/core';
import { ArrowDown, ArrowUp, Camera, ChevronDown, ClipboardPaste, ImagePlus, Lock, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { putFile } from '@/lib/files.ts';
import { describeLink, findUrls, noteFrom } from '@/lib/links.ts';
import { shrinkPhoto } from '../money/receipt.ts';
import { LinkCard, Photo } from './Extras.tsx';
import type { Change } from '@/lib/store.ts';
import { deviceZone, nowLocal } from '@/lib/time.ts';
import { DEVICE } from '@/lib/device.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { Field, Segmented, TextArea, TextInput } from '@/ui/fields.tsx';
import { Picker, SuggestInput } from '@/ui/Picker.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';
import { closeEditor, type EditorState } from '../editors.ts';
import { findPlace, PLACE_SUGGESTIONS } from '../map/places.ts';
import { KIND_LABEL, MODE_LABEL, STATUS_LABEL, stopTitle, type Itinerary } from './data.ts';
import { TaskCheck } from './StopCard.tsx';

interface Props {
  itinerary: Itinerary;
  /** The stop being edited, or undefined when adding. */
  id?: string;
  /** Date to add to. */
  date?: string;
  /** Starting values when adding from the map. */
  prefill?: Extract<EditorState, { kind: 'stop' }>['prefill'];
  /** Starting values for a note made from something copied or shared from another app. */
  note?: Extract<EditorState, { kind: 'stop' }>['note'];
  open: boolean;
}

type Draft = Pick<Stop, 'kind' | 'title' | 'from' | 'to' | 'date' | 'start' | 'end' | 'zone' | 'status' | 'mode' | 'notes' | 'overnight' | 'booking' | 'contact' | 'decision' | 'photos' | 'links'> & { ele: string };

/**
 * Every time zone, to search by city or country. The ones this trip is likely to need come first:
 * Nepal, India, wherever this phone is now, and whatever the entry already has.
 */
function zoneOptions(current: string): { value: string; label: string; detail: string }[] {
  let all: string[] = [];
  try {
    all = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? [];
  } catch {
    /* an older phone: the short list alone */
  }
  const first = [...new Set(['Asia/Kathmandu', 'Asia/Kolkata', deviceZone(), current])];
  return [...first, ...all.filter((z) => !first.includes(z) && z !== 'Asia/Katmandu' && z !== 'Asia/Calcutta')].map((z) => ({ value: z, label: zoneName(z), detail: `${zoneOffsetLabel(z)}, ${z.replace(/_/g, ' ')}` }));
}

const blank = (date: string): Draft => ({
  kind: 'activity', title: '', from: '', to: '', date, start: '', end: '', zone: deviceZone(), status: 'idea', mode: 'bus', notes: '', overnight: false, booking: '', contact: '', decision: '', ele: '', photos: [], links: [],
});

/**
 * The zone a new entry most likely belongs to: the one the rest of that day is in, else the one
 * most of the plan is in, else this phone's. (Planning a Nepal day from a phone still on India time
 * should give Nepal time, not the phone's.)
 */
function zoneAround(stops: readonly Stop[], date: string): string {
  const most = (list: readonly Stop[]) => {
    const count = new Map<string, number>();
    for (const s of list) if (s.start || s.end) count.set(s.zone, (count.get(s.zone) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
  };
  return most(stops.filter((s) => s.date === date)) ?? most(stops) ?? deviceZone();
}

export function StopEditor({ itinerary, id, date, prefill, note, open }: Props) {
  const { save, trip, me, tripId } = useTrip();
  const existing = id ? itinerary.all.find((s) => s.id === id) : undefined;
  // With no day given, default to today when the trip is under way, otherwise to its first day.
  const today = nowLocal().date;
  const defaultDate = date ?? (today >= trip.startDate && (!trip.endDate || today <= trip.endDate) ? today : trip.startDate);
  const [draft, setDraft] = useState<Draft>(() => blank(defaultDate));
  const [altWith, setAltWith] = useState('');
  const [newTask, setNewTask] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** For a new plan only: keep it to yourself. Decided once, when it is created. */
  const [personal, setPersonal] = useState(false);
  const [newLink, setNewLink] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  /** A new entry starts with the few fields that matter; the rest are one tap away. */
  const [more, setMore] = useState(false);
  const [pasteHint, setPasteHint] = useState('');
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));

  useEffect(() => {
    if (!open) return;
    setConfirmDelete(false);
    setPersonal(false);
    setAltWith('');
    setNewTask('');
    setDraft(
      existing
        ? { ...existing, ele: existing.ele !== undefined ? String(existing.ele) : '' }
        : { ...blank(defaultDate), zone: zoneAround(itinerary.all, date ?? defaultDate), ...(prefill ? { to: prefill.to ?? '', title: prefill.title ?? '', ele: prefill.ele !== undefined ? String(Math.round(prefill.ele)) : '', kind: (prefill.stopKind as Draft['kind']) ?? 'other' } : {}), ...(note ? { kind: 'note' as const, title: note.title, notes: note.text } : {}) },
    );
    setNewLink('');
    setProblem('');
    setBusy('');
    setPasteHint('');
    // Editing shows everything, since what is being looked for may be anywhere. Adding starts short.
    setMore(!!existing);
    // Links in what was copied or shared: read each page's title (when there is a connection) and keep them with the note.
    if (!existing && note?.urls.length) {
      setBusy('links');
      void Promise.all(note.urls.slice(0, MAX_STOP_LINKS).map((url) => describeLink(tripId, url))).then((links) => (setDraft((d) => ({ ...d, links })), setBusy('')));
    }
    // Only reset when a different stop is opened, not on every live update from another phone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, id, date]);

  const isRoute = draft.kind === 'trek' || draft.kind === 'transport';
  const isNote = draft.kind === 'note';
  const dayStops = itinerary.byDate.get(draft.date) ?? [];
  const siblings = (itinerary.all.filter((s) => s.date === draft.date && s.id !== id));
  const tasks = id ? (itinerary.tasksByStop.get(id) ?? []) : [];
  const canSave = !busy && (isRoute ? !!draft.to.trim() : isNote ? !!(draft.title.trim() || draft.notes.trim() || draft.photos.length || draft.links.length) : !!(draft.title.trim() || draft.to.trim()));

  /**
   * Put copied text into this note: its first line becomes the title (if there is none yet), web
   * addresses in it are kept as links, and the rest goes into the notes.
   */
  function takePasted(text: string) {
    if (!text.trim()) return setPasteHint('Nothing has been copied on this phone yet. Type the note below instead.');
    setPasteHint('');
    const found = noteFrom({ text });
    setDraft((d) => {
      const hasTitle = !!d.title.trim();
      const body = hasTitle ? [found.title, found.text].filter(Boolean).join('\n') : found.text;
      return { ...d, title: hasTitle ? d.title : found.title, notes: [d.notes.trim(), body].filter(Boolean).join('\n') };
    });
    const fresh = found.urls.filter((url) => !draft.links.some((l) => l.url === url));
    if (fresh.length === 0) return;
    setBusy('links');
    void Promise.all(fresh.map((url) => describeLink(tripId, url))).then((links) => (setDraft((d) => ({ ...d, links: [...d.links, ...links].slice(0, MAX_STOP_LINKS) })), setBusy('')));
  }
  async function pasteCopied() {
    try {
      takePasted(await navigator.clipboard.readText());
    } catch {
      // The phone would not hand it over (some ask first, some never do): the ordinary way still works.
      setPasteHint('Press and hold in the Notes box below, then choose Paste.');
    }
  }

  async function addLink() {
    const url = findUrls(newLink.trim().startsWith('http') ? newLink : `https://${newLink.trim()}`)[0];
    if (!url) return setProblem('That does not look like a web address.');
    if (draft.links.some((l) => l.url === url)) return setNewLink('');
    setProblem('');
    setBusy('links');
    const link = await describeLink(tripId, url);
    setDraft((d) => ({ ...d, links: [...d.links, link].slice(0, MAX_STOP_LINKS) }));
    setNewLink('');
    setBusy('');
  }
  async function addPhoto(file: File | undefined) {
    if (!file) return;
    setProblem('');
    setBusy('photo');
    try {
      const hash = await putFile(tripId, await shrinkPhoto(file));
      setDraft((d) => (d.photos.includes(hash) ? d : { ...d, photos: [...d.photos, hash].slice(0, MAX_STOP_PHOTOS) }));
    } catch {
      setProblem('That picture could not be used. Try another one.');
    }
    setBusy('');
  }

  async function onSave() {
    const eid = id ?? newEntityId();
    const ele = draft.ele.trim() === '' ? null : Number(draft.ele);
    const fields: Record<string, Json> = {
      kind: draft.kind, title: draft.title.trim(), from: draft.from.trim(), to: draft.to.trim(), date: draft.date, start: draft.start, end: draft.end, zone: draft.zone,
      status: draft.status, mode: draft.mode, notes: draft.notes.trim(), overnight: draft.overnight, booking: draft.booking.trim(), contact: draft.contact.trim(), decision: draft.decision.trim(),
      ele: ele !== null && Number.isFinite(ele) ? ele : null,
      photos: draft.photos,
      links: draft.links.map((l) => ({ url: l.url, title: l.title, site: l.site })),
    };
    // A note is something to remember, not somewhere to be: a title is found for it if none was typed.
    if (isNote && !fields.title) fields.title = draft.notes.trim().split('\n')[0]?.slice(0, 60) || (draft.links[0]?.title ?? '') || 'Note';
    if (!existing && personal && me) fields.owner = me.id;
    // Typed names that match a known place bring its position and altitude with them, so the map pin,
    // the highlighted walk and the altitude warnings all follow whatever the plan says.
    const toPlace = findPlace(draft.to);
    const fromPlace = isRoute ? findPlace(draft.from) : undefined;
    fields.toPlace = toPlace?.id ?? '';
    fields.fromPlace = fromPlace?.id ?? '';
    if (toPlace) {
      fields.lat = toPlace.lat;
      fields.lon = toPlace.lon;
      if (ele === null || (existing && existing.toPlace !== toPlace.id)) fields.ele = toPlace.ele;
    } else if (!existing && prefill) {
      fields.lat = prefill.lat;
      fields.lon = prefill.lon;
    } else if (existing?.toPlace) {
      // The destination was changed to somewhere the map does not know: drop the old position.
      fields.lat = null;
      fields.lon = null;
    }
    // A new stop, or one moved to another day, goes to the end of that day.
    if (!existing || existing.date !== draft.date) {
      const last = (itinerary.all.filter((s) => s.date === draft.date && s.id !== eid).map((s) => s.order).sort().at(-1)) ?? null;
      fields.order = orderBetween(last, null);
    }
    // Only send what actually changed, so two people editing different fields never overwrite each other.
    const changed = existing ? Object.fromEntries(Object.entries(fields).filter(([k, v]) => JSON.stringify((existing as unknown as Record<string, unknown>)[k]) !== JSON.stringify(v) && !(v === null && (existing as unknown as Record<string, unknown>)[k] === undefined))) : fields;
    const changes: Change[] = [];
    if (altWith) {
      const other = itinerary.all.find((s) => s.id === altWith);
      if (other) {
        const group = other.altGroup || newEntityId();
        const used = new Set(itinerary.groups.get(group)?.options.keys() ?? ['A']);
        const label = ['A', 'B', 'C', 'D'].find((l) => !used.has(l)) ?? 'B';
        if (!other.altGroup) changes.push({ type: TYPES.stop, eid: other.id, fields: { altGroup: group, altLabel: 'A' } });
        Object.assign(changed, { altGroup: group, altLabel: label });
      }
    }
    if (Object.keys(changed).length > 0) changes.push({ type: TYPES.stop, eid, fields: changed });
    if (newTask.trim()) changes.push(taskChange(eid, newTask));
    if (changes.length > 0) await save(changes);
    toast(existing ? 'Plan updated' : 'Added to the plan');
    closeEditor();
  }

  const taskChange = (stopId: string, title: string): Change => ({
    type: TYPES.task, eid: newEntityId(),
    fields: { title: title.trim(), list: 'todo', stopId, done: false, order: orderBetween(itinerary.tasks.at(-1)?.order ?? null, null) },
  });

  async function addTask() {
    if (!id || !newTask.trim()) return;
    await save(taskChange(id, newTask));
    setNewTask('');
  }

  async function move(direction: -1 | 1) {
    if (!existing) return;
    const index = dayStops.findIndex((s) => s.id === existing.id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= dayStops.length) return;
    const before = direction === -1 ? (dayStops[target - 1]?.order ?? null) : dayStops[target]!.order;
    const after = direction === -1 ? dayStops[target]!.order : (dayStops[target + 1]?.order ?? null);
    await save({ type: TYPES.stop, eid: existing.id, fields: { order: orderBetween(before, after) } });
  }

  async function onDelete() {
    if (!existing) return;
    if (!confirmDelete) return setConfirmDelete(true);
    await save({ type: TYPES.stop, eid: existing.id, fields: { deleted: true } });
    closeEditor();
  }

  const index = existing ? dayStops.findIndex((s) => s.id === existing.id) : -1;
  const dates = [...new Set([...itinerary.dates, addDays(itinerary.dates.at(-1) ?? draft.date, 1), draft.date])].sort();

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && closeEditor()}
      title={existing ? (isNote ? 'Edit note' : 'Edit stop') : 'Add to the plan'}
      footer={
        <Button variant="primary" size="lg" block disabled={!canSave} onClick={() => void onSave()}>
          {existing ? 'Save changes' : 'Add to plan'}
        </Button>
      }
    >
      <div className="flex flex-col gap-5">
        {!existing && prefill && <Notice tone="info">This will be pinned at the spot you chose on the map.</Notice>}
        {existing?.owner && (
          <p className="flex items-center gap-2 rounded-md bg-wash px-3 py-2 text-sm font-semibold">
            <Lock className="size-4 shrink-0" aria-hidden /> Personal plan. Only you can see it.
          </p>
        )}
        {isRoute && draft.to.trim() && draft.from.trim() && (findPlace(draft.to) && findPlace(draft.from) ? null : <p className="-mb-2 text-sm text-ink-soft">Pick names from the suggestions and the map will draw this walk along the trail.</p>)}
        <Segmented label="Kind of stop" wrap value={draft.kind} onChange={(v) => set('kind', v)} options={STOP_KINDS.map((k) => ({ value: k, label: KIND_LABEL[k] }))} />

        {draft.kind === 'transport' && (
          <Segmented label="How" wrap value={draft.mode} onChange={(v) => set('mode', v)} options={TRANSPORT_MODES.filter((m) => m !== 'other').map((m) => ({ value: m, label: MODE_LABEL[m] }))} />
        )}

        {isRoute ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="From">{(fid) => <SuggestInput id={fid} label="Places" suggestions={PLACE_SUGGESTIONS} value={draft.from} onChange={(v) => set('from', v)} placeholder="Chhomrong" />}</Field>
            <Field label="To">{(fid) => <SuggestInput id={fid} label="Places" suggestions={PLACE_SUGGESTIONS} value={draft.to} onChange={(v) => set('to', v)} placeholder="Bamboo" />}</Field>
          </div>
        ) : (
          <>
            <Field label={isNote ? 'Title' : 'What'}>{(fid) => <TextInput id={fid} value={draft.title} onChange={(e) => set('title', e.target.value)} placeholder={isNote ? 'Jeep driver, Pokhara' : draft.kind === 'stay' ? 'Night in Pokhara' : 'Paragliding'} />}</Field>
            {!isNote && <Field label="Where">{(fid) => <SuggestInput id={fid} label="Places" suggestions={PLACE_SUGGESTIONS} value={draft.to} onChange={(v) => set('to', v)} placeholder="Search places, or type your own" />}</Field>}
          </>
        )}

        <Field label="Day">
          {(fid) =>
            itinerary.hidden.earlier || itinerary.hidden.later ? (
              <TextInput id={fid} type="date" value={draft.date} min={trip.startDate || undefined} max={trip.endDate || undefined} onChange={(e) => e.target.value && set('date', e.target.value)} />
            ) : (
            <Picker
              id={fid}
              label="Days"
              value={draft.date}
              onChange={(v) => set('date', v)}
              options={dates.map((d) => {
                const { weekday, day, month } = describeDate(d);
                return { value: d, label: `${weekday} ${day} ${month}`, detail: d === today ? 'Today' : undefined };
              })}
            />
            )
          }
        </Field>

        {/* For a new note: one button for what was copied in another app. */}
        {isNote && !existing && (
          <div className="rounded-md bg-wash p-3">
            <p className="text-sm">Copied a message, an address or a link in another app? Put it straight into this note.</p>
            <Button className="mt-2" onClick={() => void pasteCopied()} icon={<ClipboardPaste className="size-5" aria-hidden />}>
              Paste what I copied
            </Button>
            {pasteHint && <p className="mt-2 text-sm font-semibold">{pasteHint}</p>}
          </div>
        )}

        {/* Notes come before the details: most additions need a name, a day and perhaps a line of text. */}
        <Field label="Notes" hint="Phone numbers and web addresses typed here can be tapped from the plan.">
          {(fid) => (
            <TextArea
              id={fid}
              value={draft.notes}
              onChange={(e) => set('notes', e.target.value)}
              placeholder="Anything worth remembering"
              onPaste={(e) => {
                // Pasting into an empty new note sorts what was pasted into title, notes and links.
                if (!isNote || existing || draft.title.trim() || draft.notes.trim()) return;
                const text = e.clipboardData.getData('text');
                if (!text.trim()) return;
                e.preventDefault();
                takePasted(text);
              }}
            />
          )}
        </Field>

        {/* Decided once, here. A plan cannot be moved between "the group" and "only me" afterwards. */}
        {!existing && (
          <div>
            <Segmented<'group' | 'me'>
              label="Who sees this"
              value={personal ? 'me' : 'group'}
              onChange={(v) => setPersonal(v === 'me')}
              options={[
                { value: 'group', label: 'The group' },
                { value: 'me', label: 'Only me' },
              ]}
            />
            <p className="mt-1.5 text-sm text-ink-soft">{personal ? 'Only you will see this plan. You cannot change this choice after adding it.' : 'Everyone in the group can see and change this plan.'}</p>
            {personal && me && !me.pinHash && (
              <div className="mt-2">
                <Notice tone="info" action={<Button onClick={() => pinSheet.set('mine')}>Lock my account</Button>}>
                  Want to protect your account? Lock it with a 4-digit code.
                </Notice>
              </div>
            )}
          </div>
        )}
        {!more && !isNote && (
          <button type="button" onClick={() => setMore(true)} className="flex min-h-12 items-center justify-between gap-3 rounded-md border-2 border-line px-3 text-left font-semibold active:bg-wash">
            <span>
              More details
              <span className="block text-sm font-normal text-ink-soft">Times, booking, phone number, photos, links, to-dos</span>
            </span>
            <ChevronDown className="size-5 shrink-0" aria-hidden />
          </button>
        )}

        {more && !isNote && (
          <>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Starts">{(fid) => <TextInput id={fid} type="time" value={draft.start} onChange={(e) => set('start', e.target.value)} />}</Field>
          <Field label="Ends">{(fid) => <TextInput id={fid} type="time" value={draft.end} onChange={(e) => set('end', e.target.value)} />}</Field>
        </div>
        <Field
          label="Times are in"
          hint={
            zoneDifference(draft.zone, deviceZone())
              ? `${zoneName(draft.zone)} is ${zoneDifference(draft.zone, deviceZone())}${zoneDifference(draft.zone, deviceZone()).endsWith('ahead') ? ' of' : ''} this ${DEVICE}'s clock. Type the times as they are there.`
              : `The same as this ${DEVICE}'s clock.`
          }
        >
          {(fid) => <Picker id={fid} label="Time zones" value={draft.zone} onChange={(v) => set('zone', v)} options={zoneOptions(draft.zone)} />}
        </Field>

        <Field label="How sure is it">
          {() => <Segmented label="Status" value={draft.status} onChange={(v) => set('status', v)} options={STOP_STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />}
        </Field>

        <label className="flex min-h-12 items-center justify-between gap-4">
          <span>
            <span className="block font-semibold">We sleep here</span>
            <span className="block text-sm text-ink-soft">Used to track how fast the sleeping altitude rises.</span>
          </span>
          <input type="checkbox" className="size-6 accent-[var(--ink)]" checked={draft.overnight} onChange={(e) => set('overnight', e.target.checked)} />
        </label>
        <Field label="Altitude there, in metres" hint="Leave empty if you do not know it.">
          {(fid) => <TextInput id={fid} inputMode="numeric" value={draft.ele} onChange={(e) => set('ele', e.target.value.replace(/[^\d]/g, ''))} placeholder="2310" />}
        </Field>

          </>
        )}

        {(more || isNote) && (
          <>
        <div className="grid grid-cols-2 gap-3">
          {!isNote && <Field label="Booking reference">{(fid) => <TextInput id={fid} value={draft.booking} onChange={(e) => set('booking', e.target.value)} />}</Field>}
          <Field label="Phone number">{(fid) => <TextInput id={fid} type="tel" value={draft.contact} onChange={(e) => set('contact', e.target.value)} />}</Field>
        </div>

        <div>
          <p className="text-sm font-semibold">Photos</p>
          <p className="text-sm text-ink-soft">A signboard, a ticket, a number on a wall. Everyone who can see this plan sees them.</p>
          {draft.photos.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-3">
              {draft.photos.map((hash) => (
                <Photo key={hash} hash={hash} onRemove={() => setDraft((d) => ({ ...d, photos: d.photos.filter((h) => h !== hash) }))} />
              ))}
            </div>
          )}
          {draft.photos.length < MAX_STOP_PHOTOS && (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button onClick={() => camera.current?.click()} disabled={busy === 'photo'} icon={<Camera className="size-5" aria-hidden />}>
                Take a photo
              </Button>
              <Button onClick={() => gallery.current?.click()} disabled={busy === 'photo'} icon={<ImagePlus className="size-5" aria-hidden />}>
                Choose one
              </Button>
            </div>
          )}
          {busy === 'photo' && <p className="mt-1 text-sm text-ink-soft" role="status">Saving the photo…</p>}
          <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" aria-label="Take a photo for this plan" onChange={(e) => (void addPhoto(e.target.files?.[0]), (e.target.value = ''))} />
          <input ref={gallery} type="file" accept="image/*" className="hidden" aria-label="Choose a photo for this plan" onChange={(e) => (void addPhoto(e.target.files?.[0]), (e.target.value = ''))} />
        </div>

        <div>
          <p className="text-sm font-semibold">Links</p>
          {draft.links.length > 0 && (
            <div className="mt-2 flex flex-col gap-2">
              {draft.links.map((link) => (
                <LinkCard key={link.url} link={link} onRemove={() => setDraft((d) => ({ ...d, links: d.links.filter((l) => l.url !== link.url) }))} />
              ))}
            </div>
          )}
          {draft.links.length < MAX_STOP_LINKS && (
            <div className="mt-2 flex gap-2">
              <TextInput value={newLink} onChange={(e) => setNewLink(e.target.value)} placeholder="Paste a web address" aria-label="Web address to add" inputMode="url" autoCapitalize="none" autoCorrect="off" onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void addLink())} />
              <Button onClick={() => void addLink()} disabled={!newLink.trim() || busy === 'links'}>
                Add
              </Button>
            </div>
          )}
          {busy === 'links' && <p className="mt-1 text-sm text-ink-soft" role="status">Reading the page’s title…</p>}
          {problem && <p className="mt-1 text-sm font-semibold text-danger">{problem}</p>}
        </div>
          </>
        )}

        {more && !isNote && siblings.length > 0 && !existing?.altGroup && (
          <Field label="An alternative to" hint="Pick another stop on this day to make them Plan A and Plan B. Only the chosen one counts.">
            {(fid) => (
              <Picker id={fid} label="Stops on this day" value={altWith} onChange={setAltWith} options={[{ value: '', label: 'Nothing, this stands by itself' }, ...siblings.map((x) => ({ value: x.id, label: stopTitle(x) }))]} />
            )}
          </Field>
        )}

        {more && !isNote && (
        <div>
          <p className="text-sm font-semibold">To-dos for this stop</p>
          {tasks.map((t) => (
            <TaskCheck key={t.id} task={t} />
          ))}
          <div className="mt-1.5 flex gap-2">
            <TextInput value={newTask} onChange={(e) => setNewTask(e.target.value)} placeholder="Book the room" aria-label="New to-do" onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), void addTask())} />
            {existing && (
              <Button onClick={() => void addTask()} disabled={!newTask.trim()} aria-label="Add to-do" icon={<Plus className="size-5" aria-hidden />} />
            )}
          </div>
        </div>
        )}

        {existing && (
          <div className="border-t border-line pt-4">
            {dayStops.length > 1 && index >= 0 && (
              <div className="mb-3 grid grid-cols-2 gap-2">
                <Button onClick={() => void move(-1)} disabled={index === 0} icon={<ArrowUp className="size-5" aria-hidden />}>
                  Move earlier
                </Button>
                <Button onClick={() => void move(1)} disabled={index === dayStops.length - 1} icon={<ArrowDown className="size-5" aria-hidden />}>
                  Move later
                </Button>
              </div>
            )}
            {confirmDelete && <Notice tone="danger">{existing?.owner ? 'This removes your personal plan. Tap again to confirm.' : 'This removes the stop for everyone. Tap again to confirm.'}</Notice>}
            <Button variant={confirmDelete ? 'danger' : 'ghost'} className="mt-2" onClick={() => void onDelete()} icon={<Trash2 className="size-5" aria-hidden />}>
              {confirmDelete ? 'Yes, remove this stop' : 'Remove this stop'}
            </Button>
          </div>
        )}
      </div>
    </Sheet>
  );
}
