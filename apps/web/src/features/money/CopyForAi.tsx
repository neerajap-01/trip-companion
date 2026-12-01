import { Sparkles } from 'lucide-react';
import { useTrip } from '@/lib/trip.tsx';
import { cx } from '@/ui/cx.ts';
import { toast } from '@/ui/Toast.tsx';
import { copyText, moneyBrief, type BriefScope } from './brief.ts';
import type { Money } from './data.ts';
import { useShow } from './view.ts';

/**
 * Copies a full written summary (how the app works, then the figures asked about) to paste into
 * ChatGPT, Claude or Gemini. For anyone who wants a second opinion on what they owe.
 */
export function CopyForAi({ money, scope, label = 'Copy for AI', className, iconOnly }: { money: Money; scope: BriefScope; label?: string; className?: string; iconOnly?: boolean }) {
  const { trip, allMembers: members, me } = useTrip();
  const show = useShow();
  if (!me) return null;
  return (
    <button
      type="button"
      onClick={async () => {
        const ok = await copyText(moneyBrief(scope, { trip, members, me, money, showIn: show.cur }));
        toast(ok ? 'Copied. Paste it into ChatGPT, Claude or Gemini and ask your question.' : 'Could not copy. Try again.');
      }}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
      className={cx(iconOnly ? 'inline-flex size-9 shrink-0 items-center justify-center rounded-full text-ink-soft active:bg-wash' : 'inline-flex min-h-11 items-center gap-1.5 font-semibold underline decoration-line decoration-2 underline-offset-4', className)}
    >
      <Sparkles className="size-4 shrink-0" aria-hidden />
      {!iconOnly && label}
    </button>
  );
}
