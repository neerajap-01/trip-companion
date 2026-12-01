import { Download, Share, SquarePlus, X } from 'lucide-react';
import { useState, useSyncExternalStore } from 'react';
import { DEVICE } from '@/lib/device.ts';
import { installWay, promptInstall } from '@/lib/install.ts';
import { getPref, setPref } from '@/lib/prefs.ts';
import { Button } from '@/ui/Button.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';

/** How to add the app to the Home Screen on an iPhone or iPad, where no button can do it. */
function Steps({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title="Install on this iPhone" description="Apple only allows this from the Share menu. It takes three taps.">
      <ol className="space-y-4">
        <li className="flex items-start gap-3">
          <Share className="mt-0.5 size-6 shrink-0" aria-hidden />
          <span>
            <span className="block font-semibold">1. Tap the Share button</span>
            <span className="block text-sm text-ink-soft">The square with an arrow, at the bottom of Safari (or the top, on an iPad).</span>
          </span>
        </li>
        <li className="flex items-start gap-3">
          <SquarePlus className="mt-0.5 size-6 shrink-0" aria-hidden />
          <span>
            <span className="block font-semibold">2. Choose “Add to Home Screen”</span>
            <span className="block text-sm text-ink-soft">Scroll down the list if you do not see it, then tap “Add”.</span>
          </span>
        </li>
        <li className="flex items-start gap-3">
          <Download className="mt-0.5 size-6 shrink-0" aria-hidden />
          <span>
            <span className="block font-semibold">3. Open Trip Companion from the new icon</span>
            <span className="block text-sm text-ink-soft">The first time, join again there with your invite link: the app on the Home Screen keeps its data apart from Safari.</span>
          </span>
        </li>
      </ol>
    </Sheet>
  );
}

function useInstall() {
  const way = useSyncExternalStore(installWay.subscribe, installWay.get);
  const [steps, setSteps] = useState(false);
  const install = async () => {
    if (way === 'steps') return setSteps(true);
    if (await promptInstall()) toast('Installed. Open it from your home screen.');
  };
  return { way, install, sheet: <Steps open={steps} onClose={() => setSteps(false)} /> };
}

/** A slim bar offering to install the app. Shown until the app is installed or the bar is closed. */
export function InstallBar() {
  const { way, install, sheet } = useInstall();
  const [closed, setClosed] = useState(() => getPref('installBar') === 'closed');
  if (way === 'none' || closed) return sheet;
  return (
    <>
      <div className="mt-3 flex items-center gap-2 rounded-lg border-2 border-line bg-paper py-1.5 pl-3 pr-1">
        <p className="min-w-0 flex-1 text-sm font-semibold">Install as an app</p>
        <Button variant="primary" onClick={() => void install()} icon={<Download className="size-4" aria-hidden />}>
          Install
        </Button>
        <button type="button" onClick={() => (setPref('installBar', 'closed'), setClosed(true))} aria-label="Hide the install offer" className="inline-flex size-10 shrink-0 items-center justify-center text-ink-soft active:text-ink">
          <X className="size-5" aria-hidden />
        </button>
      </div>
      {sheet}
    </>
  );
}

/** The same offer as a row, for the More page and the welcome screen. Not shown once installed. */
export function InstallRow() {
  const { way, install, sheet } = useInstall();
  if (way === 'none') return sheet;
  return (
    <>
      <button type="button" onClick={() => void install()} className="flex min-h-14 w-full items-center gap-3 border-y border-line py-2 text-left active:bg-wash">
        <Download className="size-5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Install as an app</span>
          <span className="block text-sm text-ink-soft">Opens from your home screen like any other app, and keeps its data safer on this {DEVICE}.</span>
        </span>
      </button>
      {sheet}
    </>
  );
}
