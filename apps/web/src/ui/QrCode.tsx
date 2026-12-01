import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

/** A QR code drawn as plain SVG. Always dark on white, whatever the theme, so cameras can read it. */
export function QrCode({ value, label, large }: { value: string; label: string; large?: boolean }) {
  const { size, path } = useMemo(() => {
    // A long value gets the lightest error correction, which keeps the squares big enough to scan.
    const qr = qrcode(0, value.length > 300 ? 'L' : 'M');
    qr.addData(value);
    qr.make();
    const count = qr.getModuleCount();
    let d = '';
    for (let r = 0; r < count; r++) for (let c = 0; c < count; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
    return { size: count, path: d };
  }, [value]);
  return (
    <svg role="img" aria-label={label} viewBox={`-2 -2 ${size + 4} ${size + 4}`} className={large ? 'w-full max-w-[22rem] rounded-md bg-white' : 'w-full max-w-64 rounded-md bg-white'} shapeRendering="crispEdges">
      <path d={path} fill="#11224a" />
    </svg>
  );
}
