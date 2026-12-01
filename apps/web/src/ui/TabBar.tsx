import { Link, useRouterState } from '@tanstack/react-router';
import { CalendarDays, Ellipsis, Map, Plus, Sun, Wallet } from 'lucide-react';
import { openEditor } from '@/features/editors.ts';
import { isMorePage, LIVE_ONLY, MORE_PAGES } from '@/lib/sections.ts';
import { useTrip } from '@/lib/trip.tsx';
import { cx } from './cx.ts';

const TABS = [
  { to: '/', label: 'Today', icon: Sun },
  { to: '/plan', label: 'Plan', icon: CalendarDays },
  { to: '/map', label: 'Map', icon: Map },
  { to: '/money', label: 'Money', icon: Wallet },
  { to: '/more', label: 'More', icon: Ellipsis },
] as const;

function useActive(wide = false) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  return (to: string) => (to === '/' ? path === '/' : to === '/more' && wide ? isMorePage(path) : path.startsWith(to));
}

/** Phones and tablets: the five places along the bottom, in thumb reach. */
export function TabBar() {
  const isActive = useActive();
  const index = TABS.findIndex((t) => isActive(t.to));
  return (
    <nav aria-label="Main" className="vt-tabbar fixed inset-x-0 bottom-0 z-30 border-t border-line bg-paper pb-safe lg:hidden">
      <div className="page-col relative">
        {/* The painted trail blaze: one bar that slides to wherever you are. */}
        <span className="pointer-events-none absolute left-0 top-0 flex w-1/5 justify-center transition-transform duration-200 ease-[var(--ease-out-quint)]" style={{ transform: `translateX(${Math.max(0, index) * 100}%)`, opacity: index < 0 ? 0 : 1 }} aria-hidden>
          <span className="h-1 w-8 rounded-b-sm bg-marigold" />
        </span>
        <ul className="flex h-[var(--tabbar-h)]">
          {TABS.map(({ to, label, icon: Icon }) => {
            const active = isActive(to);
            return (
              <li key={to} className="flex-1">
                <Link to={to} aria-current={active ? 'page' : undefined} className={cx('relative flex h-full flex-col items-center justify-center gap-0.5 text-xs font-bold', active ? 'text-ink' : 'text-ink-soft')}>
                  <Icon className="size-6" strokeWidth={active ? 2.4 : 1.9} aria-hidden />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}

/** Laptops and larger: the same five places down the left side, with the "add" button at the top. */
export function SideNav() {
  const isActive = useActive(true);
  const { trip, readOnly } = useTrip();
  return (
    <nav aria-label="Main" className="fixed inset-y-0 left-0 z-30 hidden w-[var(--rail-w)] flex-col border-r border-line bg-paper px-3 py-5 lg:flex">
      <p className="display line-clamp-2 px-3 text-xl">{trip.name}</p>
      <p className="px-3 text-xs text-ink-soft">Trip Companion</p>
      {readOnly ? (
        <div className="mb-4 mt-5" />
      ) : (
        <button type="button" onClick={() => openEditor({ kind: 'add' })} className="mx-1 mb-4 mt-5 flex h-11 items-center justify-center gap-2 rounded-md bg-marigold text-sm font-bold text-on-marigold hover:bg-marigold-press">
          <Plus className="size-5" strokeWidth={2.6} aria-hidden />
          Add or start
        </button>
      )}
      <ul className="flex flex-col gap-1">
        {TABS.map(({ to, label, icon: Icon }) => {
          const active = isActive(to);
          return (
            <li key={to}>
              <Link to={to} aria-current={active ? 'page' : undefined} className={cx('relative flex h-12 items-center gap-3 rounded-md px-3 font-bold hover:bg-wash', active ? 'bg-wash text-ink' : 'text-ink-soft')}>
                {active && <span className="absolute inset-y-2.5 left-0 w-1 rounded-r-sm bg-marigold" aria-hidden />}
                <Icon className="size-6" strokeWidth={active ? 2.4 : 1.9} aria-hidden />
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Wide screens, under "More": its pages listed in a second column. The chosen one opens to the right. */
export function MoreNav() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const { readOnly } = useTrip();
  if (!isMorePage(path)) return null;
  // A saved copy leaves out the pages that talk to the others or prepare for the trip.
  const pages = readOnly ? MORE_PAGES.filter((page) => !LIVE_ONLY.includes(page.to)) : MORE_PAGES;
  return (
    <nav aria-label="More" className="fixed inset-y-0 left-[var(--rail-w)] z-[46] hidden w-[var(--sub-w)] flex-col overflow-y-auto border-r border-line bg-snow px-3 py-5 lg:flex">
      <h2 className="display px-3 text-xl">More</h2>
      <ul className="mt-4 flex flex-col gap-0.5">
        {pages.map((page) => {
          const active = page.to === path;
          return (
            <li key={page.to}>
              <Link to={page.to} aria-current={active ? 'page' : undefined} className={cx('block rounded-md px-3 py-2 hover:bg-wash', active && 'bg-wash')}>
                <span className={cx('block font-semibold leading-snug', !active && 'text-ink')}>{page.title}</span>
                <span className="block text-sm leading-snug text-ink-soft">{page.detail}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
