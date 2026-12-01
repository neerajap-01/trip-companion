import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from './cx.ts';

type Variant = 'primary' | 'ink' | 'quiet' | 'danger' | 'ghost';

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-marigold text-on-marigold active:bg-marigold-press',
  ink: 'bg-ink text-snow active:opacity-85',
  quiet: 'bg-wash text-ink active:bg-line',
  danger: 'bg-[#c8102e] text-white active:opacity-85',
  ghost: 'text-ink underline decoration-line decoration-2 underline-offset-4 active:decoration-ink',
};

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  /** 'lg' is the main action of a screen or sheet. */
  size?: 'md' | 'lg';
  block?: boolean;
  icon?: ReactNode;
}

export function Button({ variant = 'quiet', size = 'md', block, icon, className, children, type = 'button', ...rest }: Props) {
  return (
    <button
      type={type}
      className={cx(
        'tap inline-flex select-none items-center justify-center gap-2 rounded-md font-semibold transition-transform duration-100 active:scale-[0.98] disabled:opacity-40 disabled:active:scale-100',
        size === 'lg' ? 'h-14 px-6 text-base' : 'h-12 px-4 text-sm',
        block && 'w-full',
        VARIANTS[variant],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  );
}
