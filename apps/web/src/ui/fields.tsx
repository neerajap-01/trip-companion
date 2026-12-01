import { useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { cx } from './cx.ts';

const CONTROL =
  'w-full rounded-md border-2 border-line bg-paper px-3 text-ink placeholder:text-ink-soft/70 focus:border-ink focus:outline-none disabled:opacity-50';

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      {children(id)}
      {error ? <p className="text-sm font-semibold text-danger">{error}</p> : hint ? <p className="text-sm text-ink-soft">{hint}</p> : null}
    </div>
  );
}

export function TextInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(CONTROL, 'h-12', className)} autoComplete="off" {...rest} />;
}

export function TextArea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(CONTROL, 'min-h-24 py-2.5', className)} {...rest} />;
}

interface SegmentedProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: ReactNode }[];
  label: string;
  /** Let options wrap onto more lines instead of sharing one row. */
  wrap?: boolean;
}

/** A row of choices where exactly one is selected. */
export function Segmented<T extends string>({ value, onChange, options, label, wrap }: SegmentedProps<T>) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('flex gap-1.5', wrap ? 'flex-wrap' : '')}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.value)}
            className={cx(
              'tap rounded-md border-2 px-3 text-sm font-semibold transition-colors duration-100',
              wrap ? '' : 'flex-1',
              selected ? 'border-ink bg-ink text-snow' : 'border-line bg-paper text-ink active:bg-wash',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/** A toggle chip: on or off, independent of its neighbours. */
export function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cx(
        'tap inline-flex items-center gap-2 rounded-md border-2 px-3 text-sm font-semibold transition-colors duration-100',
        selected ? 'border-ink bg-ink text-snow' : 'border-line bg-paper text-ink active:bg-wash',
      )}
    >
      {children}
    </button>
  );
}

/** An on/off switch with its label. The whole row is the target. */
export function Toggle({ label, detail, on, onChange }: { label: string; detail?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex min-h-14 w-full items-center justify-between gap-4 py-1.5 text-left">
      <span className="min-w-0">
        <span className="block font-semibold">{label}</span>
        {detail && <span className="block text-sm text-ink-soft">{detail}</span>}
      </span>
      <span className={cx('relative h-8 w-14 shrink-0 rounded-full border-2 transition-colors duration-150', on ? 'border-ink bg-ink' : 'border-line bg-wash')} aria-hidden>
        <span className={cx('absolute top-0.5 size-6 rounded-full transition-[left] duration-150', on ? 'left-[1.625rem] bg-snow' : 'left-0.5 bg-ink-soft')} />
      </span>
    </button>
  );
}
