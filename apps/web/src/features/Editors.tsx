import { useSyncExternalStore } from 'react';
import { nowLocal } from '@/lib/time.ts';
import { AddMenu } from './AddMenu.tsx';
import { closeEditor, editor, type EditorState } from './editors.ts';
import { CheckinDetail } from './health/CheckinDetail.tsx';
import { CheckinEditor } from './health/CheckinEditor.tsx';
import { ContactEditor } from './health/ContactEditor.tsx';
import { useHealth } from './health/data.ts';
import { ProfileEditor } from './health/ProfileEditor.tsx';
import { PersonSheet } from './group/PersonSheet.tsx';
import { useTrip } from '@/lib/trip.tsx';
import { useItinerary } from './itinerary/data.ts';
import { StopEditor } from './itinerary/StopEditor.tsx';
import { BudgetEditor } from './money/BudgetEditor.tsx';
import { CashEditor } from './money/CashEditor.tsx';
import { TripEditor } from './TripEditor.tsx';
import { useMoney } from './money/data.ts';
import { ExpenseDetail } from './money/ExpenseDetail.tsx';
import { ExpenseEditor } from './money/ExpenseEditor.tsx';
import { SettleUp } from './money/SettleUp.tsx';
import { RatesEditor } from './money/RatesEditor.tsx';
import { TransferEditor } from './money/TransferEditor.tsx';
import { Sheet } from '@/ui/Sheet.tsx';

/** The sheets that add or change something. A saved copy is only looked at, so none of them opens there. */
const WRITES = new Set<EditorState['kind']>(['add', 'expense', 'settle', 'transfer', 'rates', 'budget', 'cash', 'trip', 'stop', 'checkin', 'contact']);

/** Mounted once at the root: renders whichever editing sheet is open. */
export function Editors() {
  const asked = useSyncExternalStore(editor.subscribe, editor.get);
  const itinerary = useItinerary();
  const money = useMoney();
  const health = useHealth();
  const { me, readOnly } = useTrip();
  const myId = me?.id;
  // In a saved copy the ways in to these are hidden. Should one still be asked for, say why nothing opens.
  const refused = readOnly && WRITES.has(asked.kind);
  const state: EditorState = refused ? { kind: 'none' } : asked;
  const tonight = itinerary?.nights.get(nowLocal().date);
  return (
    <>
      <AddMenu open={state.kind === 'add'} />
      {itinerary && <StopEditor itinerary={itinerary} open={state.kind === 'stop'} id={state.kind === 'stop' ? state.id : undefined} date={state.kind === 'stop' ? state.date : undefined} prefill={state.kind === 'stop' ? state.prefill : undefined} note={state.kind === 'stop' ? state.note : undefined} />}
      {money && <ExpenseEditor money={money} open={state.kind === 'expense'} id={state.kind === 'expense' ? state.id : undefined} stopId={state.kind === 'expense' ? state.stopId : undefined} withMembers={state.kind === 'expense' ? state.withMembers : undefined} />}
      {money && <ExpenseDetail money={money} open={state.kind === 'expenseDetail'} id={state.kind === 'expenseDetail' ? state.id : undefined} />}
      {money && <SettleUp money={money} open={state.kind === 'settle'} />}
      {money && <RatesEditor money={money} open={state.kind === 'rates'} />}
      {money && <BudgetEditor money={money} open={state.kind === 'budget'} />}
      <CashEditor open={state.kind === 'cash'} />
      <TripEditor open={state.kind === 'trip'} />
      <TransferEditor open={state.kind === 'transfer'} state={state.kind === 'transfer' ? state : null} />
      <CheckinEditor open={state.kind === 'checkin'} id={state.kind === 'checkin' ? state.id : undefined} existing={state.kind === 'checkin' && state.id ? health?.checkins.find((c) => c.id === state.id) : undefined} tonightEle={tonight?.ele} place={tonight?.place} />
      {health && <CheckinDetail health={health} open={state.kind === 'checkinDetail'} id={state.kind === 'checkinDetail' ? state.id : undefined} />}
      {/* Your own details open for editing. Anyone else's open to look at, with the ways to reach them. In a saved copy everyone's only open to look at. */}
      <ProfileEditor open={state.kind === 'profile' && state.memberId === myId && !readOnly} memberId={state.kind === 'profile' ? state.memberId : undefined} />
      <PersonSheet open={state.kind === 'profile' && (state.memberId !== myId || readOnly)} memberId={state.kind === 'profile' ? state.memberId : undefined} />
      <Sheet open={refused} onOpenChange={(o) => !o && closeEditor()} title="Not available in a saved copy" description="A saved copy is for looking back at the trip. Nothing in it can be added or changed.">
        {null}
      </Sheet>
      {health && <ContactEditor open={state.kind === 'contact'} id={state.kind === 'contact' ? state.id : undefined} health={health} />}
    </>
  );
}
