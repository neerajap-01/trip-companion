import { Delete } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { cx } from '@/ui/cx.ts';
import { clearPin, setPin } from '@/lib/pin.ts';
import { createStore } from '@/lib/prefs.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';

/** Whether the sheet for locking your own account with a code is open. (Removing someone else's forgotten code is under Owner tools.) */
export const pinSheet = createStore<'mine' | null>(null);

/**
 * The app's own number pad for a four-digit code: four dots that fill in, and big keys to tap. The
 * phone's keyboard never opens. On a computer the number keys and Backspace work too.
 * `onDone` is called with the code the moment the fourth digit goes in.
 */
export function PinPad({ label, value, onChange, onDone, disabled }: { label: string; value: string; onChange: (pin: string) => void; onDone?: (pin: string) => void; disabled?: boolean }) {
  const press = (key: string) => {
    if (disabled) return;
    if (key === 'back') return onChange(value.slice(0, -1));
    if (value.length >= 4) return;
    const next = value + key;
    onChange(next);
    if (next.length === 4) onDone?.(next);
  };
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement).closest?.('input, textarea, select')) return;
      if (/^\d$/.test(e.key)) latest.current(e.key);
      else if (e.key === 'Backspace') latest.current('back');
    };
    window.addEventListener('keydown', onKey);
    // Never two number pads at once. This pad has no text box, so the phone's keyboard has no reason
    // to open; but if one is up (left over from a field on the screen before, say), it is put away.
    const putAway = () => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused.matches('input, textarea, select, [contenteditable]')) focused.blur();
    };
    putAway();
    const viewport = window.visualViewport;
    const onResize = () => viewport && window.innerHeight - viewport.height > 120 && putAway(); // the screen shrank: a keyboard came up
    viewport?.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      viewport?.removeEventListener('resize', onResize);
    };
  }, []);
  return (
    <div className="mx-auto w-full max-w-64 select-none" role="group" aria-label={label}>
      <p className="text-center font-semibold">{label}</p>
      <p className="mt-3 flex justify-center gap-4" role="status" aria-label={`${value.length} of 4 digits entered`}>
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className={cx('size-4 rounded-full border-2 border-ink transition-colors duration-100', i < value.length && 'bg-ink')} aria-hidden />
        ))}
      </p>
      <div className="mt-5 grid grid-cols-3 gap-2.5">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back'].map((key) =>
          key === '' ? (
            <span key="gap" />
          ) : (
            <button
              key={key}
              type="button"
              disabled={disabled || (key === 'back' && value.length === 0)}
              onClick={() => press(key)}
              aria-label={key === 'back' ? 'Delete the last digit' : key}
              className={cx('display tnum flex h-14 items-center justify-center rounded-lg text-2xl active:bg-line disabled:opacity-40', key === 'back' ? 'bg-transparent' : 'border-2 border-line bg-paper')}
            >
              {key === 'back' ? <Delete className="size-6" aria-hidden /> : key}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

/** Mounted once. Both sheets live here so they can be opened from More, from the plan editor, or anywhere else. */
export function PinSheets() {
  const which = useSyncExternalStore(pinSheet.subscribe, pinSheet.get);
  const { tripId, me, trip } = useTrip();
  const [pin, setPinText] = useState('');
  const [again, setAgain] = useState('');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setPinText('');
    setAgain('');
    setProblem('');
    setBusy(false);
  }, [which]);
  if (!me) return null;
  const has = !!me.pinHash;

  // One pad, two rounds: choose a code, then type it once more to be sure.
  async function typedAgain(second: string) {
    if (second !== pin) {
      setProblem('The two codes did not match. Start again.');
      setPinText('');
      setAgain('');
      return;
    }
    setBusy(true);
    await setPin(tripId, me!.id, pin);
    toast(has ? 'Code changed' : 'Your account is locked with a code');
    pinSheet.set(null);
  }
  return (
    <>
      <Sheet
        open={which === 'mine'}
        onOpenChange={(open) => !open && pinSheet.set(null)}
        title={has ? 'Change your code' : 'Lock your account'}
        description={`Protect your account in ${trip.name} with a 4-digit code. It is asked for when your name is picked on a new device.`}
      >
        <div className="flex flex-col gap-4">
          {pin.length < 4 ? (
            <PinPad key="first" label={has ? 'Choose a new 4-digit code' : 'Choose a 4-digit code'} value={pin} onChange={(v) => (setPinText(v), setProblem(''))} disabled={busy} />
          ) : (
            <PinPad key="again" label="Enter it again to confirm" value={again} onChange={setAgain} onDone={(v) => void typedAgain(v)} disabled={busy} />
          )}
          {problem && <Notice tone="danger">{problem}</Notice>}
          <ul className="list-disc space-y-1 pl-5 text-sm text-ink-soft">
            <li>Devices where you are already signed in will not ask for it.</li>
            <li>Forgot it? Set a new one here, from one of those devices.</li>
            <li>Each trip has its own code.</li>
          </ul>
          {has && (
            <Button
              variant="ghost"
              className="self-start px-0"
              onClick={async () => {
                await clearPin(tripId, me.id);
                toast('Code removed');
                pinSheet.set(null);
              }}
            >
              Remove my code
            </Button>
          )}
        </div>
      </Sheet>
    </>
  );
}
