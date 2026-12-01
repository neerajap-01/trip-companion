import { cx } from '@/ui/cx.ts';

export interface WhoseOption<T extends string> {
  value: T;
  label: string;
  /** Things still open on that list; shown on the pill when above 0. */
  open: number;
}

/**
 * Group or Mine: whose list is on screen. There is no pill for anyone else, since another person's
 * own list is theirs alone.
 */
export function WhoseRow<T extends string>({ value, onChange, options }: { value: T; onChange: (value: T) => void; options: WhoseOption<T>[] }) {
  return (
    <div role="radiogroup" aria-label="Whose list" className="flex gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none]">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            // Said in full for a screen reader; on screen the number sits in a small badge.
            aria-label={option.open > 0 ? `${option.label}, ${option.open} open` : option.label}
            onClick={() => onChange(option.value)}
            className={cx(
              'inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-4 text-sm font-semibold transition-colors duration-100',
              selected ? 'border-ink bg-ink text-snow' : 'border-line bg-paper text-ink active:bg-wash',
            )}
          >
            {option.label}
            {option.open > 0 && (
              <span aria-hidden className={cx('tnum rounded-full px-1.5 text-xs leading-5', selected ? 'bg-snow/20' : 'bg-wash text-ink-soft')}>
                {option.open}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
