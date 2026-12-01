/**
 * The app's own dropdowns, used instead of the phone's built-in one, which cannot be searched.
 *
 * - `Picker`: choose one of a fixed set. Opens in place, under the field, with a search box and the
 *   list. With `allowCustom`, whatever was typed can be used when it is not in the list.
 * - `SuggestInput`: a text box with a searchable list of suggestions under it. Anything can be
 *   typed; the list only saves typing (and, for places, brings the map position with it).
 *
 * Both open in the flow of the form rather than over it, so they work the same inside a sheet, on a
 * phone and on a wide screen, and nothing has to be dismissed.
 */
import { Check, ChevronDown, Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { cx } from './cx.ts';

const CONTROL = 'w-full rounded-md border-2 border-line bg-paper px-3 text-ink focus:border-ink focus:outline-none disabled:opacity-50';
const matches = (text: string, query: string) => text.toLowerCase().includes(query.trim().toLowerCase());

export interface PickOption {
  value: string;
  label: string;
  /** A second, quieter line, also searched. */
  detail?: string;
}

interface PickerProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly PickOption[];
  /** What is being chosen, in a word or two: names the list and the search box. */
  label: string;
  placeholder?: string;
  /** Let a typed value that is not in the list be used. */
  allowCustom?: boolean;
  className?: string;
  /** Only for a picker with no visible label of its own. */
  ariaLabel?: string;
}

export function Picker({ id, value, onChange, options, label, placeholder = 'Choose', allowCustom, className, ariaLabel }: PickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const listId = useId();
  const search = useRef<HTMLInputElement>(null);
  const current = options.find((o) => o.value === value);
  const shown = query.trim() ? options.filter((o) => matches(`${o.label} ${o.detail ?? ''}`, query)) : options;
  const typed = query.trim();
  const custom = allowCustom && typed && !options.some((o) => o.label.toLowerCase() === typed.toLowerCase());
  const choose = (next: string) => {
    onChange(next);
    setOpen(false);
    setQuery('');
  };
  // A long list is searched straight away. A short one is simply shown: bringing the keyboard up would hide it.
  useEffect(() => {
    if (open && options.length > 8) search.current?.focus();
  }, [open, options.length]);

  return (
    <div className={className}>
      <button
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        onClick={() => setOpen(!open)}
        className={cx(CONTROL, 'flex h-12 items-center justify-between gap-2 text-left', open && 'border-ink')}
      >
        <span className={cx('min-w-0 truncate', !current && !value && 'text-ink-soft/70')}>{current?.label ?? (value || placeholder)}</span>
        <ChevronDown className={cx('size-5 shrink-0 text-ink-soft transition-transform duration-100', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div className="mt-1.5 rounded-md border-2 border-ink bg-paper p-2">
          <label className="flex h-11 items-center gap-2 rounded-md bg-wash px-3">
            <Search className="size-4 shrink-0 text-ink-soft" aria-hidden />
            <input
              ref={search}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={allowCustom ? 'Search, or type your own' : 'Search'}
              aria-label={`Search: ${label}`}
              autoComplete="off"
              autoCapitalize="none"
              className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-ink-soft/70"
              onKeyDown={(e) => {
                if (e.key === 'Escape') (e.stopPropagation(), setOpen(false));
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (shown.length === 1) choose(shown[0]!.value);
                else if (custom) choose(typed);
              }}
            />
          </label>
          <ul id={listId} role="listbox" aria-label={label} className="mt-1.5 max-h-56 overflow-y-auto overscroll-contain">
            {shown.map((o) => (
              <li
                key={o.value}
                role="option"
                aria-selected={o.value === value}
                onClick={() => choose(o.value)}
                className={cx('flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 active:bg-wash', o.value === value && 'bg-wash font-semibold')}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{o.label}</span>
                  {o.detail && <span className="block truncate text-sm text-ink-soft">{o.detail}</span>}
                </span>
                {o.value === value && <Check className="size-4 shrink-0" aria-hidden />}
              </li>
            ))}
            {custom && (
              <li role="option" aria-selected={false} onClick={() => choose(typed)} className="flex min-h-11 cursor-pointer items-center rounded-md px-2.5 py-1.5 font-semibold active:bg-wash">
                Use “{typed}”
              </li>
            )}
            {shown.length === 0 && !custom && <li className="px-2.5 py-3 text-sm text-ink-soft">Nothing matches “{typed}”.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

interface SuggestProps {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  suggestions: readonly string[];
  /** What the list holds, for screen readers: "Places". */
  label: string;
  placeholder?: string;
}

/** A text box with its own searchable suggestions. What is typed is always accepted, in the list or not. */
export function SuggestInput({ id, value, onChange, suggestions, label, placeholder }: SuggestProps) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  const typed = value.trim();
  const shown = (typed ? suggestions.filter((s) => matches(s, typed)) : suggestions).slice(0, 40);
  const known = suggestions.some((s) => s.toLowerCase() === typed.toLowerCase());
  return (
    <div>
      <input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(e) => (onChange(e.target.value), setOpen(true))}
        onFocus={() => setOpen(true)}
        // Closing waits a moment, so a tap on a suggestion lands before the list goes.
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => e.key === 'Escape' && open && (e.stopPropagation(), setOpen(false))}
        className={cx(CONTROL, 'h-12 placeholder:text-ink-soft/70', open && 'border-ink')}
      />
      {open && (shown.length > 0 || typed) && !(known && shown.length === 1) && (
        <div className="mt-1.5 rounded-md border-2 border-ink bg-paper p-1.5">
          <ul id={listId} role="listbox" aria-label={label} className="max-h-48 overflow-y-auto overscroll-contain">
            {shown.map((s) => (
              <li
                key={s}
                role="option"
                aria-selected={s.toLowerCase() === typed.toLowerCase()}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => (onChange(s), setOpen(false))}
                className="flex min-h-11 cursor-pointer items-center rounded-md px-2.5 active:bg-wash"
              >
                {s}
              </li>
            ))}
          </ul>
          {typed && !known && (
            <p className="px-2.5 py-2 text-sm text-ink-soft">
              {shown.length === 0 ? 'Not in the list. ' : 'Not the one you mean? '}“{typed}” will be used just as you typed it.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
