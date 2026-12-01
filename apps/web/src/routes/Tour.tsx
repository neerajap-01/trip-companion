import { WideFrame } from '@/ui/WideFrame.tsx';
import { DEVICE } from '@/lib/device.ts';
import { CalendarDays, Check, Ellipsis, Map as MapIcon, Plus, Sun, Wallet } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { openEditor } from '@/features/editors.ts';
import { inviteLink } from '@/lib/join.ts';
import { getPref, setPref } from '@/lib/prefs.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { cx } from '@/ui/cx.ts';
import { MapsList } from '@/features/map/MapsList.tsx';

export const tourSeen = (tripId: string) => getPref(`toured.${tripId}`) === 'yes';
export const markTourSeen = (tripId: string) => setPref(`toured.${tripId}`, 'yes');

const isInstalled = () => matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent);

function Done({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-2 font-semibold text-ok">
      <Check className="size-5" aria-hidden />
      {children}
    </p>
  );
}

/**
 * The first-run guide: what the app is for, then the four things worth doing while there is still Wi-Fi.
 * Every step can be skipped and the guide can be reopened from More.
 */
export function Tour({ onFinish }: { onFinish: () => void }) {
  const { trip, me, row, members, tripId } = useTrip();
  const [step, setStep] = useState(0);
  const [installed, setInstalled] = useState(isInstalled);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const check = () => setInstalled(isInstalled());
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, []);
  const profileItems = [
    { label: 'Blood group', value: me?.bloodGroup ?? '' },
    { label: 'Your phone', value: me?.phone ?? '' },
    { label: 'Someone to call at home', value: [me?.emergencyName, me?.emergencyPhone].filter(Boolean).join(', ') },
    { label: 'Medical notes', value: me?.medical ?? '' },
    { label: 'Travel insurance', value: [me?.insurer, me?.policyNo].filter(Boolean).join(', ') },
  ];
  const profileDone = !!me?.bloodGroup && !!me.emergencyPhone;
  const link = inviteLink(row);

  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: trip.name, text: `Join ${trip.name} on Trip Companion`, url: link });
      else {
        await navigator.clipboard.writeText(link);
        setCopied(true);
      }
    } catch {
      /* dismissed */
    }
  }

  const steps: { title: string; body: ReactNode }[] = [
    {
      title: `Welcome to ${trip.name}`,
      body: (
        <>
          <p>This is one shared space for the three things that get messy on a trip: the plan, the money, and looking after each other.</p>
          <p className="mt-3">
            <span className="font-bold">It is built for places with no signal.</span> Everything you type is saved on this {DEVICE} at once. Whenever any connection appears, it quietly swaps changes with the others, and nobody's entries are lost or overwritten.
          </p>
          <p className="mt-3 text-ink-soft">The next few steps take about five minutes and are best done on Wi-Fi, before you travel.</p>
        </>
      ),
    },
    {
      title: 'Put it on your Home Screen',
      body: installed ? (
        <Done>You are using the installed app.</Done>
      ) : (
        <>
          <p>Installed, it opens like any other app and the {DEVICE} keeps its data safe. Left as a browser tab, the {DEVICE} may clear it after a week unused.</p>
          <ol className="mt-3 list-decimal space-y-2 pl-5">
            {isIos() ? (
              <>
                <li>In Safari, tap the Share button (the square with an arrow).</li>
                <li>Choose "Add to Home Screen".</li>
                <li>Open the app from the new icon, then join again by pasting the invite link there. The icon keeps its own separate data.</li>
              </>
            ) : (
              <>
                <li>Open the browser menu (the three dots).</li>
                <li>Choose "Install app" or "Add to Home screen".</li>
                <li>Open it from the new icon.</li>
              </>
            )}
          </ol>
        </>
      ),
    },
    {
      title: 'Your emergency details',
      body: (
        <>
          <p>Your blood group, any medical notes, someone to call at home and your travel insurance. The others can read these out to a doctor or a rescue team if you cannot.</p>
          {/* Each important detail shows as saved or still missing, so a half-filled form is visible as such. */}
          <ul className="mt-4 divide-y divide-line border-y border-line">
            {profileItems.map((item) => (
              <li key={item.label} className="flex items-center gap-3 py-2.5">
                {item.value ? <Check className="size-5 shrink-0 text-ok" aria-hidden /> : <span className="size-5 shrink-0 rounded-full border-2 border-line" aria-hidden />}
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{item.label}</span>
                  <span className="block truncate text-sm text-ink-soft">{item.value || 'Not added yet'}</span>
                </span>
              </li>
            ))}
          </ul>
          {me && (
            <div className="mt-4">
              <Button variant={profileDone ? 'quiet' : 'primary'} onClick={() => openEditor({ kind: 'profile', memberId: me.id })}>
                {profileItems.every((i) => !i.value) ? 'Add my details' : profileDone ? 'Edit my details' : 'Add the missing details'}
              </Button>
            </div>
          )}
        </>
      ),
    },
    {
      title: 'The offline map',
      body: (
        <>
          <p>One download puts Kathmandu, Pokhara and the whole trail on this {DEVICE}. After that the map, the route and your GPS position work with no signal.</p>
          <p className="mt-2 text-sm text-ink-soft">Start with the Annapurna trek map. The others are optional: all of Nepal for the road, and cities for the airports and the days either side. You can also do this later from the Map tab.</p>
          <div className="mt-4">
            <MapsList />
          </div>
        </>
      ),
    },
    {
      title: 'Money, without the arguments',
      body: (
        <>
          <p>Add each cost as it happens, in Nepali or Indian rupees. The app converts it, splits it, and always knows who owes whom, in the fewest payments.</p>
          <p className="mt-3">A budget is optional. Set one and you get a running pace, plus how much cash to carry for the days on foot.</p>
          <div className="mt-4">{trip.budgetPerPerson > 0 || trip.trailDaily > 0 ? <Done>A budget is set.</Done> : <Button onClick={() => openEditor({ kind: 'budget' })}>Set a budget</Button>}</div>
        </>
      ),
    },
    {
      title: 'Bring the others in',
      body: (
        <>
          <p>
            {members.length > 1 ? `${members.length} of you are in so far. ` : 'You are the first one here. '}
            Anyone with the invite link can see and change everything in the trip, so share it only in your group.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => void share()}>
              Share the invite link
            </Button>
          </div>
          {copied && <p className="mt-2 text-sm font-semibold text-ok">Link copied.</p>}
          <p className="mt-3 text-sm text-ink-soft">The link and a QR code are always under More, then Invite someone.</p>
        </>
      ),
    },
    {
      title: 'Finding your way around',
      body: (
        <ul className="space-y-3">
          {[
            { icon: Sun, name: 'Today', text: "The day's walk, daylight left, the weather, how everyone is, and today's spending." },
            { icon: CalendarDays, name: 'Plan', text: 'Every day of the trip. Add, move or change anything, even offline.' },
            { icon: MapIcon, name: 'Map', text: 'The offline map with your position, the trail, water points and health posts.' },
            { icon: Wallet, name: 'Money', text: 'Expenses, balances, the kitty and the budget.' },
            { icon: Ellipsis, name: 'More', text: `Lists, the invite link, backup, and a check that this ${DEVICE} is ready for no signal.` },
            { icon: Plus, name: 'The plus button', text: 'Adds an expense, a check-in or a stop from anywhere.' },
          ].map(({ icon: Icon, name, text }) => (
            <li key={name} className="flex gap-3">
              <Icon className="mt-0.5 size-6 shrink-0" aria-hidden />
              <span>
                <span className="font-bold">{name}.</span> {text}
              </span>
            </li>
          ))}
          <li className="flex gap-3">
            <span className="mt-0.5 inline-flex h-6 shrink-0 items-center rounded-full bg-[#c8102e] px-2 text-xs font-bold text-white">SOS</span>
            <span>
              <span className="font-bold">Always in the corner.</span> Emergency numbers, everyone's blood group and contacts, and your GPS position to read out.
            </span>
          </li>
        </ul>
      ),
    },
  ];

  const last = step === steps.length - 1;
  const current = steps[step]!;
  const finish = () => {
    markTourSeen(tripId);
    onFinish();
  };

  return (
    <WideFrame>
    <main className="mx-auto flex min-h-dvh w-full max-w-[30rem] flex-col px-5 pb-[max(20px,var(--safe-bottom))] pt-[calc(var(--safe-top)+20px)] lg:min-h-[40rem] lg:max-w-[36rem] lg:py-12">
      <div className="flex items-center gap-3">
        <ol className="flex flex-1 gap-1.5" aria-label={`Step ${step + 1} of ${steps.length}`}>
          {steps.map((s, i) => (
            <li key={s.title} className={cx('h-1.5 flex-1 rounded-full transition-colors duration-200', i <= step ? 'bg-ink' : 'bg-line')} />
          ))}
        </ol>
        {!last && (
          <button type="button" onClick={finish} className="min-h-11 text-sm font-semibold text-ink-soft underline decoration-line decoration-2 underline-offset-4">
            Skip
          </button>
        )}
      </div>

      <div key={step} className="mt-8 flex-1 [animation:rise-in_260ms_var(--ease-out-quint)_both]">
        <p className="text-sm text-ink-soft">
          Step {step + 1} of {steps.length}
        </p>
        <h1 className="display mt-1 text-2xl">{current.title}</h1>
        <div className="mt-4">{current.body}</div>
      </div>

      {last && (
        <div className="mb-3">
          <Notice tone="info">You can reopen this guide any time from More, and "Ready for no signal?" there checks this {DEVICE} before you leave Wi-Fi.</Notice>
        </div>
      )}
      <div className="mt-4 grid grid-cols-[auto_1fr] gap-2">
        <Button onClick={() => setStep((s) => Math.max(0, s - 1))} disabled={step === 0}>
          Back
        </Button>
        <Button variant="primary" size="lg" onClick={() => (last ? finish() : setStep((s) => s + 1))}>
          {last ? 'Start using the app' : 'Next'}
        </Button>
      </div>
    </main>
    </WideFrame>
  );
}
