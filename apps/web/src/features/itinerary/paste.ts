/**
 * Notes in the plan that start outside the app: text or a link copied somewhere else (any phone),
 * or handed over from another app's Share menu (Android, with the app installed). The note always
 * opens straight away; pasting happens inside it, so one tap is always enough.
 */
import { noteFrom } from '@/lib/links.ts';
import { openEditor } from '../editors.ts';

/** Open a new, empty note for a day (or for today, if none is given). */
export function addNote(date?: string): void {
  openEditor({ kind: 'stop', date, note: { title: '', text: '', urls: [] } });
}

/** Start a note from what another app shared. */
export function shareIntoPlan(shared: { title?: string; text?: string; url?: string }): void {
  openEditor({ kind: 'stop', note: noteFrom(shared) });
}
