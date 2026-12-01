import type { DocFile } from '@trek/core';
import { ExternalLink, FileText, Pencil, Share2, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { DEVICE } from '@/lib/device.ts';
import { mb } from '@/lib/storage.ts';
import { useTrip } from '@/lib/trip.tsx';
import { Notice } from '@/ui/bits.tsx';
import { Button } from '@/ui/Button.tsx';
import { Sheet } from '@/ui/Sheet.tsx';
import { toast } from '@/ui/Toast.tsx';
import { deleteDoc, isPdf, type DocItem } from './data.ts';
import { canShareFile, FullScreenImage, shareBlob, useObjectUrl, usePageBlob } from './pages.tsx';

const NOT_HERE = 'Not on this phone yet. It downloads when there is a connection.';

/**
 * Looking at an attached file: its pages, a way to open or share each, and for the person who
 * attached it, editing and deleting. Someone else's file can only be looked at.
 */
export function DocView({ open, onClose, doc, onEdit }: { open: boolean; onClose: () => void; doc: DocItem; onEdit: () => void }) {
  const { me, readOnly, memberName, save } = useTrip();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setConfirming(false);
  }, [open]);

  const mine = doc.isPrivate || doc.member === me?.id;
  const canChange = mine && !readOnly;
  const about = doc.isPrivate ? `Only me. Kept on this ${DEVICE} alone.` : doc.member === me?.id ? 'Shared with the group.' : `Shared with the group by ${memberName(doc.member)}.`;

  async function remove() {
    setBusy(true);
    try {
      await deleteDoc(save, doc);
      toast('File deleted');
      onClose();
    } catch {
      toast('It could not be deleted. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const footer = !canChange ? undefined : confirming ? (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-semibold">
        {doc.isPrivate ? `Delete it? This ${DEVICE} has the only copy, so it cannot be brought back.` : "Delete it? It will be removed from the server and from everyone's phones when they next connect. This cannot be undone."}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Button onClick={() => setConfirming(false)}>Keep it</Button>
        <Button variant="danger" disabled={busy} onClick={() => void remove()}>
          Yes, delete it
        </Button>
      </div>
    </div>
  ) : (
    <div className="grid grid-cols-2 gap-2">
      <Button variant="ink" onClick={onEdit} icon={<Pencil className="size-5" aria-hidden />}>
        Edit
      </Button>
      <Button onClick={() => setConfirming(true)} className="text-danger" icon={<Trash2 className="size-5" aria-hidden />}>
        Delete
      </Button>
    </div>
  );

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title={doc.title} description={about} footer={footer}>
      <ul className="flex flex-col gap-4" aria-label="Pages">
        {doc.files.map((file, i) => (
          <DocPage key={file.hash} file={file} index={i} count={doc.files.length} title={doc.title} isPrivate={doc.isPrivate} />
        ))}
      </ul>
    </Sheet>
  );
}

/** One page: a picture shown in the sheet (tap for full screen), or a PDF with Open. Either can be shared or saved. */
function DocPage({ file, index, count, title, isPrivate }: { file: DocFile; index: number; count: number; title: string; isPrivate: boolean }) {
  const { tripId, readOnly } = useTrip();
  const { blob, missing } = usePageBlob(tripId, file, isPrivate);
  const pdf = isPdf(file.type, file.name);
  // A PDF opens as a page of its own, so it is always opened as a PDF, whatever type it was kept with:
  // anything else (a web page dressed up as a PDF) could run on this app's address. Pictures are only
  // ever shown inside an <img>, where nothing in them can run.
  const shown = useMemo(() => (pdf && blob && blob.type !== 'application/pdf' ? new Blob([blob], { type: 'application/pdf' }) : blob), [pdf, blob]);
  const url = useObjectUrl(shown);
  const [big, setBig] = useState(false);
  const name = file.name || `${title} ${index + 1}${pdf ? '.pdf' : '.jpg'}`;
  const alt = count > 1 ? `Page ${index + 1} of ${title}` : title;
  // A saved copy opens its files to look at; it does not pass them on.
  const shareable = !readOnly && canShareFile(blob, name);

  const share = shareable && blob && (
    <Button onClick={() => void shareBlob(blob, name)} icon={<Share2 className="size-5" aria-hidden />}>
      Share or save
    </Button>
  );

  if (missing) {
    return (
      <li>
        <Notice>{isPrivate ? `This page is missing from this ${DEVICE}.` : NOT_HERE}</Notice>
      </li>
    );
  }
  if (!url) {
    return (
      <li className="rounded-md bg-wash p-4 text-sm text-ink-soft" role="status">
        Loading…
      </li>
    );
  }
  if (pdf) {
    return (
      <li className="rounded-md border-2 border-line bg-paper p-3">
        <div className="flex items-center gap-3">
          <FileText className="size-8 shrink-0 text-ink-soft" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-semibold">{name}</span>
            <span className="block text-sm text-ink-soft">PDF · {mb(file.size)}</span>
          </span>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {/* The phone's own PDF viewer reads it best, in a new tab. */}
          <Button variant="ink" onClick={() => window.open(url, '_blank')} icon={<ExternalLink className="size-5" aria-hidden />}>
            Open
          </Button>
          {share}
        </div>
      </li>
    );
  }
  return (
    <li>
      <button type="button" onClick={() => setBig(true)} aria-label={`See ${alt} full screen`} className="block w-full overflow-hidden rounded-md border-2 border-line bg-wash">
        <img src={url} alt={alt} className="mx-auto block max-h-[60dvh] w-auto object-contain" />
      </button>
      {share && <div className="mt-2">{share}</div>}
      {big && <FullScreenImage url={url} alt={alt} onClose={() => setBig(false)} />}
    </li>
  );
}
