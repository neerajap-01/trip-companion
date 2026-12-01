import type { Task } from '@trek/core';
import { useState } from 'react';
import type { DocItem, Page } from './data.ts';
import { DocForm } from './DocForm.tsx';
import { DocView } from './DocView.tsx';

interface FormState {
  key: number;
  doc?: DocItem;
  pages?: Page[];
}

/**
 * The two sheets a list of files needs: looking at one, and attaching or changing one. Shared by each
 * item's files and by the "Other files" group, so both behave the same.
 */
export function useDocSheets(docs: DocItem[], task: Task | undefined, personal: boolean) {
  const [form, setForm] = useState<FormState | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [viewId, setViewId] = useState<string | null>(null);
  const [viewOpen, setViewOpen] = useState(false);
  // The last file looked at stays in hand while its sheet slides away (or after it was deleted).
  const [lastViewed, setLastViewed] = useState<DocItem | null>(null);

  const viewed = docs.find((d) => d.id === viewId) ?? null;
  if (viewed && viewed !== lastViewed) setLastViewed(viewed);

  function attach(pages: Page[]) {
    setForm((f) => ({ key: (f?.key ?? 0) + 1, pages }));
    setFormOpen(true);
  }

  function edit(doc: DocItem) {
    setViewOpen(false);
    setForm((f) => ({ key: (f?.key ?? 0) + 1, doc }));
    setFormOpen(true);
  }

  const view = (doc: DocItem) => (setViewId(doc.id), setViewOpen(true));

  const sheets = (
    <>
      {form && <DocForm key={form.key} open={formOpen} onClose={() => setFormOpen(false)} doc={form.doc} task={task} initialPages={form.pages} personal={personal} />}
      {lastViewed && <DocView open={viewOpen && !!viewed} onClose={() => setViewOpen(false)} doc={viewed ?? lastViewed} onEdit={() => edit(viewed ?? lastViewed)} />}
    </>
  );
  return { attach, view, sheets };
}
