import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './cx.ts';

interface TabsProps<T extends string> {
  /** Shared by the tabs and their panels, so each panel is tied to its tab. */
  id: string;
  /** What the tabs are, for screen readers. */
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: ReactNode }[];
}

/**
 * Tabs: a row of section names with a line under the one being shown. Left and right arrows move
 * between them, Home and End jump to the first and last. Put each section in a <TabPanel>.
 */
export function Tabs<T extends string>({ id, label, value, onChange, options }: TabsProps<T>) {
  const list = useRef<HTMLDivElement>(null);
  const index = Math.max(0, options.findIndex((o) => o.value === value));

  function onKeyDown(e: KeyboardEvent) {
    const last = options.length - 1;
    const next = e.key === 'ArrowRight' ? (index === last ? 0 : index + 1) : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(options[next]!.value);
    list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }

  return (
    <div ref={list} role="tablist" aria-label={label} onKeyDown={onKeyDown} className="relative flex border-b border-line">
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            id={`${id}-tab-${option.value}`}
            aria-selected={selected}
            aria-controls={`${id}-panel-${option.value}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(option.value)}
            className={cx('h-12 min-w-0 flex-1 truncate px-1 text-sm transition-colors duration-100', selected ? 'font-bold text-ink' : 'font-semibold text-ink-soft active:text-ink')}
          >
            {option.label}
          </button>
        );
      })}
      {/* One line that slides under the chosen tab. */}
      <span
        aria-hidden
        className="pointer-events-none absolute -bottom-px left-0 h-[3px] rounded-t-sm bg-ink transition-transform duration-200 ease-[var(--ease-out-quint)]"
        style={{ width: `${100 / options.length}%`, transform: `translateX(${index * 100}%)` }}
      />
    </div>
  );
}

/** The section that belongs to one tab. Only the chosen tab's panel is drawn. */
export function TabPanel({ id, value, active, children, className }: { id: string; value: string; active: boolean; children: ReactNode; className?: string }) {
  if (!active) return null;
  return (
    <div role="tabpanel" id={`${id}-panel-${value}`} aria-labelledby={`${id}-tab-${value}`} className={className}>
      {children}
    </div>
  );
}
