import { MAX_DOC_FILES, type Task } from '@trek/core';
import { Lock, Plus, Users } from 'lucide-react';
import { useId, useRef, useState, type ReactNode } from 'react';
import { DEVICE } from '@/lib/device.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { Field, TextInput } from '@/ui/fields.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';
import { addDoc, changeDoc, pagesOf, preparePage, type DocItem, type Page } from './data.ts';
import { guessKind } from './kinds.ts';
import { PageThumb } from './pages.tsx';

export const ACCEPT = 'image/*,application/pdf,.pdf';

export const ONLY_ME_TEXT = 'Stays on this phone. It is never sent to the server, so nobody else can open it. It is gone if you leave the trip or lose this phone.';
export const GROUP_TEXT = 'Uploaded so everyone in the trip sees it on this item and can open it, also with no signal once their phone has it. It is kept in the saved copy of the trip.';

/**
 * Get chosen files ready, up to the room left. Files that cannot be used are said in plain words and
 * left out; the rest go ahead.
 */
export async function preparePages(files: FileList | File[] | null, room: number): Promise<Page[]> {
  const list = [...(files ?? [])];
  if (list.length > room) toast(room === MAX_DOC_FILES ? `Only the first ${room} were kept. A file can have up to ${MAX_DOC_FILES} pages.` : `Only ${room} more ${room === 1 ? 'page fits' : 'pages fit'}. A file can have up to ${MAX_DOC_FILES} pages.`);
  const out: Page[] = [];
  for (const file of list.slice(0, Math.max(0, room))) {
    try {
      out.push(await preparePage(file));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'That file could not be read.');
    }
  }
  return out;
}

/**
 * Attaching a file to an item, or changing one already attached. A new one opens with the pages already
 * chosen, a name filled in and "Only me" chosen, so a private file is three taps: Attach, pick, Save.
 * Nothing is uploaded unless the person picks "The group" here themselves.
 */
