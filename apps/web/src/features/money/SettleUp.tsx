import { ChevronRight } from 'lucide-react';
import { PersonButton } from '@/features/group/PersonButton.tsx';
import { useTrip } from '@/lib/trip.tsx';
import { MemberAvatar } from '@/ui/avatars.tsx';
import { Button } from '@/ui/Button.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { closeEditor, openEditor } from '../editors.ts';
import { CopyForAi } from './CopyForAi.tsx';
import { myPairs, type Money } from './data.ts';
import { useShow } from './view.ts';

/** Settle up: pick the balance to settle, then record the payment with the amount already filled in. */
export function SettleUp({ money, open }: { money: Money; open: boolean }) {
  const { allMembers, me } = useTrip();
  const show = useShow();
  if (!me) return null;
  const pairs = myPairs(money, me.id);
  // Someone removed from the trip is listed only while there is still money open with them.
  const others = allMembers.filter((m) => m.id !== me.id && (!m.removed || (pairs[m.id] ?? 0) !== 0));

  return (
    <Sheet open={open} onOpenChange={(o) => !o && closeEditor()} title="Settle up" description="Choose which balance is being paid. Record it once the money has actually changed hands.">
      <ul className="divide-y divide-line border-y border-line">
        {others.map((m) => {
          const balance = pairs[m.id] ?? 0;
          return (
            <li key={m.id} className="flex items-center gap-3">
              <PersonButton member={m} />
              <button
                type="button"
                disabled={balance === 0}
                onClick={() => openEditor({ kind: 'transfer', transferKind: 'settle', from: balance > 0 ? m.id : me.id, to: balance > 0 ? me.id : m.id, amount: Math.abs(balance) })}
                className="flex min-h-16 min-w-0 flex-1 items-center gap-3 py-2 text-left active:bg-wash disabled:opacity-60"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{m.name}</span>
                  <span className="tnum block text-sm text-ink-soft">{balance > 0 ? `owes you ${show.fmt(balance)}` : balance < 0 ? <span className="font-semibold text-danger">you owe {show.fmt(-balance)}</span> : 'settled up'}</span>
                </span>
                {balance !== 0 && <ChevronRight className="size-5 shrink-0 text-ink-soft" aria-hidden />}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-sm text-ink-soft">You can record a payment you made, or one made to you. A payment between two other people is theirs to record.</p>
      <CopyForAi money={money} scope={{ kind: 'balances' }} label="Not sure who to pay? Copy for AI" className="mt-2" />
    </Sheet>
  );
}
