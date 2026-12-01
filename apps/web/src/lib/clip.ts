/**
 * A moving picture of yourself: a few seconds from the front camera, made into a small looping GIF.
 *
 * The camera's frames are drawn straight onto a small canvas and written out as a GIF on the phone.
 * Nothing is recorded as video and no sound is taken, so it works the same on iPhone and Android.
 * A GIF plays in a plain picture tag everywhere, which a short video file does not.
 */
import { applyPalette, GIFEncoder, quantize } from 'gifenc';
import { useEffect, useState } from 'react';
import { getFile } from './files.ts';

/** How long, how smooth and how large: about 200 to 350 KB, small enough for a weak signal. */
export const CLIP_MS = 3000;
const FPS = 8;
const SIDE = 120;

/** Ask for the front camera. Throws a sentence that can be shown as it is. */
export async function openCamera(): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser cannot use the camera here.');
  try {
    return await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 480 }, height: { ideal: 480 } }, audio: false });
  } catch (err) {
    const name = (err as Error).name;
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new Error('The camera is blocked for this app. Allow it in the phone\'s settings (More, then Permissions shows how), then try again.');
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new Error('No camera was found on this device.');
    throw new Error('The camera could not be started. Close other apps that use it and try again.');
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Take the frames from a camera preview that is already playing, and make the GIF and a still picture
 * (the still is what every other screen shows, and what the others see until the GIF reaches them).
 */
export async function recordClip(video: HTMLVideoElement, onProgress: (done: number) => void): Promise<{ gif: Blob; still: string }> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || !video.videoWidth) throw new Error('The camera is not ready yet. Wait a moment and try again.');
  const total = Math.round((CLIP_MS / 1000) * FPS);
  const frames: Uint8ClampedArray[] = [];
  let still = '';
  const started = performance.now();
  for (let i = 0; i < total; i++) {
    const side = Math.min(video.videoWidth, video.videoHeight);
    // The middle square, flipped left to right so it looks like the mirror the person saw while recording.
    ctx.save();
    ctx.translate(SIDE, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, (video.videoWidth - side) / 2, (video.videoHeight - side) / 2, side, side, 0, 0, SIDE, SIDE);
    ctx.restore();
    frames.push(ctx.getImageData(0, 0, SIDE, SIDE).data);
    if (i === Math.floor(total / 2)) still = canvas.toDataURL('image/jpeg', 0.72);
    onProgress((i + 1) / total);
    await pause(Math.max(0, started + ((i + 1) * 1000) / FPS - performance.now()));
  }
  const gif = GIFEncoder();
  for (const [i, data] of frames.entries()) {
    const palette = quantize(data, 256, { format: 'rgb565' });
    gif.writeFrame(applyPalette(data, palette, 'rgb565'), SIDE, SIDE, { palette, delay: 1000 / FPS, repeat: 0 });
    if (i % 4 === 3) await pause(0); // let the screen breathe on a slow phone
  }
  gif.finish();
  return { gif: new Blob([gif.bytes().slice().buffer], { type: 'image/gif' }), still };
}

/** A GIF chosen from the phone may be this large when it cannot be made smaller here. */
const MAX_AS_IS = 1_000_000;
/** At most this many frames are kept from a chosen GIF; a longer one is thinned out evenly and keeps its length. */
const MAX_FRAMES = 36;

interface DecodedFrame {
  image: { displayWidth: number; displayHeight: number; duration: number | null; close(): void };
}
interface Decoder {
  tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null };
  decode(opts: { frameIndex: number }): Promise<DecodedFrame>;
  close(): void;
}

/**
 * Use a GIF the person already has. Where the browser can read a GIF frame by frame, it is cut to a
 * square and made as small as a recorded one, whatever its size. Where it cannot, the file is used
 * as it is if it is small enough to travel on a weak signal.
 */
