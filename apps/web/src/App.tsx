import { createRootRoute, createRoute, createRouter, Outlet, RouterProvider, useNavigate, useRouterState } from '@tanstack/react-router';
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { mapFullscreen } from '@/features/map/state.ts';
import { TripProvider, useTrip, useTripLoad } from '@/lib/trip.tsx';
import { isUrgent, useAlerts } from '@/features/group/alerts.ts';
import { Editors } from '@/features/Editors.tsx';
import { Money } from '@/routes/Money.tsx';
import { More } from '@/routes/More.tsx';
import { Lists } from '@/routes/Lists.tsx';
import { Plan } from '@/routes/Plan.tsx';
import { Ready } from '@/routes/Ready.tsx';
import { Sos } from '@/routes/Sos.tsx';
import { Card } from './routes/Card.tsx';
import { Walkie } from './routes/Walkie.tsx';
import { Nearby } from './routes/Nearby.tsx';
import { Storage } from './routes/Storage.tsx';
import { Owner } from './routes/Owner.tsx';
import { Settings } from './routes/Settings.tsx';
import { Permissions } from './routes/Permissions.tsx';
import { RecordingPill } from './features/map/RecordingPill.tsx';
import { Pocket } from './features/Pocket.tsx';
import { LocalNotifier } from './features/group/LocalNotifier.tsx';
import { PinSheets } from './features/PinSheet.tsx';
import { autoLink } from './lib/nearby.ts';
import { Talk } from '@/routes/Talk.tsx';
import { Today } from '@/routes/Today.tsx';
import { sharingLocation, useLocationSharing, useHeartbeat } from '@/features/group/state.ts';
import { AlertInbox } from '@/features/group/AlertInbox.tsx';
import { VoiceInbox } from '@/features/group/VoiceInbox.tsx';
import { Tour, tourSeen } from '@/routes/Tour.tsx';
import { AddButton } from '@/features/AddMenu.tsx';
import { Archive } from 'lucide-react';
import { onRefused } from '@/lib/store.ts';
import { toast } from '@/ui/Toast.tsx';
import { NudgeInbox } from '@/features/group/NudgeInbox.tsx';
import { OffRouteBar } from '@/features/map/OffRouteBar.tsx';
import { useOffRouteWatch } from '@/features/map/offroute.ts';
import { useDirections } from '@/features/map/directions.ts';
import { useTrackContinuity } from '@/features/map/tracking.ts';
import { DownloadPill } from '@/features/map/DownloadPill.tsx';
import { resumeDownloadsFor } from '@/lib/downloads.ts';
import { useDocCopies } from '@/lib/docCopies.ts';
import { shareIntoPlan } from '@/features/itinerary/paste.ts';
import { GettingTrip, JoinFromLink, RemovedFromTrip, Welcome, WhoAreYou } from '@/routes/Onboarding.tsx';
import { MapScreen } from '@/routes/Map.tsx';
import { MoreNav, SideNav, TabBar } from '@/ui/TabBar.tsx';
import { isMorePage } from '@/lib/sections.ts';
import { Toaster } from '@/ui/Toast.tsx';
import { PullToReload } from '@/ui/PullToReload.tsx';
import { Screen } from '@/ui/Screen.tsx';

