import { Copy, ExternalLink, Map as MapIcon, Navigation, Share2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Sheet } from './Sheet.tsx';
import { toast } from './Toast.tsx';

const at = (lat: number, lon: number) => `${lat.toFixed(5)},${lon.toFixed(5)}`;
const ROW = 'flex min-h-14 w-full items-center gap-3 rounded-md border-2 border-line bg-paper px-3 text-left font-semibold active:bg-wash';

/**
 * Hands a position to another map app. Android has its own "open with" list, so there it is a plain
 * link. An iPhone has no such list (a map link always opens Apple Maps), so there the choice is
 * offered here: Apple Maps, Google Maps, or the share sheet for any other app.
 */
export function OtherApps({ lat, lon, label, className, children }: { lat: number; lon: number; label: string; className?: string; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const content = children ?? (
    <>
      <ExternalLink className="size-4" aria-hidden /> Other apps
    </>
  );
  if (/Android/i.test(ua)) {
    return (
      <a href={`geo:${at(lat, lon)}?q=${at(lat, lon)}(${encodeURIComponent(label)})`} className={className}>
        {content}
      </a>
    );
  }
  const apple = /iPhone|iPad|Macintosh/i.test(ua);
  const google = `https://www.google.com/maps/search/?api=1&query=${at(lat, lon)}`;
  const text = `${label}: ${at(lat, lon)}`;

  async function share() {
    try {
      if (navigator.share) await navigator.share({ title: label, text, url: google });
      else {
        await navigator.clipboard.writeText(`${text} ${google}`);
        toast('Position copied');
      }
    } catch {
      /* closed without sharing */
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(at(lat, lon));
      toast('Coordinates copied');
    } catch {
      toast('Could not copy');
    }
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        {content}
      </button>
      <Sheet open={open} onOpenChange={setOpen} title="Open this position in" description={`${label}, ${at(lat, lon).replace(',', ', ')}`}>
        <div className="flex flex-col gap-2">
          {apple && (
            <a href={`https://maps.apple.com/?ll=${at(lat, lon)}&q=${encodeURIComponent(label)}`} target="_blank" rel="noreferrer" className={ROW} onClick={() => setOpen(false)}>
              <MapIcon className="size-5 shrink-0" aria-hidden /> Apple Maps
            </a>
          )}
          <a href={google} target="_blank" rel="noreferrer" className={ROW} onClick={() => setOpen(false)}>
            <Navigation className="size-5 shrink-0" aria-hidden /> Google Maps
          </a>
          <button type="button" className={ROW} onClick={() => void share()}>
            <Share2 className="size-5 shrink-0" aria-hidden /> Another app
          </button>
          <button type="button" className={ROW} onClick={() => void copy()}>
            <Copy className="size-5 shrink-0" aria-hidden /> Copy the coordinates
          </button>
        </div>
      </Sheet>
    </>
  );
}
