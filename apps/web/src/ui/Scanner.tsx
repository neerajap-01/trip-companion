import { DEVICE } from '@/lib/device.ts';
import jsQR from 'jsqr';
import { useEffect, useRef, useState } from 'react';

type Detector = { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> };

/**
 * Reads a QR code with the back camera. Calls `onCode` once, with the text of the first code it sees
 * that `accept` agrees to. Works with no internet: the picture never leaves the phone.
 */
export function Scanner({ onCode, accept }: { onCode: (text: string) => void; accept: (text: string) => boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [problem, setProblem] = useState('');
  const done = useRef(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let stopped = false;
    const canvas = document.createElement('canvas');
    const Native = (window as unknown as { BarcodeDetector?: new (options: { formats: string[] }) => Detector }).BarcodeDetector;
    let detector: Detector | null = null;
    try {
      detector = Native ? new Native({ formats: ['qr_code'] }) : null;
    } catch {
      detector = null;
    }

    async function look() {
      const el = video.current;
      if (!el || done.current || el.readyState < 2 || el.videoWidth === 0) return;
      let text = '';
      if (detector) {
        text = (await detector.detect(el).catch(() => []))[0]?.rawValue ?? '';
      }
      if (!text) {
        // Phones without a built-in reader (every iPhone): read the picture ourselves.
        const scale = Math.min(1, 720 / el.videoWidth);
        canvas.width = Math.round(el.videoWidth * scale);
        canvas.height = Math.round(el.videoHeight * scale);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
        const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
        text = jsQR(image.data, image.width, image.height)?.data ?? '';
      }
      if (text && accept(text) && !done.current) {
        done.current = true;
        navigator.vibrate?.(40);
        onCode(text);
      }
    }

    void (async () => {
      if (!navigator.mediaDevices?.getUserMedia) return setProblem('This browser cannot use the camera.');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } }, audio: false });
      } catch {
        return setProblem(`The camera is blocked. Allow it for this app in the ${DEVICE} or browser settings, then try again.`);
      }
      if (stopped) return stream.getTracks().forEach((t) => t.stop());
      if (video.current) {
        video.current.srcObject = stream;
        void video.current.play().catch(() => undefined);
      }
      timer = setInterval(() => void look(), 180);
    })();

    return () => {
      stopped = true;
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div>
      <div className="relative mx-auto aspect-square w-full max-w-[22rem] overflow-hidden rounded-lg bg-black">
        <video ref={video} playsInline muted className="size-full object-cover" aria-label="Camera view for scanning the code" />
        <span className="pointer-events-none absolute inset-8 rounded-md border-4 border-white/80" aria-hidden />
      </div>
      {problem && <p className="mt-2 text-sm font-semibold text-danger">{problem}</p>}
    </div>
  );
}
