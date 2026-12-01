import type { MemberColor } from '@trek/core';
import { Info, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { cx } from './cx.ts';

const MEMBER_BG: Record<MemberColor, string> = {
  ember: 'bg-[var(--m-ember)]',
  glacier: 'bg-[var(--m-glacier)]',
  moss: 'bg-[var(--m-moss)]',
  plum: 'bg-[var(--m-plum)]',
  gold: 'bg-[var(--m-gold)]',
  slate: 'bg-[var(--m-slate)]',
};

export function Avatar({ name, color, size = 'md', dim }: { name: string; color: MemberColor; size?: 'sm' | 'md' | 'lg'; dim?: boolean }) {
  const dims = size === 'sm' ? 'size-7 text-xs' : size === 'lg' ? 'size-14 text-lg' : 'size-10 text-sm';
  return (
    <span
      aria-hidden
      className={cx('inline-flex shrink-0 items-center justify-center rounded-full font-bold text-white', dims, MEMBER_BG[color], dim && 'opacity-35')}
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

type Tone = 'info' | 'warn' | 'danger' | 'ok';
const TONES: Record<Tone, string> = {
  info: 'bg-glacier-wash border-glacier',
  warn: 'bg-amber-wash border-marigold',
  danger: 'bg-danger-wash border-danger',
  ok: 'bg-ok-wash border-ok',
};

/** A short message that needs noticing. The left edge colour says how serious it is. */
export function Notice({ tone = 'info', title, children, action }: { tone?: Tone; title?: string; children?: ReactNode; action?: ReactNode }) {
  const Icon = tone === 'info' || tone === 'ok' ? Info : TriangleAlert;
  return (
    <div role={tone === 'danger' ? 'alert' : 'note'} className={cx('flex gap-3 rounded-md border-l-4 p-3', TONES[tone])}>
      <Icon className={cx('mt-0.5 size-5 shrink-0', tone === 'danger' ? 'text-danger' : 'text-ink')} aria-hidden />
      <div className="min-w-0 flex-1 text-sm">
        {title && <p className="font-bold">{title}</p>}
        {children && <div className={title ? 'mt-0.5' : ''}>{children}</div>}
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  );
}

/** A section with a plain heading. */
export function Section({ title, aside, children, className }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cx('mt-7', className)}>
      {(title || aside) && (
        <div className="mb-2 flex items-baseline justify-between gap-3">
          {title && <h2 className="display text-lg">{title}</h2>}
          {aside && <div className="text-sm text-ink-soft">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** A list where rows are separated by hairlines rather than boxed individually. */
export function List({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cx('divide-y divide-line border-y border-line', className)}>{children}</ul>;
}

interface RowProps {
  leading?: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  trailing?: ReactNode;
  onClick?: () => void;
  /** Accessible name when the row is a button and the title is not plain text. */
  label?: string;
}

export function Row({ leading, title, detail, trailing, onClick, label }: RowProps) {
  const body = (
    <>
      {leading && <span className="flex shrink-0 items-center">{leading}</span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{title}</span>
        {detail && <span className="block truncate text-sm text-ink-soft">{detail}</span>}
      </span>
      {trailing && <span className="shrink-0 text-right">{trailing}</span>}
    </>
  );
  return (
    <li>
      {onClick ? (
        <button type="button" onClick={onClick} aria-label={label} className="flex min-h-14 w-full items-center gap-3 py-2 text-left active:bg-wash">
          {body}
        </button>
      ) : (
        <div className="flex min-h-14 items-center gap-3 py-2">{body}</div>
      )}
    </li>
  );
}

/** What to show when a list has nothing in it yet: say what goes here and offer the way to add it. */
export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="rounded-md border-2 border-dashed border-line px-4 py-6">
      <p className="font-bold">{title}</p>
      {children && <p className="mt-1 text-sm text-ink-soft">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
