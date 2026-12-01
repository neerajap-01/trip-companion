import { newEntityId, orderBetween, TYPES, type Task, type TaskList } from '@trek/core';
import { Plus } from 'lucide-react';
import { useRef, useState, type ClipboardEvent, type FormEvent, type ReactNode } from 'react';
import { ItemFiles } from '@/features/docs/ItemFiles.tsx';
import { stopTitle, useItinerary } from '@/features/itinerary/data.ts';
import { getPref, setPref } from '@/lib/prefs.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Empty } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { TextInput } from '@/ui/fields.tsx';
import { toast } from '@/ui/Toast.tsx';
import { ListRow } from './ListRow.tsx';
import { CATEGORY_ICON, PACKING_CATEGORIES, PACKING_IDEAS, packingKind, splitItems, type PackingCategory } from './packing.ts';
import { WhoseRow } from './WhoseRow.tsx';

export const LISTS: { value: TaskList; label: string; placeholder: string; empty: string }[] = [
  { value: 'todo', label: 'To-dos', placeholder: 'Book the jeep', empty: 'Things to arrange before or during the trip.' },
  { value: 'packing', label: 'Packing', placeholder: 'Down jacket', empty: 'What to carry. Tick things off as they go in the bag.' },
  { value: 'documents', label: 'Documents', placeholder: 'Permit photocopies', empty: 'Papers, permits and money to sort out.' },
];

type ListMeta = (typeof LISTS)[number];

