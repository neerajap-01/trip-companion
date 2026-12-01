import { useNavigate } from '@tanstack/react-router';
import { Route } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';
import { toast } from '@/ui/Toast.tsx';
import { offRouteSaid, roughly, showWayBack } from './offroute.ts';

/** How long the bar stays up by itself. The map keeps saying it for as long as it is true. */
const SHOWN_MS = 15_000;

/**
 * Mounted once. When this phone has left the route, a bar across the top says so on whatever screen
 * is open; tapping it opens the map on the way back. Coming back onto the route is a small confirmation.
 */
export function OffRouteBar() {
  const said = useSyncExternalStore(offRouteSaid.subscribe, offRouteSaid.get);
  const navigate = useNavigate();
  useEffect(() => {
    if (!said) return;
    if (said.kind === 'back') {
      toast('Back on the route');
      return offRouteSaid.set(null);
    }
    const timer = setTimeout(() => offRouteSaid.set((now) => (now?.at === said.at ? null : now)), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [said]);
  if (!said || said.kind === 'back') return null;
  return (
    <button
      type="button"
      role="alert"
      onClick={() => (showWayBack.set(true), offRouteSaid.set(null), void navigate({ to: '/map' }))}
      className="fixed inset-x-0 top-0 z-[70] flex items-center justify-center gap-2 bg-marigold px-4 pb-3 pt-[calc(var(--safe-top)+12px)] text-center font-bold text-on-marigold"
    >
      <Route className="size-5 shrink-0" aria-hidden />
      {said.kind === 'left' ? `You have left the route (${roughly(said.distanceM)} away).` : `Still off the route, now ${roughly(said.distanceM)} away.`} Tap for the way back.
    </button>
  );
}
