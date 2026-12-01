/**
 * Installing the app from inside the app.
 *
 * Android and desktop browsers (Chrome, Edge, Samsung) announce when a site can be installed and
 * let a button trigger their own install dialog. iPhones and iPads have no such thing: there the
 * only way is Share, then "Add to Home Screen", so the button shows those steps instead.
 * Once the app is installed, or is running as the installed app, there is nothing to offer.
 */
import { createStore } from './prefs.ts';

interface InstallEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** 'prompt' = the browser's own install dialog can be opened; 'steps' = show how (iPhone, iPad); 'none' = nothing to offer. */
export type InstallWay = 'prompt' | 'steps' | 'none';

const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const apple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

let waiting: InstallEvent | null = null;
export const installWay = createStore<InstallWay>(typeof window === 'undefined' || standalone() ? 'none' : apple() ? 'steps' : 'none');

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault(); // keep the browser's own small banner away: the app's button opens the dialog
    waiting = event as InstallEvent;
    if (!standalone()) installWay.set('prompt');
  });
  window.addEventListener('appinstalled', () => {
    waiting = null;
    installWay.set('none');
  });
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.('change', () => standalone() && installWay.set('none'));
}

/** Open the browser's install dialog. True if the person went ahead. */
export async function promptInstall(): Promise<boolean> {
  const event = waiting;
  if (!event) return false;
  await event.prompt();
  const { outcome } = await event.userChoice;
  // A dialog can be used once; the browser offers a new one later if it was turned down.
  waiting = null;
  installWay.set('none');
  return outcome === 'accepted';
}
