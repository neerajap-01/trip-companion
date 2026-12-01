import { createStore } from '@/lib/prefs.ts';

/** Which editing sheet is open, if any. Kept global so any screen can open any editor. */
export type EditorState =
  | { kind: 'none' }
  | { kind: 'add' }
  | { kind: 'expense'; id?: string; stopId?: string; withMembers?: string[] }
  | { kind: 'expenseDetail'; id: string }
  | { kind: 'settle' }
  | { kind: 'transfer'; id?: string; from?: string; to?: string; amount?: number; transferKind?: 'settle' | 'kitty' }
  | { kind: 'rates' }
  | { kind: 'budget' }
  | { kind: 'cash' }
  | { kind: 'trip' }
  | { kind: 'stop'; id?: string; date?: string; prefill?: { to?: string; title?: string; lat: number; lon: number; ele?: number; stopKind?: string }; note?: { title: string; text: string; urls: string[] } }
  | { kind: 'checkin'; id?: string }
  | { kind: 'checkinDetail'; id: string }
  | { kind: 'profile'; memberId: string }
  | { kind: 'contact'; id?: string };

export const editor = createStore<EditorState>({ kind: 'none' });
export const openEditor = (state: EditorState) => editor.set(state);
export const closeEditor = () => editor.set({ kind: 'none' });
