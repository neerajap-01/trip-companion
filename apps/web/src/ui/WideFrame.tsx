import type { ReactNode } from 'react';

/**
 * The screens before the app proper (welcome, joining, the setup guide). On a phone: just the
 * content. On a wide screen: a panel saying what this is on the left, the content on the right.
 */
export function WideFrame({ children }: { children: ReactNode }) {
  return (
    <div className="lg:grid lg:min-h-dvh lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      <aside className="hidden flex-col justify-between bg-ink p-12 text-snow lg:flex" aria-hidden>
        <p className="display text-xl">[ ▲ ] Trip Companion</p>
        <div>
          <p className="display text-3xl">The plan, the money and each other.</p>
          <p className="mt-4 max-w-[26rem] opacity-75">One place for the whole group. It keeps working when the signal does not.</p>
        </div>
        <p className="text-sm opacity-60">Plan · Map · Money · Chat · Emergency</p>
      </aside>
      <div className="lg:flex lg:items-center lg:justify-center">{children}</div>
    </div>
  );
}
