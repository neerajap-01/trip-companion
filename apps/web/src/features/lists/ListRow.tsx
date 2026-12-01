import { TYPES, type Task } from '@trek/core';
import { Ellipsis } from 'lucide-react';
import { useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { TaskCheck } from '@/features/itinerary/StopCard.tsx';
import { useTrip } from '@/lib/trip.tsx';
import { cx } from '@/ui/cx.ts';
import { TextInput } from '@/ui/fields.tsx';

interface Props {
  task: Task;
  icon?: ReactNode;
  /** The plan stop it belongs to, shown small under it. */
  stopName?: string;
  /** False in a saved copy: look, do not touch. */
  editable: boolean;
  /** "Move to my list" or "Move to the group", or nothing where moving makes no sense. */
  move?: { label: string; run: () => void };
  menuOpen: boolean;
  onMenu: (open: boolean) => void;
  renaming: boolean;
  onRename: (on: boolean) => void;
  onDelete: () => void;
  /** A button of its own beside "more" (attaching a file to a document). */
  action?: ReactNode;
  /** Shown under the name, as part of this item (the files attached to a document). */
  below?: ReactNode;
}

/**
 * One item: the box, an icon, its name and one small "more" button. Moving, renaming and deleting
 * live behind that button so the row stays calm. On a touch screen a swipe to the left deletes too,
 * which is quicker when clearing out several things (and every delete can be undone).
 */
export function ListRow({ task, icon, stopName, editable, move, menuOpen, onMenu, renaming, onRename, onDelete, action, below }: Props) {
  const swipe = useSwipeToDelete(editable && !renaming, onDelete);
  return (
    <li className="relative overflow-hidden">
      {swipe.offset < 0 && (
        <div aria-hidden className="absolute inset-0 flex items-center justify-end bg-danger pr-5 font-semibold text-white">
          Delete
        </div>
      )}
      {/* touch-pan-y: only the sideways move is ours; the browser keeps scrolling up and down. */}
      <div
        {...swipe.handlers}
        style={swipe.offset ? { transform: `translateX(${swipe.offset}px)` } : undefined}
        className={cx('relative touch-pan-y bg-snow', swipe.offset === 0 && 'transition-transform duration-150')}
      >
        <div className="flex items-center gap-1">
          <div className="min-w-0 flex-1">
            {renaming ? <RenameField task={task} onDone={() => onRename(false)} /> : <TaskCheck task={task} icon={icon} />}
            {stopName && <p className="-mt-1.5 mb-1 pl-9 text-xs text-ink-soft">{stopName}</p>}
          </div>
          {!renaming && action}
          {editable && !renaming && (
            <button
              type="button"
              onClick={() => onMenu(!menuOpen)}
              aria-expanded={menuOpen}
              aria-label={`More for ${task.title}`}
              className={cx('inline-flex size-12 shrink-0 items-center justify-center rounded-md text-ink-soft active:text-ink', menuOpen && 'bg-wash text-ink')}
            >
              <Ellipsis className="size-5" aria-hidden />
            </button>
          )}
        </div>
        {below}
        {menuOpen && editable && !renaming && (
          <div role="group" aria-label={`Choices for ${task.title}`} className="flex flex-wrap gap-2 pb-3 pl-9">
            {move && <MenuButton onClick={() => (onMenu(false), move.run())}>{move.label}</MenuButton>}
            <MenuButton onClick={() => (onMenu(false), onRename(true))}>Rename</MenuButton>
            <MenuButton danger onClick={() => (onMenu(false), onDelete())}>
              Delete
            </MenuButton>
          </div>
        )}
      </div>
    </li>
  );
}

function MenuButton({ danger, onClick, children }: { danger?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cx('tap rounded-md bg-wash px-4 text-sm font-semibold active:bg-line', danger ? 'text-danger' : 'text-ink')}>
      {children}
    </button>
  );
}

/** The name, ready to change. Done (the keyboard's done key) or tapping elsewhere keeps it; Escape leaves it as it was. */
function RenameField({ task, onDone }: { task: Task; onDone: () => void }) {
  const { save } = useTrip();
  const [value, setValue] = useState(task.title);
  // Enter and the blur that follows it would both save; only the first one counts.
  const finished = useRef(false);
  function finish(keep: boolean) {
    if (finished.current) return;
    finished.current = true;
    const next = value.trim();
    if (keep && next && next !== task.title) void save({ type: TYPES.task, eid: task.id, fields: { title: next } });
    onDone();
  }
  return (
    <form
      className="py-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        finish(true);
      }}
    >
      <TextInput
        // It opens because they asked to rename: straight into the field, the old name selected to type over.
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() => finish(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') finish(false);
        }}
        aria-label={`New name for ${task.title}`}
        enterKeyHint="done"
      />
    </form>
  );
}

/**
 * Swipe left with a finger to delete. Only touch counts (a mouse drag selects text as usual), only a
 * mostly sideways move counts (up and down still scrolls the list), and letting go before a third of
 * the way across springs the row back. The tap that ends a swipe must not also tick the box.
 */
function useSwipeToDelete(enabled: boolean, onDelete: () => void) {
  const [offset, setOffset] = useState(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const swiping = useRef(false);
  const reset = () => {
    start.current = null;
    setOffset(0);
  };
  const handlers = {
    onPointerDown(e: PointerEvent<HTMLDivElement>) {
      swiping.current = false;
      if (!enabled || e.pointerType !== 'touch') return;
      start.current = { x: e.clientX, y: e.clientY };
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      const from = start.current;
      if (!from) return;
      const dx = e.clientX - from.x;
      const dy = e.clientY - from.y;
      if (!swiping.current) {
        // Mostly up or down: this is a scroll, so stop watching.
        if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) return void (start.current = null);
        if (dx > -12 || Math.abs(dx) <= Math.abs(dy)) return;
        swiping.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      setOffset(Math.min(0, dx));
    },
    onPointerUp(e: PointerEvent<HTMLDivElement>) {
      const far = swiping.current && offset < -e.currentTarget.offsetWidth / 3;
      reset();
      if (far) onDelete();
    },
    onPointerCancel() {
      swiping.current = false;
      reset();
    },
    onClickCapture(e: MouseEvent<HTMLDivElement>) {
      if (!swiping.current) return;
      swiping.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
  return { offset, handlers };
}