export async function clipFromFile(file: File): Promise<{ gif: Blob; still: string }> {
  if (file.type !== 'image/gif' && !/\.gif$/i.test(file.name)) throw new Error('That is not a GIF. Choose a file that ends in .gif, or record a moving picture here.');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIDE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This browser cannot prepare the picture.');
  const cover = (source: CanvasImageSource, width: number, height: number) => {
    const side = Math.min(width, height);
    ctx.clearRect(0, 0, SIDE, SIDE);
    ctx.drawImage(source, (width - side) / 2, (height - side) / 2, side, side, 0, 0, SIDE, SIDE);
  };

  const Maker = (globalThis as unknown as { ImageDecoder?: new (init: { data: ArrayBuffer; type: string }) => Decoder }).ImageDecoder;
  if (Maker) {
    try {
      const decoder = new Maker({ data: await file.arrayBuffer(), type: 'image/gif' });
      await decoder.tracks.ready;
      const count = decoder.tracks.selectedTrack?.frameCount ?? 0;
      if (count > 0) {
        const step = Math.max(1, Math.ceil(count / MAX_FRAMES));
        const gif = GIFEncoder();
        let still = '';
        let carried = 0; // the time of the frames left out, added to the one that is kept
        for (let i = 0; i < count; i++) {
          const { image } = await decoder.decode({ frameIndex: i });
          carried += (image.duration ?? 100_000) / 1000;
          if (i % step === 0 || i === count - 1) {
            // A GIF frame can be see-through; on a picture that would show as black, so it gets a white ground.
            cover(image as unknown as CanvasImageSource, image.displayWidth, image.displayHeight);
            ctx.globalCompositeOperation = 'destination-over';
            ctx.fillStyle = '#fff';
            ctx.fillRect(0, 0, SIDE, SIDE);
            ctx.globalCompositeOperation = 'source-over';
            if (!still) still = canvas.toDataURL('image/jpeg', 0.72);
            const data = ctx.getImageData(0, 0, SIDE, SIDE).data;
            const palette = quantize(data, 256, { format: 'rgb565' });
            gif.writeFrame(applyPalette(data, palette, 'rgb565'), SIDE, SIDE, { palette, delay: Math.max(20, Math.round(carried)), repeat: 0 });
            carried = 0;
            await pause(0);
          }
          image.close();
        }
        decoder.close();
        gif.finish();
        return { gif: new Blob([gif.bytes().slice().buffer], { type: 'image/gif' }), still };
      }
    } catch {
      /* not readable this way: fall back to using the file as it is */
    }
  }

  if (file.size > MAX_AS_IS) throw new Error(`That GIF is ${(file.size / 1e6).toFixed(1)} MB. This phone cannot make it smaller, and over 1 MB it would not reach the others on a weak signal. Choose a smaller one, or record a moving picture here.`);
  let first: ImageBitmap;
  try {
    first = await createImageBitmap(file);
  } catch {
    throw new Error('That GIF could not be opened. Try another one.');
  }
  cover(first, first.width, first.height);
  first.close?.();
  return { gif: new Blob([await file.arrayBuffer()], { type: 'image/gif' }), still: canvas.toDataURL('image/jpeg', 0.72) };
}

// One address per clip for as long as the app is open, however many places show it.
const urls = new Map<string, string>();
const waiting = new Map<string, Promise<string | null>>();

/** The address of a member's moving picture, once the file is on this phone ('' until then, or if there is none). */
export function useClipUrl(trip: string | undefined, hash: string | undefined): string {
  const [url, setUrl] = useState(() => (hash ? (urls.get(hash) ?? '') : ''));
  useEffect(() => {
    if (!trip || !hash) return setUrl('');
    const known = urls.get(hash);
    if (known) return setUrl(known);
    setUrl('');
    let alive = true;
    let again: ReturnType<typeof setTimeout> | undefined;
    const fetchIt = () => {
      let job = waiting.get(hash);
      if (!job) {
        job = getFile(trip, hash).then((blob) => {
          waiting.delete(hash);
          if (!blob) return null;
          const made = URL.createObjectURL(blob);
          urls.set(hash, made);
          return made;
        });
        waiting.set(hash, job);
      }
      void job.then((made) => {
        if (!alive) return;
        if (made) setUrl(made);
        else again = setTimeout(fetchIt, 30_000); // not on the server yet, or no signal: the still picture shows meanwhile
      });
    };
    fetchIt();
    return () => {
      alive = false;
      clearTimeout(again);
    };
  }, [trip, hash]);
  return url;
}
