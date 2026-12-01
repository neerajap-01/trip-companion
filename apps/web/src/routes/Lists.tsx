import { type TaskList } from '@trek/core';
import { Documents } from '@/features/docs/Documents.tsx';
import { useState } from 'react';
import { ListBlock, LISTS } from '@/features/lists/ListBlock.tsx';
import { getPref, setPref } from '@/lib/prefs.ts';
import { Segmented } from '@/ui/fields.tsx';
import { Screen } from '@/ui/Screen.tsx';
import { useMedia } from '@/lib/useMedia.ts';

/** The trip's checklists. Each has the group's items and my own, which only I ever see. */
export function Lists() {
  const [list, setListState] = useState<TaskList>(() => (LISTS.find((l) => l.value === getPref('list'))?.value ?? 'todo'));
  const setList = (next: TaskList) => (setPref('list', next), setListState(next));
  // With room for it, the three lists sit side by side like a board, and there is nothing to switch between.
  const board = useMedia('(min-width: 1400px)');

  if (board) {
    return (
      <Screen title="Lists" back="/more">
        <div className="mt-2 grid grid-cols-3 items-start gap-10">
          {LISTS.map((meta) => (
            <div key={meta.value}>
              <ListBlock meta={meta} heading />
              {meta.value === 'documents' && <Documents />}
            </div>
          ))}
        </div>
      </Screen>
    );
  }
  return (
    <Screen title="Lists" back="/more">
      <div className="mt-2">
        <Segmented label="Which list" value={list} onChange={setList} options={LISTS.map((l) => ({ value: l.value, label: l.label }))} />
      </div>
      <ListBlock key={list} meta={LISTS.find((l) => l.value === list)!} />
      {list === 'documents' && <Documents />}
    </Screen>
  );
}