export function DocForm({ open, onClose, doc, task, initialPages, personal }: { open: boolean; onClose: () => void; doc?: DocItem; task?: Task; initialPages?: Page[]; personal: boolean }) {
  const { tripId, me, save } = useTrip();
  const person = me?.name ?? '';
  const [pages, setPages] = useState<Page[]>(() => (doc ? pagesOf(doc.files) : (initialPages ?? [])));
  const [title, setTitle] = useState(() => (doc ? doc.title : [task?.title ?? '', person].filter(Boolean).join(', ').slice(0, 120)));
  const [isPrivate, setPrivate] = useState(doc ? doc.isPrivate : true);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  // "Make it private?" is on screen, waiting for an answer before saving.
  const [askingPrivate, setAskingPrivate] = useState(false);
  // The saved page whose removal is waiting for "Remove", if any.
  const [removing, setRemoving] = useState<string | null>(null);
  const more = useRef<HTMLInputElement>(null);
  const ids = useId();

  // Files on my own items are only mine. A file shared before its item moved to my list can still be made private.
  const canShare = !personal || (!!doc && !doc.isPrivate);

  async function addPages(files: FileList | null) {
    setAdding(true);
    const ready = await preparePages(files, MAX_DOC_FILES - pages.length);
    setPages((now) => [...now, ...ready].slice(0, MAX_DOC_FILES));
    setAdding(false);
  }

  const unsharing = !!doc && !doc.isPrivate && isPrivate;

  async function submit(confirmed = false) {
    if (!me || pages.length === 0) return;
    // Making a shared file private deletes it from the server and the others' phones, so it is asked first.
    if (unsharing && !confirmed) {
      setAskingPrivate(true);
      return;
    }
    setAskingPrivate(false);
    setBusy(true);
    try {
      const keepPrivate = isPrivate || !canShare;
      // No kind to pick any more: the item says what it is. It is still kept, for the icon.
      const kind = doc?.kind ?? guessKind(task?.title ?? '') ?? guessKind(pages[0]?.name ?? '') ?? 'other';
      const draft = { taskId: doc?.taskId ?? task?.id ?? '', title, kind, pages, isPrivate: keepPrivate, note: doc?.note ?? '' };
      if (doc) await changeDoc(tripId, save, doc, draft);
      else await addDoc(tripId, me.id, save, draft);
      toast(keepPrivate ? `Saved on this ${DEVICE} only` : 'Shared with the group');
      onClose();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'It could not be saved. Try again.');
    } finally {
      setBusy(false);
    }
  }

  /**
   * Taking a page off. A page already saved is asked about first: once saved without it, a shared page is
   * deleted from the server and the others' phones, and a private one from this phone. A page just picked
   * here and not saved yet goes at once, as nothing is lost.
   */
  function removePage(page: Page) {
    if (page.hash && !page.blob) setRemoving(page.key);
    else setPages((now) => now.filter((p) => p.key !== page.key));
  }
  const pendingRemoval = pages.find((p) => p.key === removing) ?? null;

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={doc ? 'Edit file' : 'Attach a file'}
      description={task ? `On ${task.title}` : undefined}
      footer={
        askingPrivate && unsharing ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm font-semibold">Make it private? It will be removed from the server and from the others' phones when they next connect.</p>
            <div className="grid grid-cols-2 gap-2">
              <Button onClick={() => (setPrivate(false), setAskingPrivate(false))}>Keep sharing</Button>
              <Button variant="ink" disabled={busy} onClick={() => void submit(true)}>
                Make it private
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="primary" size="lg" block disabled={busy || adding || pages.length === 0} onClick={() => void submit()}>
            {busy ? 'Saving…' : 'Save'}
          </Button>
        )
      }
    >
      <div className="flex flex-col gap-6">
        <div>
          <p className="mb-2 text-sm font-semibold">Pages</p>
          <ul className="flex flex-wrap gap-3 pt-1" aria-label="Pages">
            {pages.map((page, i) => (
              <PageThumb key={page.key} tripId={tripId} page={page} isPrivate={doc?.isPrivate ?? true} index={i} marked={page.key === removing} onRemove={() => removePage(page)} />
            ))}
            {pages.length < MAX_DOC_FILES && (
              <li>
                <button
                  type="button"
                  onClick={() => more.current?.click()}
                  disabled={adding}
                  className="flex size-20 flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed border-line text-center text-xs font-semibold text-ink-soft active:bg-wash disabled:opacity-40"
                >
                  <Plus className="size-5" aria-hidden />
                  {adding ? 'Adding…' : 'Add another page'}
                </button>
              </li>
            )}
          </ul>
          {pendingRemoval && (
            <div role="group" aria-label="Remove this page?" className="mt-3 flex items-center gap-2 rounded-md border-2 border-line bg-paper py-1 pl-3 pr-1">
              <p className="min-w-0 flex-1 text-sm font-semibold">Remove this page?</p>
              <Button onClick={() => setRemoving(null)}>Keep it</Button>
              <Button
                variant="danger"
                onClick={() => {
                  setPages((now) => now.filter((p) => p.key !== pendingRemoval.key));
                  setRemoving(null);
                }}
              >
                Remove
              </Button>
            </div>
          )}
          {pages.length === 0 && <p className="mt-2 text-sm font-semibold text-danger">Add at least one page.</p>}
          <input ref={more} type="file" accept={ACCEPT} multiple className="hidden" aria-label="Another page file" onChange={(e) => (void addPages(e.target.files), (e.target.value = ''))} />
        </div>

        <Field label="Name">
          {(id) => <TextInput id={id} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />}
        </Field>

        <div>
          <p className="mb-2 text-sm font-semibold" id={`${ids}-see`}>
            Who can see it
          </p>
          {canShare ? (
            <div role="radiogroup" aria-labelledby={`${ids}-see`} className="flex flex-col gap-2">
              <SeeChoice selected={isPrivate} onPick={() => (setPrivate(true), setAskingPrivate(false))} icon={<Lock className="size-5" aria-hidden />} title="Only me" text={ONLY_ME_TEXT} />
              <SeeChoice selected={!isPrivate} onPick={() => (setPrivate(false), setAskingPrivate(false))} icon={<Users className="size-5" aria-hidden />} title="The group" text={GROUP_TEXT} />
            </div>
          ) : (
            <div className="rounded-md border-2 border-line bg-paper p-3">
              <p className="flex items-center gap-2 font-semibold">
                <Lock className="size-5" aria-hidden />
                Only me
              </p>
              <p className="mt-0.5 text-sm text-ink-soft">This item is on your own list, so its files are only for you. {ONLY_ME_TEXT}</p>
            </div>
          )}
        </div>
      </div>
    </Sheet>
  );
}

/** One of the two big "who can see it" choices: a title and one plain sentence. */
function SeeChoice({ selected, onPick, icon, title, text }: { selected: boolean; onPick: () => void; icon: ReactNode; title: string; text: string }) {
  const id = useId();
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-labelledby={`${id}-t`}
      aria-describedby={`${id}-d`}
      onClick={onPick}
      className={cx('flex w-full items-start gap-3 rounded-md border-2 p-3 text-left transition-colors duration-100', selected ? 'border-ink bg-paper' : 'border-line bg-paper active:bg-wash')}
    >
      <span className={cx('mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full border-2', selected ? 'border-ink bg-ink text-snow' : 'border-line')} aria-hidden>
        {selected && <span className="size-2 rounded-full bg-snow" />}
      </span>
      <span className="min-w-0 flex-1">
        <span id={`${id}-t`} className="flex items-center gap-2 font-semibold">
          {icon}
          {title}
        </span>
        <span id={`${id}-d`} className="mt-0.5 block text-sm text-ink-soft">
          {text}
        </span>
      </span>
    </button>
  );
}
