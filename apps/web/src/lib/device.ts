/**
 * What kind of device the app is open on, so the words can match: "saved on this phone" reads wrong
 * on a laptop. Decided once from what the browser says about itself; a guess is fine, since it only
 * changes a noun.
 */
export type Device = 'phone' | 'tablet' | 'computer' | 'TV';

function detect(): Device {
  if (typeof navigator === 'undefined') return 'phone';
  const ua = navigator.userAgent;
  if (/\b(SmartTV|Smart-TV|Tizen|Web0S|webOS|BRAVIA|AFT[A-Z]|CrKey|Roku|HbbTV|AppleTV|GoogleTV|Android TV)\b|\bTV\b/i.test(ua)) return 'TV';
  // iPads report themselves as Macs, but Macs have no touch screen.
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobi/i.test(ua)) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android/i.test(ua)) return 'phone';
  return 'computer';
}

/** The noun for this device: "phone", "tablet", "computer" or "TV". */
export const DEVICE: Device = detect();

/**
 * What this device is and how the app is opened on it, in a few words: "iPhone, installed app",
 * "Mac, Chrome", "Android phone, Chrome". One person can have the trip open in several places (a
 * browser tab, the home-screen app, a laptop), and each of those counts as its own device, so the
 * others need to be told apart by more than "phone".
 */
export function describeDevice(): string {
  if (typeof navigator === 'undefined') return '';
  const ua = navigator.userAgent;
  const what = /iPhone|iPod/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
      ? 'iPad'
      : /Android/.test(ua)
        ? DEVICE === 'tablet'
          ? 'Android tablet'
          : DEVICE === 'TV'
            ? 'Android TV'
            : 'Android phone'
        : /Macintosh|Mac OS X/.test(ua)
          ? 'Mac'
          : /Windows/.test(ua)
            ? 'Windows computer'
            : /CrOS/.test(ua)
              ? 'Chromebook'
              : /Linux/.test(ua)
                ? 'Linux computer'
                : DEVICE === 'TV'
                  ? 'TV'
                  : `A ${DEVICE}`;
  const installed = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (installed) return `${what}, installed app`;
  const browser = /Edg\w*\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'browser';
  return `${what}, ${browser}`;
}
