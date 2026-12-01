import { MAX_DOC_FILES, type Task } from '@trek/core';
import { Lock, Paperclip, Users } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { useTrip } from '@/lib/trip.tsx';
import { cx } from '@/ui/cx.ts';
import { pagesLabel, useItemDocs, type DocItem } from './data.ts';
import { ACCEPT, preparePages } from './DocForm.tsx';
import { kindInfo } from './kinds.ts';
import { useDocSheets } from './sheets.tsx';

/**
 * The files attached to one item on the Documents list (a passport scan on "Passport", a boarding pass
 * on "Flight tickets"). I see my own files on it and the ones others shared with the group. Others'
 * "Only me" files are not on this phone at all.
 *
 * It hands the row two parts, so the row stays as tall as any other until a file is there:
 * - `action`: a paperclip button for the row itself, beside "more", with a count once it has files;
 * - `below`: the file chips under the name, only when there is at least one.
 */
export function ItemFiles({ task, children }: { task: Task; children: (parts: { action: ReactNode; below: ReactNode }) => ReactNode }) {
  const { tripId, me, readOnly } = useTrip();
  const docs = useItemDocs(tripId, task.id, me?.id ?? '');
  const input = useRef<HTMLInputElement>(null);
  const [preparing, setPreparing] = useState(false);

  // An item with anyone named on it is someone's own (even someone who has left the trip). Files on it
  // are always "Only me" and are never offered to the group.
  const personal = task.assignee !== '';
  const sheets = useDocSheets(docs ?? [], task, personal);

  const canAttach = !readOnly && !!me && (task.assignee === '' || task.assignee === me.id);
  const shown = docs ?? [];

  async function chosen(files: FileList | null) {
    if (!files || files.length === 0) return;
    setPreparing(true);
    const pages = await preparePages(files, MAX_DOC_FILES);
    setPreparing(false);
    if (pages.length > 0) sheets.attach(pages);
  }

  const action = canAttach && (
    <>
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={preparing}
        aria-label={`Attach a file to ${task.title}`}
        className="relative inline-flex size-12 shrink-0 items-center justify-center rounded-md text-ink-soft active:text-ink disabled:opacity-40"
      >
        <Paperclip className="size-5" aria-hidden />
        {/* How many files are on it, so the row reads as "this has files" at a glance. */}
        {shown.length > 0 && (
          <span aria-hidden className="tnum absolute right-1 top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-ink px-1 text-[10px] font-bold leading-none text-snow">
            {shown.length}
          </span>
        )}
      </button>
      {/* Several at once, for the front and back of a card. On a phone this offers the camera, photos or files. */}
      <input ref={input} type="file" accept={ACCEPT} multiple className="hidden" aria-label={`File for ${task.title}`} onChange={(e) => (void chosen(e.target.files), (e.target.value = ''))} />
    </>
  );

  const below = (
    <>
      {shown.length > 0 && (
        <ul aria-label={`Files on ${task.title}`} className="flex flex-wrap gap-x-2 gap-y-3 pb-2.5 pl-9 pr-2">
          {shown.map((doc) => (
            <li key={doc.id} className="min-w-0 max-w-full">
              <FileChip doc={doc} mine={doc.member === me?.id} onOpen={() => sheets.view(doc)} />
            </li>
          ))}
        </ul>
      )}
      {/* The sheets slide up over the page from here, also while the list under the name is empty. */}
      {sheets.sheets}
    </>
  );

  return children({ action, below });
}

/** One file as a small chip: whose it is (or "Only me", with a lock), and how many pages when more than one. */
export function FileChip({ doc, mine, onOpen, withTitle }: { doc: DocItem; mine: boolean; onOpen: () => void; withTitle?: boolean }) {
  const { memberName } = useTrip();
  const Icon = doc.isPrivate ? Lock : mine ? Users : kindInfo(doc.kind).icon;
  const who = doc.isPrivate ? 'Only me' : mine ? 'The group' : `${memberName(doc.member)}'s file`;
  const label = [withTitle ? doc.title : '', who, doc.files.length > 1 ? pagesLabel(doc.files.length) : ''].filter(Boolean).join(' · ');
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${doc.title}, ${label}`}
      // 32px to look at; the area that takes the tap is 44px tall.
      className={cx(
        'relative inline-flex h-8 max-w-full items-center gap-1.5 rounded-full border border-line bg-paper px-3 text-xs font-semibold text-ink active:bg-wash',
        'before:absolute before:inset-x-0 before:-inset-y-1.5',
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="truncate">{label}</span>
    </button>
  );
}
