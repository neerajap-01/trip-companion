import { FileText, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DEVICE } from '@/lib/device.ts';
import { cx } from '@/ui/cx.ts';
import { toast } from '@/ui/Toast.tsx';
import { isPdf, loadPage, type Page } from './data.ts';

/**
 * A page's file, read lazily. A shared page not on this phone is fetched when there is a connection,
 * and tried again by itself when the connection comes back.
 */
export function usePageBlob(tripId: string, page: Pick<Page, 'blob' | 'hash'>, isPrivate: boolean): { blob: Blob | null; missing: boolean } {
  const [blob, setBlob] = useState<Blob | null>(page.blob ?? null);
  const [missing, setMissing] = useState(false);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (page.blob) {
      setBlob(page.blob);
      setMissing(false);
      return;
    }
    if (!page.hash) return;
    let over = false;
    void loadPage(tripId, page.hash, isPrivate).then((found) => {
      if (over) return;
      setBlob(found);
      setMissing(!found);
    });
    return () => {
      over = true;
    };
  }, [tripId, page.blob, page.hash, isPrivate, tries]);
  useEffect(() => {
    if (!missing || isPrivate) return;
    const again = () => setTries((n) => n + 1);
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, [missing, isPrivate]);
  return { blob, missing };
}

/** An address the page can show a stored file by. Made when needed, and given back when no longer shown. */
export function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [blob]);
  return url;
}

/** The phone's own share sheet for a file, where it has one (it is also how a file is saved to Files or Photos on a phone). */
export function canShareFile(blob: Blob | null, name: string): boolean {
  if (!blob || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [new File([blob], name, { type: blob.type })] });
  } catch {
    return false;
  }
}

export async function shareBlob(blob: Blob, name: string): Promise<void> {
  try {
    await navigator.share({ files: [new File([blob], name, { type: blob.type })] });
  } catch (err) {
    if ((err as Error).name !== 'AbortError') toast('It could not be shared. Try Open instead.');
  }
}

/** A small square of one page, for the strip of chosen pages. */
export function PageThumb({ tripId, page, isPrivate, index, onRemove, marked }: { tripId: string; page: Page; isPrivate: boolean; index: number; onRemove?: () => void; marked?: boolean }) {
  const { blob, missing } = usePageBlob(tripId, page, isPrivate);
  const pdf = isPdf(page.type, page.name);
  const url = useObjectUrl(pdf ? null : blob);
  return (
    <li className="relative shrink-0">
      {/* `marked`: this page is the one "Remove this page?" is asking about. */}
      <div className={cx('flex size-20 items-center justify-center overflow-hidden rounded-md border-2 bg-wash text-center', marked ? 'border-danger' : 'border-line')}>
        {pdf ? (
          <span className="flex flex-col items-center gap-1 px-1 text-ink-soft">
            <FileText className="size-6" aria-hidden />
            <span className="w-full truncate text-[11px] leading-tight">{page.name}</span>
          </span>
        ) : url ? (
          <img src={url} alt={`Page ${index + 1}`} className="size-full object-cover" />
        ) : (
          <span className="p-1 text-[11px] leading-tight text-ink-soft">{missing ? `Not on this ${DEVICE} yet` : 'Loading…'}</span>
        )}
      </div>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label={`Remove page ${index + 1}`} className="absolute -right-3 -top-3 inline-flex size-11 items-center justify-center">
          <span className="inline-flex size-7 items-center justify-center rounded-full border-2 border-snow bg-ink text-snow">
            <X className="size-4" aria-hidden />
          </span>
        </button>
      )}
    </li>
  );
}

/**
 * A picture filling the whole screen. A native dialog is used because it sits above everything,
 * including the sheet it is opened from, and still counts as inside that sheet (so tapping it does not
 * close the sheet). Tap anywhere to close.
 */
export function FullScreenImage({ url, alt, onClose }: { url: string; alt: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={alt}
      onClose={onClose}
      onClick={() => ref.current?.close()}
      className={cx('m-0 h-dvh max-h-none w-screen max-w-none bg-black/90 p-3 backdrop:bg-black/90 open:flex open:items-center open:justify-center')}
    >
      <img src={url} alt={alt} className="max-h-full max-w-full rounded-md object-contain" />
      <button type="button" aria-label="Close" className="absolute right-2 top-2 inline-flex size-11 items-center justify-center rounded-full bg-black/60 text-white">
        <X className="size-6" aria-hidden />
      </button>
    </dialog>
  );
}