/** What an empty list of my own says. */
const MINE_EMPTY: Record<TaskList, string> = {
  todo: 'Things only you need to do. Only you can see them.',
  packing: 'What you carry yourself. Only you can see it.',
  documents: 'Your own papers to sort out. Only you can see them.',
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * One checklist: whose list it is, a field to add to it, what is still open, then what is done.
 * Each list has a shared group part and a part of my own (a task's `assignee` says whose; '' is the
 * group). My own items are kept on the server, so they come back on a new phone, but nobody else
 * ever sees them: the plan data leaves other people's items out before anything is shown.
 */
export function ListBlock({ meta, heading }: { meta: ListMeta; heading?: boolean }) {
  const { save, me, readOnly } = useTrip();
  const itinerary = useItinerary();
  const list = meta.value;
  // Only Group or Mine. An older saved choice (another person's list, which is no longer shown) means the group.
  const [whose, setWhoseState] = useState<'group' | 'mine'>(() => (getPref(`whose-${list}`) === 'mine' ? 'mine' : 'group'));
  const [title, setTitle] = useState('');
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);

  // Whose list a task is on: my id or '' for the group. Stop to-dos are always the group's.
  const ownerOf = (t: Task) => (t.stopId ? '' : t.assignee);
  // The list on screen, as the owner's id ('' = the group). Without a name chosen there is only the group.
  const view = whose === 'mine' && me ? 'mine' : 'group';
  const viewId = view === 'mine' ? (me?.id ?? '') : '';
  const editable = !readOnly;

  const all = itinerary?.tasks.filter((t) => t.list === list) ?? [];
  const tasks = all.filter((t) => ownerOf(t) === viewId);
  const open = tasks.filter((t) => !t.done);
  const done = tasks.filter((t) => t.done);
  const have = new Set(tasks.map((t) => t.title.toLowerCase()));
  const stopNames = new Map(itinerary?.all.map((s) => [s.id, stopTitle(s)]));
  const openOn = (id: string) => all.filter((t) => !t.done && ownerOf(t) === id).length;

  const ideas = list === 'packing' && editable ? PACKING_IDEAS.filter((idea) => !have.has(idea.toLowerCase())) : [];
  // On my own packing list: what the group has that I do not, in the group's order, each title once.
  const toCopy: string[] = [];
  if (list === 'packing' && view === 'mine' && editable) {
    const seen = new Set(have);
    for (const t of all) {
      if (ownerOf(t) !== '' || seen.has(t.title.toLowerCase())) continue;
      seen.add(t.title.toLowerCase());
      toCopy.push(t.title);
    }
  }

  function setWhose(next: 'group' | 'mine') {
    setPref(`whose-${list}`, next);
    setWhoseState(next);
    setMenuFor(null);
    setRenaming(null);
  }

  /**
   * Adds each title not already on this list, at the end, in one go, and says how many were already there.
   * A packed thing counts as there; a finished to-do does not, since the same job can come round again.
   */
  async function add(titles: string[]): Promise<{ added: number; skipped: number }> {
    const seen = new Set(list === 'packing' ? have : open.map((t) => t.title.toLowerCase()));
    const fresh: string[] = [];
    for (const t of titles) {
      if (seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      fresh.push(t);
    }
    let after = itinerary?.tasks.at(-1)?.order ?? null;
    const changes = fresh.map((t) => {
      const order = orderBetween(after, null);
      after = order;
      return { type: TYPES.task, eid: newEntityId(), fields: { title: t, list, done: false, stopId: '', assignee: viewId, order } };
    });
    if (changes.length) await save(changes);
    return { added: fresh.length, skipped: titles.length - fresh.length };
  }

  function report({ added, skipped }: { added: number; skipped: number }, many: boolean) {
    const already = skipped === 0 ? '' : skipped === 1 ? ' 1 was already on the list.' : ` ${skipped} were already on the list.`;
    if (!added) toast(skipped > 1 ? `All ${skipped} were already on the list.` : 'That is already on the list.');
    // One typed item needs no message: it is right there on the list.
    else if (many || skipped) toast(`Added ${plural(added, 'item', 'items')}.${already}`);
  }

  async function onAdd(event: FormEvent) {
    event.preventDefault();
    // Packing things are short nouns, so "socks, gloves, hat" is three things. A to-do keeps its commas.
    const titles = list === 'packing' ? splitItems(title, true) : [title.trim()].filter(Boolean);
    if (!titles.length) return;
    setTitle('');
    // The box stays ready for the next one, so several can be typed one after another.
    form.current?.querySelector('input')?.focus();
    report(await add(titles), titles.length > 1);
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const titles = splitItems(event.clipboardData.getData('text'), list === 'packing');
    // A single thing is an ordinary paste into the box, to look at before adding.
    if (titles.length < 2) return;
    event.preventDefault();
    void add(titles).then((result) => report(result, true));
  }

  function remove(t: Task) {
    void save({ type: TYPES.task, eid: t.id, fields: { deleted: true } });
    toast(`Deleted ${t.title}`, { label: 'Undo', run: () => void save({ type: TYPES.task, eid: t.id, fields: { deleted: false } }) });
  }

  function moveOf(t: Task) {
    if (t.stopId || !me) return undefined;
    if (view === 'group')
      return { label: 'Move to my list', run: () => (void save({ type: TYPES.task, eid: t.id, fields: { assignee: me.id } }), toast(`Moved ${t.title} to your list`)) };
    return { label: 'Move to the group', run: () => (void save({ type: TYPES.task, eid: t.id, fields: { assignee: '' } }), toast(`Moved ${t.title} to the group`)) };
  }

  const row = (t: Task, withIcon: boolean) => {
    const Icon = withIcon ? packingKind(t.title).icon : null;
    // Papers can have files attached (a scan of the passport): a paperclip in the row, the files under the name.
    if (list === 'documents') return <ItemFiles key={t.id} task={t}>{(files) => rowOf(t, Icon, files)}</ItemFiles>;
    return rowOf(t, Icon);
  };

  const rowOf = (t: Task, Icon: ReturnType<typeof packingKind>['icon'] | null, files?: { action: ReactNode; below: ReactNode }) => {
    return (
      <ListRow
        key={t.id}
        task={t}
        icon={Icon && <Icon className="size-5 shrink-0 text-ink-soft" aria-hidden />}
        stopName={t.stopId ? stopNames.get(t.stopId) : undefined}
        editable={editable}
        move={moveOf(t)}
        menuOpen={menuFor === t.id}
        onMenu={(on) => setMenuFor(on ? t.id : null)}
        renaming={renaming === t.id}
        onRename={(on) => setRenaming(on ? t.id : null)}
        onDelete={() => remove(t)}
        action={files?.action}
        below={files?.below}
      />
    );
  };

  // Packing is easier to check by kind (all the clothes together), in a fixed order; to-dos read as one list.
  const groups: { category: PackingCategory; items: Task[] }[] = [];
  if (list === 'packing') {
    for (const category of PACKING_CATEGORIES) {
      const items = open.filter((t) => packingKind(t.title).category === category);
      if (items.length) groups.push({ category, items });
    }
  }

  const empty = view === 'mine' ? { title: 'Your own list is empty', body: MINE_EMPTY[list] } : { title: 'Nothing on this list yet', body: meta.empty };

  return (
    <section aria-label={meta.label}>
      {heading && (
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 className="display text-lg">{meta.label}</h2>
          {tasks.length > 0 && <p className="tnum text-sm text-ink-soft">{open.length} to do</p>}
        </div>
      )}
      <div className={heading ? 'mb-3' : 'mt-3'}>
        <WhoseRow
          value={view}
          onChange={setWhose}
          options={[{ value: 'group', label: 'Group', open: openOn('') }, ...(me ? [{ value: 'mine' as const, label: 'Mine', open: openOn(me.id) }] : [])]}
        />
      </div>

      {editable && (
        <form ref={form} onSubmit={onAdd} className={heading ? 'flex gap-2' : 'mt-3 flex gap-2'}>
          <TextInput
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onPaste={onPaste}
            placeholder={meta.placeholder}
            aria-label={`Add to ${meta.label}`}
            enterKeyHint="done"
          />
          <Button type="submit" variant="primary" disabled={!title.trim()} aria-label="Add" icon={<Plus className="size-5" aria-hidden />} />
        </form>
      )}

      {ideas.length > 0 && (
        // One calm strip that scrolls sideways, so the list itself stays near the top. The right edge fades
        // out to show there is more; the padding at the end lets the last idea scroll clear of the fade.
        <div
          role="group"
          aria-label="Ideas"
          className="mt-3 flex items-center gap-1.5 overflow-x-auto pr-10 [mask-image:linear-gradient(to_right,black_85%,transparent)] [scrollbar-width:none]"
        >
          <span aria-hidden className="shrink-0 pr-1 text-xs font-semibold text-ink-soft">
            Ideas
          </span>
          {ideas.map((idea) => (
            <button
              key={idea}
              type="button"
              onClick={() => void add([idea])}
              className="inline-flex min-h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-wash pl-2.5 pr-3.5 text-sm font-semibold active:bg-line"
            >
              <Plus className="size-4 text-ink-soft" aria-hidden />
              {idea}
            </button>
          ))}
        </div>
      )}

      {toCopy.length > 0 && (
        <div className="mt-3">
          <Button
            variant="ghost"
            className="px-0"
            onClick={() => void add(toCopy).then(({ added }) => toast(`Copied ${plural(added, 'item', 'items')} to your list.`))}
          >
            Copy the group's packing list to mine
          </Button>
        </div>
      )}

      {itinerary && tasks.length === 0 && (
        <div className="mt-5">
          <Empty title={empty.title}>{empty.body}</Empty>
        </div>
      )}
      {list === 'packing'
        ? groups.map(({ category, items }) => {
            const Icon = CATEGORY_ICON[category];
            return (
              <section key={category} aria-label={category} className="mt-5">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-ink-soft">
                  <Icon className="size-4" aria-hidden />
                  {category}
                </h3>
                <ul className="mt-1 long-list divide-y divide-line border-y border-line">{items.map((t) => row(t, true))}</ul>
              </section>
            );
          })
        : open.length > 0 && <ul className="mt-4 long-list divide-y divide-line border-y border-line">{open.map((t) => row(t, false))}</ul>}
      {done.length > 0 && (
        <>
          <h3 className="mt-6 text-sm font-semibold text-ink-soft">
            {list === 'packing' ? 'Packed' : 'Done'}, {done.length}
          </h3>
          <ul className="mt-1 long-list divide-y divide-line border-y border-line">{done.map((t) => row(t, list === 'packing'))}</ul>
        </>
      )}
    </section>
  );
}
