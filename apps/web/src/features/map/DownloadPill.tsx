import { Link, useRouterState } from '@tanstack/react-router';
import { Download } from 'lucide-react';
import { useDownloads } from '@/lib/downloads.ts';

/** On every screen while a map is downloading: it is still going, how far along, and one tap back to the list. */
export function DownloadPill() {
  const all = Object.values(useDownloads()).filter((d) => d.active);
  const path = useRouterState({ select: (s) => s.location.pathname });
  if (all.length === 0 || path === '/storage' || path === '/start' || path === '/talk') return null;
  const received = all.reduce((sum, d) => sum + d.received, 0);
  const total = all.reduce((sum, d) => sum + d.total, 0);
  const percent = total > 0 ? Math.round((received / total) * 100) : 0;
  return (
    <Link to="/storage" className="fixed bottom-[calc(var(--tabbar-h)+var(--safe-bottom)+10px)] left-[calc(var(--nav-w)+16px)] z-30 flex h-9 items-center gap-2 whitespace-nowrap rounded-full border-2 border-ink bg-snow px-3 text-sm font-semibold" role="status" aria-label={`Downloading ${all.length === 1 ? all[0]!.title : `${all.length} maps`}, ${percent}%. Keep the app open. Tap to see.`}>
      <Download className="size-4 shrink-0" aria-hidden />
      <span className="tnum">Map {percent}%</span>
      <span className="text-ink-soft">keep the app open</span>
    </Link>
  );
}
