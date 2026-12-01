import type { Stop, StopLink } from '@trek/core';
import { Link2, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { DEVICE } from '@/lib/device.ts';
import { getFile } from '@/lib/files.ts';
import { siteOf } from '@/lib/links.ts';
import { useTrip } from '@/lib/trip.tsx';
import { cx } from '@/ui/cx.ts';

const PIECE = /(https?:\/\/[^\s<>"')\]]+|\+?\d[\d\s-]{7,}\d)/g;

/**
 * Notes as written, with the web addresses and phone numbers in them made tappable. Someone who
 * photographs or types a number on the trail should be able to call it from the plan.
 */
export function RichText({ text, className }: { text: string; className?: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(PIECE)) {
    const found = match[0];
    const at = match.index ?? 0;
    if (at > last) parts.push(text.slice(last, at));
    if (/^https?:/i.test(found)) {
      const url = found.replace(/[.,;:!?]+$/, '');
      parts.push(
        <a key={at} href={url} target="_blank" rel="noreferrer noopener" className="break-all font-semibold text-ink underline underline-offset-2" onClick={(e) => e.stopPropagation()}>
          {url}
        </a>,
      );
      if (url.length < found.length) parts.push(found.slice(url.length));
    } else if (found.replace(/\D/g, '').length >= 8) {
      parts.push(
        <a key={at} href={`tel:${found.replace(/[^\d+]/g, '')}`} className="whitespace-nowrap font-semibold text-ink underline underline-offset-2" onClick={(e) => e.stopPropagation()}>
          {found}
        </a>,
      );
    } else parts.push(found);
    last = at + found.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <p className={cx('whitespace-pre-line', className)}>{parts}</p>;
}

/** A saved link: the page's title, and under it the site it is on. */
export function LinkCard({ link, onRemove }: { link: StopLink; onRemove?: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-md border-2 border-line bg-paper">
      <a href={link.url} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="flex min-w-0 flex-1 items-center gap-2.5 px-3 py-2 active:bg-wash">
        <Link2 className="size-5 shrink-0 text-ink-soft" aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{link.title || link.url.replace(/^https?:\/\//, '')}</span>
          <span className="block truncate text-xs text-ink-soft">{link.site || siteOf(link.url)}</span>
        </span>
      </a>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label="Remove this link" className="inline-flex size-11 shrink-0 items-center justify-center text-ink-soft active:text-ink">
          <X className="size-5" aria-hidden />
        </button>
      )}
    </div>
  );
}

/** One stored photo. Small by default; tap to see it whole. */
export function Photo({ hash, onRemove }: { hash: string; onRemove?: () => void }) {
  const { tripId } = useTrip();
  const [url, setUrl] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const [big, setBig] = useState(false);
  useEffect(() => {
    let made: string | null = null;
    let over = false;
    void getFile(tripId, hash).then((blob) => {
      if (over) return;
      if (!blob) return setMissing(true);
      made = URL.createObjectURL(blob);
      setUrl(made);
    });
    return () => {
      over = true;
      if (made) URL.revokeObjectURL(made);
    };
  }, [tripId, hash]);
  return (
    <div className="relative">
      {url ? (
        <button type="button" onClick={(e) => (e.stopPropagation(), setBig(true))} aria-label="See the photo larger" className="block">
          <img src={url} alt="Photo kept with this plan" className="size-20 rounded-md border-2 border-line object-cover" />
        </button>
      ) : (
        <div className="flex size-20 items-center justify-center rounded-md bg-wash p-1 text-center text-[11px] leading-tight text-ink-soft">{missing ? `Not on this ${DEVICE} yet` : 'Loading…'}</div>
      )}
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label="Remove this photo" className="absolute -right-2 -top-2 inline-flex size-7 items-center justify-center rounded-full border-2 border-snow bg-ink text-snow">
          <X className="size-4" aria-hidden />
        </button>
      )}
      {big && url && (
        <button type="button" onClick={(e) => (e.stopPropagation(), setBig(false))} aria-label="Close the photo" className="fixed inset-0 z-[80] flex items-center justify-center bg-black/85 p-3">
          <img src={url} alt="Photo kept with this plan" className="max-h-full max-w-full rounded-md" />
        </button>
      )}
    </div>
  );
}

/** Everything written or attached to a plan entry: its notes, links and photos. */
export function StopExtras({ stop }: { stop: Pick<Stop, 'notes' | 'links' | 'photos'> }) {
  if (!stop.notes && stop.links.length === 0 && stop.photos.length === 0) return null;
  return (
    <div className="mt-1 flex flex-col gap-2">
      {stop.notes && <RichText text={stop.notes} className="text-sm text-ink-soft" />}
      {stop.links.map((link) => (
        <LinkCard key={link.url} link={link} />
      ))}
      {stop.photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {stop.photos.map((hash) => (
            <Photo key={hash} hash={hash} />
          ))}
        </div>
      )}
    </div>
  );
}
