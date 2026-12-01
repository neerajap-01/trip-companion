import { Check } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';
import { createStore } from '@/lib/prefs.ts';

/** A button on the toast, such as "Undo" after a delete. */
export interface ToastAction {
  label: string;
  run: () => void;
}

const current = createStore<{ text: string; id: number; action?: ToastAction } | null>(null);
let counter = 0;

/** A brief confirmation that something was saved. The words carry the meaning; the motion is a bonus. */
export function toast(text: string, action?: ToastAction): void {
  current.set({ text, id: ++counter, action });
}

export function Toaster() {
  const item = useSyncExternalStore(current.subscribe, current.get);
  useEffect(() => {
    if (!item) return;
    // Long enough to read: a short confirmation a couple of seconds, a sentence a little longer.
    // With a button on it, long enough to reach for the button too.
    const timer = setTimeout(() => current.set((c) => (c?.id === item.id ? null : c)), item.action ? 6000 : Math.max(2200, Math.min(6000, item.text.length * 55)));
    return () => clearTimeout(timer);
  }, [item]);
  if (!item) return null;
  return (
    <div className="pointer-events-none over-page bottom-[calc(var(--tabbar-h)+var(--safe-bottom)+16px)] z-[60] flex justify-center px-4" role="status" aria-live="polite">
      <div key={item.id} className="toast flex max-w-full items-center gap-2.5 rounded-3xl bg-ink py-2 pl-2 pr-4 text-sm font-semibold leading-snug text-snow">
        {/* Never squeezed by a long message: the tick keeps its size and the words wrap beside it. */}
        <span className="check-pop relative inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-ok text-white">
          <Check className="size-4" strokeWidth={3} aria-hidden />
        </span>
        {item.text}
        {item.action && (
          <button
            type="button"
            className="tap pointer-events-auto -my-2 -mr-2 ml-1 shrink-0 rounded-3xl px-3 font-bold underline decoration-2 underline-offset-4"
            onClick={() => {
              const action = item.action;
              current.set((c) => (c?.id === item.id ? null : c));
              action?.run();
            }}
          >
            {item.action.label}
          </button>
        )}
      </div>
    </div>
  );
}