function Root() {
  const load = useTripLoad();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const navigate = useNavigate();
  const fullscreen = useSyncExternalStore(mapFullscreen.subscribe, mapFullscreen.get);
  const [toured, setToured] = useState(false);

  // Wide screens: note on <html> whether the More sub-menu is showing, and whether the page area that
  // is left (the screen minus the navigation columns) has room for side-by-side layouts.
  const inApp = load.status === 'ready' && !!load.value.me && path !== '/join' && path !== '/start' && path !== '/add-trip';
  useLayoutEffect(() => {
    const root = document.documentElement;
    const measure = () => {
      const rem = parseFloat(getComputedStyle(root).fontSize) || 16;
      const wide = inApp && window.innerWidth >= 1024;
      const sub = wide && isMorePage(path);
      root.classList.toggle('sub-nav', sub);
      root.classList.toggle('cols', wide && window.innerWidth - (15 + (sub ? 17 : 0)) * rem >= 56 * rem);
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [path, inApp]);

  // An invite link opened in the browser wins over whatever is already on the phone.
  if (path === '/join') return <JoinFromLink onDone={() => void navigate({ to: '/', replace: true })} />;
  if (path === '/add-trip') return <Welcome adding={{ onDone: () => location.assign('/'), onCancel: () => void navigate({ to: '/more', replace: true }) }} />;
  if (load.status === 'loading') return <div className="min-h-dvh bg-snow" />;
  if (load.status === 'none') return <Welcome />;
  if (load.status === 'syncing') return <GettingTrip row={load.row} />;
  const { value } = load;
  if (!value.me) return <WhoAreYou tripId={value.tripId} tripName={value.trip.name} members={value.members} removed={value.allMembers.filter((m) => m.removed)} saved={value.readOnly} />;
  // The owner took this person out of the trip: say so, and offer only to leave it.
  if (value.me.removed && !value.readOnly) return <RemovedFromTrip tripId={value.tripId} tripName={value.trip.name} />;

  // First time on this phone: the setup guide comes before anything else. It can be reopened at /start.
  // (Not for a saved copy: there is nothing to set up.)
  if (!value.readOnly && (path === '/start' || (!toured && !tourSeen(value.tripId)))) {
    return (
      <TripProvider value={value}>
        <Tour
          onFinish={() => {
            setToured(true);
            void navigate({ to: '/', replace: true });
          }}
        />
        <Editors />
        <Toaster />
      </TripProvider>
    );
  }

  return (
    <TripProvider value={value}>
      <div className="min-h-dvh pl-[var(--nav-w)]">
        <div className="page-col">
          <PullToReload />
          <Outlet />
        </div>
      </div>
      <SideNav />
      <MoreNav />
      {!(fullscreen && path === '/map') && <TabBar />}
      {!value.readOnly && path !== '/sos' && path !== '/map' && path !== '/talk' && path !== '/owner' && <AddButton />}
      <Editors />
      <Toaster />
      {/* A saved copy is only looked at: no walkie-talkie, no links to other phones, no notifications. */}
      {value.readOnly ? <SavedCopyBar name={value.trip.name} /> : <GroupServices />}
    </TripProvider>
  );
}

/** On every screen of a saved copy: what it is, and that nothing in it can be changed. Says so again if someone tries. */
function SavedCopyBar({ name }: { name: string }) {
  useEffect(() => onRefused(() => toast('This is a saved copy of a finished trip. Nothing in it can be changed.')), []);
  return (
    // A thin strip resting on the bottom bar: always in sight, never over a title or a button.
    <p className="pointer-events-none fixed bottom-[calc(var(--tabbar-h)+var(--safe-bottom))] left-[var(--nav-w)] right-0 z-30 flex h-6 items-center justify-center gap-1.5 border-t border-ink/20 bg-amber-wash text-xs font-bold" role="status">
      <Archive className="size-3.5 shrink-0" aria-hidden />
      <span aria-hidden>Saved copy · View only</span>
      <span className="sr-only">Saved copy of {name}. View only</span>
    </p>
  );
}

/** Background group features that run whenever the app is open inside a trip. */
function GroupServices() {
  const sharing = useSyncExternalStore(sharingLocation.subscribe, sharingLocation.get);
  const { me, tripId } = useTrip();
  // While this person's call for help is open, their position is shared whatever the usual setting, so the others can follow them.
  const calling = useAlerts().some((a) => a.member === me?.id && !a.resolvedAt && !a.cancelled && isUrgent(a.kind));
  useLocationSharing(sharing || calling);
  // "I am here" for the group every so often, with the battery level where the phone gives it.
  useHeartbeat();
  // Phones of this trip that are online link to each other directly as well, ready for when the internet goes.
  const myId = me?.id;
  useEffect(() => (myId ? autoLink(tripId, myId) : undefined), [tripId, myId]);
  // A map download cut short when the app was last closed carries on now.
  const tripKey = useTrip().row.key;
  useEffect(() => resumeDownloadsFor(tripId, tripKey), [tripId, tripKey]);
  // The group's shared documents (permits, boarding passes) come to this phone by themselves, ready for no signal.
  useDocCopies(tripId);
  // A wrong turn is noticed on any screen, not only the map.
  useOffRouteWatch();
  useDirections();
  useTrackContinuity();
  return (
    <>
      <VoiceInbox />
      <AlertInbox />
      <RecordingPill />
      <Pocket />
      <LocalNotifier />
      <NudgeInbox />
      <OffRouteBar />
      <DownloadPill />
      <PinSheets />
    </>
  );
}

/**
 * Where another app's Share menu lands (Android, with this app installed): what was shared becomes
 * a note in the plan, opened ready to check and to choose a day for.
 */
function Shared() {
  const navigate = useNavigate();
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const shared = { title: params.get('title') ?? '', text: params.get('text') ?? '', url: params.get('url') ?? '' };
    void navigate({ to: '/plan', replace: true }).then(() => (shared.title || shared.text || shared.url) && shareIntoPlan(shared));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return null;
}

/**
 * A screen that only makes sense in a live trip (the walkie-talkie, linking phones, calling for help,
 * getting ready for no signal). A saved copy shows one line instead. The ways in are hidden there too.
 */
const liveOnly = (Live: () => React.ReactNode) =>
  function LiveOnly() {
    const { readOnly } = useTrip();
    if (!readOnly) return <Live />;
    return (
      <Screen title="Saved copy" back="/more">
        <p className="mt-4 text-ink-soft">Not available in a saved copy. It is for looking back at the trip.</p>
      </Screen>
    );
  };

const rootRoute = createRootRoute({ component: Root });
const route = <P extends string>(path: P, component: () => React.ReactNode) => createRoute({ getParentRoute: () => rootRoute, path, component });

const routeTree = rootRoute.addChildren([
  route('/', Today),
  route('/plan', Plan),
  route('/map', MapScreen),
  route('/money', Money),
  route('/more', More),
  route('/sos', liveOnly(Sos)),
  route('/lists', Lists),
  route('/ready', liveOnly(Ready)),
  route('/join', () => null),
  route('/start', liveOnly(() => null)),
  route('/add-trip', () => null),
  route('/talk', Talk),
  route('/card', Card),
  route('/walkie', liveOnly(Walkie)),
  route('/nearby', liveOnly(Nearby)),
  route('/storage', Storage),
  route('/owner', Owner),
  route('/settings', Settings),
  route('/permissions', Permissions),
  route('/share', Shared),
]);

const router = createRouter({ routeTree, scrollRestoration: true, defaultPendingMinMs: 0, defaultViewTransition: true });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

export function App() {
  return <RouterProvider router={router} />;
}
