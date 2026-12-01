import { Link, type LinkProps } from '@tanstack/react-router';
import { ChevronLeft } from 'lucide-react';
import { MessageSquare } from 'lucide-react';
import { useSyncExternalStore, type ReactNode } from 'react';
import { lastReadChat, useGroup } from '@/features/group/state.ts';
import { useTrip } from '@/lib/trip.tsx';
import { SyncPill } from './SyncPill.tsx';

interface Props {
  title: ReactNode;
  /** Shown instead of the sync pill and SOS, e.g. on the SOS screen itself. */
  right?: ReactNode;
  /** Path to go back to, for screens below a tab. */
  back?: LinkProps['to'];
  children: ReactNode;
}

/** One screen of the app: a slim header with the title, sync status and SOS, then the content. */
export function Screen({ title, right, back, children }: Props) {
  // A saved copy talks to nobody: no sync status and no SOS. The chat stays, to read back.
  const { readOnly } = useTrip();
  return (
    <>
      <header className="sticky top-0 z-20 bg-snow pt-safe">
        <div className="flex h-14 items-center gap-2 px-4 lg:px-8">
          {back && (
            <Link to={back} className="screen-back tap -ml-3 inline-flex items-center justify-center" aria-label="Back">
              <ChevronLeft className="size-6" aria-hidden />
            </Link>
          )}
          <h1 className="display min-w-0 flex-1 truncate text-xl">{title}</h1>
          {right ?? (
            <>
              <ChatButton />
              {!readOnly && <SyncPill />}
              {!readOnly && (
                <Link
                  to="/sos"
                  className="tap inline-flex items-center justify-center rounded-full bg-[#c8102e] px-4 text-sm font-bold text-white active:opacity-85"
                >
                  SOS
                </Link>
              )}
            </>
          )}
        </div>
      </header>
      <main className="screen px-4 pb-[calc(var(--tabbar-h)+var(--safe-bottom)+96px)]">{children}</main>
    </>
  );
}

/** One tap to the group chat from any screen, with a count of messages from the others not read yet. */
function ChatButton() {
  const { me } = useTrip();
  const group = useGroup();
  const readAt = useSyncExternalStore(lastReadChat.subscribe, lastReadChat.get);
  const unread = group?.messages.filter((m) => m.member !== me?.id && m.at > readAt).length ?? 0;
  return (
    <Link to="/talk" className="relative inline-flex size-10 shrink-0 items-center justify-center rounded-full border-2 border-line bg-paper active:bg-wash" aria-label={unread > 0 ? `Group chat, ${unread} new` : 'Group chat'}>
      <MessageSquare className="size-5" aria-hidden />
      {unread > 0 && <span className="tnum absolute -right-1.5 -top-1.5 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-marigold px-1 text-[11px] font-bold text-on-marigold ring-2 ring-snow">{unread > 9 ? '9+' : unread}</span>}
    </Link>
  );
}
