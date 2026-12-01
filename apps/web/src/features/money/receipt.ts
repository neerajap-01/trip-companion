/**
 * Receipt photos. The picture is shrunk on the phone before it is stored (a camera photo is several
 * megabytes; a readable receipt needs a small fraction of that), then kept and synced like any other file.
 */
import { getFile, putFile } from '@/lib/files.ts';

const MAX_SIDE = 1600;

/** Shrink a photo to at most 1600 px on its long side and re-encode it as JPEG. */
export async function shrinkPhoto(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('This picture could not be read'))), 'image/jpeg', 0.8));
}

/** Store a receipt photo for the trip. Returns the hash to save on the expense. */
export async function saveReceipt(trip: string, file: Blob): Promise<string> {
  return putFile(trip, await shrinkPhoto(file));
}

/** An object URL for a stored receipt, or null if it is not on this phone and cannot be fetched now. */
export async function receiptUrl(trip: string, hash: string): Promise<string | null> {
  const blob = await getFile(trip, hash);
  return blob ? URL.createObjectURL(blob) : null;
}
