import { readTask, TYPES } from '@trek/core';
import { useMemo } from 'react';
import { useEntities, useTrip } from '@/lib/trip.tsx';
import { Section } from '@/ui/bits.tsx';
import { useDocs } from './data.ts';
import { FileChip } from './ItemFiles.tsx';
import { useDocSheets } from './sheets.tsx';

/**
 * Files that are on no item, shown at the bottom of the Documents tab so nothing is lost. Most files
 * sit under their item (see ItemFiles); this group appears only when there is something in it:
 * - files attached before files went on items (they have no item at all), and
 * - my own files whose item was deleted, so I can still open or delete them. If the delete is undone,
 *   they go back under the item. Someone else's file on a deleted item is not shown.
 */
export function Documents() {
  const { tripId, me } = useTrip();
  const docs = useDocs(tripId, me?.id ?? '');
  const tasks = useEntities(tripId, TYPES.task, readTask);

  const loose = useMemo(() => {
    if (!docs || !tasks) return [];
    const items = new Set(tasks.map((t) => t.id));
    return docs.filter((d) => !d.taskId || (d.member === me?.id && !items.has(d.taskId)));
  }, [docs, tasks, me?.id]);
  const sheets = useDocSheets(loose, undefined, false);

  if (loose.length === 0) return sheets.sheets;
  return (
    <Section title="Other files">
      <p className="mb-3 text-sm text-ink-soft">Not on any item on the list.</p>
      <ul aria-label="Other files" className="flex flex-wrap gap-x-2 gap-y-3">
        {loose.map((doc) => (
          <li key={doc.id} className="min-w-0 max-w-full">
            <FileChip doc={doc} mine={doc.member === me?.id} withTitle onOpen={() => sheets.view(doc)} />
          </li>
        ))}
      </ul>
      {sheets.sheets}
    </Section>
  );
}
