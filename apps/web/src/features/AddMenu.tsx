import { useNavigate } from '@tanstack/react-router';
import { CalendarPlus, HeartPulse, Link2, MessageSquare, Moon, Plus, Radio, Siren, StickyNote, Wallet } from 'lucide-react';
import { pocketMode } from './Pocket.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { closeEditor, openEditor } from './editors.ts';
import { addNote } from './itinerary/paste.ts';

/** The round "+" that floats above the tab bar on every main screen. */
export function AddButton() {
  return (
    <button
      type="button"
      onClick={() => openEditor({ kind: 'add' })}
      aria-label="Quick actions"
      className="vt-fab fixed lg:hidden bottom-[calc(var(--tabbar-h)+var(--safe-bottom)+16px)] right-[max(16px,calc((100vw-var(--nav-w)-var(--page-w))/2+16px))] z-30 inline-flex size-14 items-center justify-center rounded-lg bg-marigold text-on-marigold shadow-[0_2px_0_0_var(--ink)] transition-transform duration-100 active:translate-y-0.5 active:shadow-none"
    >
      <Plus className="size-7" strokeWidth={2.6} aria-hidden />
    </button>
  );
}

type Choice = { icon: typeof Radio; title: string; to?: '/walkie' | '/talk' | '/sos' | '/nearby'; open?: () => void };
/** Grouped by what the person is about to do: talk to the group, or write something down. */
const GROUPS: { title: string; choices: Choice[] }[] = [
  {
    title: 'Talk to the group',
    choices: [
      { icon: Radio, title: 'Walkie-talkie', to: '/walkie' },
      { icon: MessageSquare, title: 'Group chat', to: '/talk' },
      { icon: Moon, title: 'Pocket mode', open: () => (closeEditor(), pocketMode.set(true)) },
    ],
  },
  {
    title: 'Add to the trip',
    choices: [
      { icon: Wallet, title: 'Expense', open: () => openEditor({ kind: 'expense' }) },
      { icon: CalendarPlus, title: 'Stop or activity', open: () => openEditor({ kind: 'stop' }) },
      { icon: HeartPulse, title: 'Check in', open: () => openEditor({ kind: 'checkin' }) },
      { icon: StickyNote, title: 'Note', open: () => addNote() },
    ],
  },
  {
    title: 'When there is no signal',
    choices: [
      { icon: Link2, title: 'Link nearby phones', to: '/nearby' },
      { icon: Siren, title: 'Emergency', to: '/sos' },
    ],
  },
];

export function AddMenu({ open }: { open: boolean }) {
  const navigate = useNavigate();
  return (
    <Sheet open={open} onOpenChange={(o) => !o && closeEditor()} title="Quick actions">
      <div className="flex flex-col gap-5">
        {GROUPS.map((group) => (
          <section key={group.title} aria-label={group.title}>
            <h3 className="mb-2 text-sm font-bold text-ink-soft">{group.title}</h3>
            <div className="grid grid-cols-3 gap-2">
              {group.choices.map(({ icon: Icon, title, open: choose, to }) => (
                <button key={title} type="button" onClick={() => (to ? (closeEditor(), void navigate({ to })) : choose?.())} className="flex min-h-24 flex-col items-center justify-center gap-2 rounded-lg border-2 border-line bg-paper px-1 py-3 text-center text-sm font-semibold leading-tight active:border-ink active:bg-wash">
                  <Icon className="size-7 shrink-0" aria-hidden />
                  {title}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </Sheet>
  );
}
