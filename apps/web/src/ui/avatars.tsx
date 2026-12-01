import type { Member, MemberColor } from '@trek/core';
import { Camera, ImageUp, Search, Video } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { CLIP_MS, clipFromFile, openCamera, recordClip, useClipUrl } from '@/lib/clip.ts';
import { cx } from './cx.ts';

/**
 * Profile pictures: small original drawings from the trail, in white on the member's colour.
 * Everyone gets one automatically (picked from their id) and can choose another.
 */
const W = '#fff';
const D = 'rgb(17 34 74 / 0.55)';
export const AVATAR_ART: Record<string, { label: string; art: ReactNode }> = {
  peak: { label: 'Snow peak', art: <><path d="M5 31 L17 11 L24 22 L28 17 L36 31 Z" fill={W} /><path d="M17 11 L13.5 17 L17 19.5 L20.5 16.5 Z" fill={D} /></> },
  sun: { label: 'Sun', art: <><circle cx="20" cy="20" r="7" fill={W} />{[0, 45, 90, 135, 180, 225, 270, 315].map((a) => <rect key={a} x="19" y="6" width="2" height="5" rx="1" fill={W} transform={`rotate(${a} 20 20)`} />)}</> },
  moon: { label: 'Moon', art: <><path d="M26 28 A11 11 0 1 1 22 8 A8.5 8.5 0 0 0 26 28 Z" fill={W} /><circle cx="29" cy="12" r="1.6" fill={W} /><circle cx="32" cy="20" r="1.1" fill={W} /></> },
  tent: { label: 'Tent', art: <><path d="M7 30 L20 9 L33 30 Z" fill={W} /><path d="M20 17 L15.5 30 H24.5 Z" fill={D} /><rect x="5" y="30" width="30" height="2" rx="1" fill={W} /></> },
  pine: { label: 'Pine', art: <><path d="M20 6 L27 16 H23.5 L29.5 24 H10.5 L16.5 16 H13 Z" fill={W} /><rect x="18" y="24" width="4" height="8" fill={W} /></> },
  flags: { label: 'Flags', art: <><path d="M6 12 Q20 20 34 12" fill="none" stroke={W} strokeWidth="1.6" />{[9, 15, 21, 27].map((x, i) => <path key={x} d={`M${x} ${13.6 + (i === 1 || i === 2 ? 1.6 : 0)} h5 l-2.5 8 z`} fill={i % 2 ? D : W} />)}</> },
  yak: { label: 'Yak', art: <><path d="M9 14 Q7 8 12 8 Q9.5 11 13 15 Z" fill={W} /><path d="M31 14 Q33 8 28 8 Q30.5 11 27 15 Z" fill={W} /><ellipse cx="20" cy="22" rx="10" ry="9" fill={W} /><ellipse cx="20" cy="26.5" rx="5" ry="3.6" fill={D} /><circle cx="16" cy="19.5" r="1.5" fill={D} /><circle cx="24" cy="19.5" r="1.5" fill={D} /></> },
  eagle: { label: 'Eagle', art: <path d="M4 16 Q12 13 20 20 Q28 13 36 16 Q29 17 24 24 L20 28 L16 24 Q11 17 4 16 Z" fill={W} /> },
  lantern: { label: 'Lantern', art: <><rect x="15" y="9" width="10" height="3" rx="1" fill={W} /><rect x="13" y="13" width="14" height="15" rx="3" fill={W} /><rect x="17" y="16" width="6" height="9" rx="2" fill={D} /><rect x="15" y="29" width="10" height="3" rx="1" fill={W} /></> },
  compass: { label: 'Compass', art: <><circle cx="20" cy="20" r="12" fill="none" stroke={W} strokeWidth="2.4" /><path d="M20 11 L23 20 L20 29 L17 20 Z" fill={W} /><path d="M20 20 L23 20 L20 29 L17 20 Z" fill={D} /></> },
  boot: { label: 'Boot', art: <><path d="M13 8 H22 V19 Q30 20 32 26 V29 H11 Z" fill={W} /><rect x="10" y="29" width="23" height="3" rx="1.5" fill={D} /><rect x="15" y="12" width="5" height="1.6" fill={D} /><rect x="15" y="16" width="5" height="1.6" fill={D} /></> },
  cloud: { label: 'Cloud', art: <path d="M11 28 A6.5 6.5 0 0 1 12 15 A8.5 8.5 0 0 1 28 14.5 A6 6 0 0 1 30 28 Z" fill={W} /> },
  panda: { label: 'Panda', art: <><circle cx="11.5" cy="11.5" r="4.5" fill={D} /><circle cx="28.5" cy="11.5" r="4.5" fill={D} /><circle cx="20" cy="21" r="11" fill={W} /><ellipse cx="15.5" cy="19.5" rx="2.8" ry="3.6" fill={D} transform="rotate(20 15.5 19.5)" /><ellipse cx="24.5" cy="19.5" rx="2.8" ry="3.6" fill={D} transform="rotate(-20 24.5 19.5)" /><circle cx="15.8" cy="19.4" r="1" fill={W} /><circle cx="24.2" cy="19.4" r="1" fill={W} /><ellipse cx="20" cy="25" rx="1.8" ry="1.2" fill={D} /></> },
  bear: { label: 'Bear', art: <><circle cx="11.5" cy="12" r="4.5" fill={W} /><circle cx="28.5" cy="12" r="4.5" fill={W} /><circle cx="20" cy="21" r="11" fill={W} /><ellipse cx="20" cy="25" rx="4.6" ry="3.6" fill={D} /><circle cx="15.5" cy="18.5" r="1.4" fill={D} /><circle cx="24.5" cy="18.5" r="1.4" fill={D} /></> },
  cat: { label: 'Cat', art: <><path d="M9 20 L10 8 L17 13 Z" fill={W} /><path d="M31 20 L30 8 L23 13 Z" fill={W} /><circle cx="20" cy="21.5" r="10.5" fill={W} /><ellipse cx="15.5" cy="20" rx="1.3" ry="2" fill={D} /><ellipse cx="24.5" cy="20" rx="1.3" ry="2" fill={D} /><path d="M18.4 24.5 h3.2 l-1.6 1.8 z" fill={D} /></> },
  fox: { label: 'Fox', art: <><path d="M7 9 L16 14 H24 L33 9 L30 22 L20 32 L10 22 Z" fill={W} /><path d="M20 32 L15 24 H25 Z" fill={D} /><circle cx="15" cy="19" r="1.4" fill={D} /><circle cx="25" cy="19" r="1.4" fill={D} /></> },
  owl: { label: 'Owl', art: <><path d="M10 12 L13 7 L17 11 H23 L27 7 L30 12 V24 A10 9 0 0 1 10 24 Z" fill={W} /><circle cx="15.5" cy="18" r="3.8" fill={D} /><circle cx="24.5" cy="18" r="3.8" fill={D} /><circle cx="15.5" cy="18" r="1.4" fill={W} /><circle cx="24.5" cy="18" r="1.4" fill={W} /><path d="M18.2 22 h3.6 l-1.8 3 z" fill={D} /></> },
  penguin: { label: 'Penguin', art: <><ellipse cx="20" cy="21" rx="10" ry="12.5" fill={D} /><ellipse cx="20" cy="23.5" rx="6.5" ry="9" fill={W} /><circle cx="17" cy="14.5" r="1.3" fill={W} /><circle cx="23" cy="14.5" r="1.3" fill={W} /><path d="M18 17 h4 l-2 2.6 z" fill={W} /></> },
  fish: { label: 'Fish', art: <><ellipse cx="18" cy="20" rx="11" ry="7" fill={W} /><path d="M27 20 L36 13 V27 Z" fill={W} /><circle cx="12.5" cy="18.5" r="1.4" fill={D} /><path d="M19 15 Q22 20 19 25" fill="none" stroke={D} strokeWidth="1.4" /></> },
  butterfly: { label: 'Butterfly', art: <><ellipse cx="13" cy="15" rx="7" ry="6" fill={W} /><ellipse cx="27" cy="15" rx="7" ry="6" fill={W} /><ellipse cx="14.5" cy="25.5" rx="5" ry="4.5" fill={W} /><ellipse cx="25.5" cy="25.5" rx="5" ry="4.5" fill={W} /><rect x="19" y="11" width="2" height="19" rx="1" fill={D} /></> },
  flower: { label: 'Flower', art: <>{[0, 72, 144, 216, 288].map((a) => <circle key={a} cx="20" cy="11.5" r="5.6" fill={W} transform={`rotate(${a} 20 20)`} />)}<circle cx="20" cy="20" r="4.2" fill={D} /></> },
  leaf: { label: 'Leaf', art: <><path d="M9 31 Q8 12 31 9 Q32 30 9 31 Z" fill={W} /><path d="M11 29 L26 14" fill="none" stroke={D} strokeWidth="1.6" strokeLinecap="round" /></> },
  star: { label: 'Star', art: <path d="M20 6 L23.9 15 L33.5 15.8 L26.2 22.2 L28.4 31.6 L20 26.6 L11.6 31.6 L13.8 22.2 L6.5 15.8 L16.1 15 Z" fill={W} /> },
  heart: { label: 'Heart', art: <path d="M20 32 C6 22 7 10 14 10 C17.5 10 19.3 12.5 20 14 C20.7 12.5 22.5 10 26 10 C33 10 34 22 20 32 Z" fill={W} /> },
  mug: { label: 'Mug', art: <><path d="M10 15 H26 V27 A4 4 0 0 1 22 31 H14 A4 4 0 0 1 10 27 Z" fill={W} /><path d="M26 18 H29 A3 3 0 0 1 29 26 H26" fill="none" stroke={W} strokeWidth="2.4" /><path d="M14.5 11.5 Q13 9.5 14.5 7.5 M20.5 11.5 Q19 9.5 20.5 7.5" fill="none" stroke={W} strokeWidth="1.6" strokeLinecap="round" /></> },
  backpack: { label: 'Backpack', art: <><path d="M15 11 V9 A5 5 0 0 1 25 9 V11" fill="none" stroke={W} strokeWidth="2.2" /><rect x="10" y="11" width="20" height="21" rx="6" fill={W} /><rect x="14" y="21" width="12" height="7" rx="2" fill={D} /><rect x="16" y="15" width="8" height="1.8" rx="0.9" fill={D} /></> },
  camera: { label: 'Camera', art: <><rect x="15" y="9" width="10" height="5" rx="1.5" fill={W} /><rect x="6" y="12" width="28" height="19" rx="4" fill={W} /><circle cx="20" cy="21.5" r="6" fill={D} /><circle cx="20" cy="21.5" r="2.6" fill={W} /></> },
  boat: { label: 'Boat', art: <><path d="M21 7 L31 22 H21 Z" fill={W} /><path d="M19 11 L11 22 H19 Z" fill={W} /><path d="M7 25 H33 L29 32 H11 Z" fill={W} /></> },
  bike: { label: 'Bicycle', art: <><circle cx="11" cy="25" r="6" fill="none" stroke={W} strokeWidth="2.2" /><circle cx="29" cy="25" r="6" fill="none" stroke={W} strokeWidth="2.2" /><path d="M11 25 L17 14 H25 L29 25 M17 14 L21 25 H11 M14 11 H19 M24 11 H28" fill="none" stroke={W} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></> },
  ball: { label: 'Football', art: <><circle cx="20" cy="20" r="12" fill={W} /><path d="M20 14 L25.2 17.8 L23.2 24 H16.8 L14.8 17.8 Z" fill={D} /><path d="M20 14 V8.5 M25.2 17.8 L30.6 16 M23.2 24 L26.6 28.8 M16.8 24 L13.4 28.8 M14.8 17.8 L9.4 16" stroke={D} strokeWidth="1.5" /></> },
  // On the trail.
  campfire: { label: 'Campfire', art: <><path d="M20 7 C25 13 27 16 27 20 A7 7 0 0 1 13 20 C13 17 15 15 16.5 12.5 C17.5 15 19 15.5 20 7 Z" fill={W} /><path d="M20 17 C22 19.5 23 20.5 23 22.5 A3 3 0 0 1 17 22.5 C17 21 18.5 20 20 17 Z" fill={D} /><path d="M9 29 L31 33 M31 29 L9 33" stroke={W} strokeWidth="2.6" strokeLinecap="round" /></> },
  map: { label: 'Map', art: <><path d="M6 11 L15 8 L25 11 L34 8 V29 L25 32 L15 29 L6 32 Z" fill={W} /><path d="M15 8 V29 M25 11 V32" stroke={D} strokeWidth="1.5" /><path d="M9 22 Q13 17 17 21 T26 19 T31 16" fill="none" stroke={D} strokeWidth="1.4" strokeDasharray="2 2" /></> },
  binoculars: { label: 'Binoculars', art: <><rect x="8" y="12" width="9" height="15" rx="3" fill={W} /><rect x="23" y="12" width="9" height="15" rx="3" fill={W} /><rect x="16" y="15" width="8" height="5" fill={W} /><circle cx="12.5" cy="27" r="5.5" fill={W} /><circle cx="27.5" cy="27" r="5.5" fill={W} /><circle cx="12.5" cy="27" r="2.6" fill={D} /><circle cx="27.5" cy="27" r="2.6" fill={D} /></> },
  signpost: { label: 'Signpost', art: <><rect x="18.8" y="7" width="2.4" height="26" rx="1.2" fill={W} /><path d="M12 10 H28 L32 14 L28 18 H12 Z" fill={W} /><path d="M28 20 H12 L8 24 L12 28 H28 Z" fill={W} /></> },
  bottle: { label: 'Water bottle', art: <><rect x="16.5" y="6" width="7" height="4" rx="1" fill={W} /><path d="M15 12 H25 Q27 14 27 18 V30 A3 3 0 0 1 24 33 H16 A3 3 0 0 1 13 30 V18 Q13 14 15 12 Z" fill={W} /><rect x="13" y="20" width="14" height="6" fill={D} /></> },
  // Seeing the sights.
  pagoda: { label: 'Pagoda', art: <><path d="M20 5 L26 11 H14 Z" fill={W} /><rect x="16" y="11" width="8" height="4" fill={W} /><path d="M9 19 L13 15 H27 L31 19 Z" fill={W} /><rect x="14" y="19" width="12" height="5" fill={W} /><path d="M6 29 L11 24 H29 L34 29 Z" fill={W} /><rect x="12" y="29" width="16" height="4" fill={W} /><rect x="18.5" y="29" width="3" height="4" fill={D} /></> },
  balloon: { label: 'Hot-air balloon', art: <><path d="M20 5 A11 11 0 0 1 31 16 C31 21 25 25 23 27 H17 C15 25 9 21 9 16 A11 11 0 0 1 20 5 Z" fill={W} /><path d="M20 5 C16 9 16 22 18 27 M20 5 C24 9 24 22 22 27" fill="none" stroke={D} strokeWidth="1.4" /><rect x="17" y="29" width="6" height="5" rx="1" fill={W} /></> },
  sunglasses: { label: 'Sunglasses', art: <><path d="M6 15 H34" stroke={W} strokeWidth="2.2" strokeLinecap="round" /><path d="M7 15 H18 V20 A5.5 5.5 0 0 1 7 20 Z" fill={W} /><path d="M22 15 H33 V20 A5.5 5.5 0 0 1 22 20 Z" fill={W} /></> },
  suitcase: { label: 'Suitcase', art: <><path d="M15 12 V9 A2 2 0 0 1 17 7 H23 A2 2 0 0 1 25 9 V12" fill="none" stroke={W} strokeWidth="2.2" /><rect x="7" y="12" width="26" height="19" rx="3" fill={W} /><rect x="7" y="19" width="26" height="2" fill={D} /><rect x="18" y="17.5" width="4" height="5" rx="1" fill={D} /></> },
  globe: { label: 'Globe', art: <><circle cx="20" cy="20" r="12.5" fill={W} /><path d="M7.5 20 H32.5 M20 7.5 C13 13 13 27 20 32.5 M20 7.5 C27 13 27 27 20 32.5 M10 13.5 H30 M10 26.5 H30" fill="none" stroke={D} strokeWidth="1.3" /></> },
  plane: { label: 'Plane', art: <path d="M33 7 L7 17 L16 21 L19 31 L23 23 L30 27 Z" fill={W} /> },
  palm: { label: 'Palm tree', art: <><path d="M21 16 Q19 25 22 33 H18 Q16 24 19 16 Z" fill={W} /><path d="M20 16 Q12 8 5 13 Q13 12 18 17 Z M20 16 Q28 8 35 13 Q27 12 22 17 Z M20 16 Q13 15 8 22 Q15 18 20 18 Z M20 16 Q27 15 32 22 Q25 18 20 18 Z M20 16 Q20 9 25 6 Q22 11 22 16 Z" fill={W} /></> },
  // Under the stars.
  telescope: { label: 'Telescope', art: <><path d="M7 19 L27 9 L30 15 L10 25 Z" fill={W} /><path d="M27 9 L31 7 L34 13 L30 15 Z" fill={D} /><path d="M18 22 L13 33 M18 22 L23 33 M18 22 V33" stroke={W} strokeWidth="2" strokeLinecap="round" /></> },
  comet: { label: 'Shooting star', art: <><path d="M27 7 L28.8 11.3 L33.4 11.7 L29.9 14.7 L31 19.2 L27 16.8 L23 19.2 L24.1 14.7 L20.6 11.7 L25.2 11.3 Z" fill={W} /><path d="M21 17 L7 31 M24 21 L14 31 M18 15 L8 24" stroke={W} strokeWidth="2" strokeLinecap="round" /></> },
  planet: { label: 'Planet', art: <><circle cx="20" cy="20" r="9" fill={W} /><ellipse cx="20" cy="20" rx="16" ry="5" fill="none" stroke={W} strokeWidth="2" transform="rotate(-20 20 20)" /><path d="M12 17 Q20 21 28 16" fill="none" stroke={D} strokeWidth="1.4" /></> },
  stars: { label: 'Constellation', art: <><path d="M8 28 L15 17 L24 21 L32 10" fill="none" stroke={W} strokeWidth="1.3" /><circle cx="8" cy="28" r="2.6" fill={W} /><circle cx="15" cy="17" r="3.2" fill={W} /><circle cx="24" cy="21" r="2.4" fill={W} /><circle cx="32" cy="10" r="3" fill={W} /><circle cx="29" cy="30" r="1.4" fill={W} /><circle cx="10" cy="9" r="1.4" fill={W} /></> },
  // Together.
  hearts: { label: 'Two hearts', art: <><path d="M15 29 C5 22 6 13 11 13 C13.5 13 14.6 14.8 15 16 C15.4 14.8 16.5 13 19 13 C24 13 25 22 15 29 Z" fill={W} /><path d="M27 23 C20 18 21 11.5 24.5 11.5 C26.2 11.5 26.8 12.8 27 13.6 C27.2 12.8 27.8 11.5 29.5 11.5 C33 11.5 34 18 27 23 Z" fill={W} /></> },
  rings: { label: 'Rings', art: <><circle cx="15" cy="23" r="7.5" fill="none" stroke={W} strokeWidth="2.6" /><circle cx="25" cy="23" r="7.5" fill="none" stroke={W} strokeWidth="2.6" /><path d="M15 9 L17.5 12.5 L15 15.5 L12.5 12.5 Z" fill={W} /></> },
  // Films and music.
  clapper: { label: 'Clapperboard', art: <><rect x="7" y="16" width="26" height="16" rx="2" fill={W} /><path d="M7 14 L32 8 L33 12 L8 18 Z" fill={W} /><path d="M12 12.8 L15 16.3 M18 11.4 L21 14.9 M24 9.9 L27 13.4" stroke={D} strokeWidth="2.2" /><rect x="11" y="21" width="18" height="2" fill={D} /><rect x="11" y="26" width="11" height="2" fill={D} /></> },
  popcorn: { label: 'Popcorn', art: <><circle cx="14" cy="13" r="4.5" fill={W} /><circle cx="20" cy="10.5" r="5" fill={W} /><circle cx="26" cy="13" r="4.5" fill={W} /><path d="M10 15 H30 L27 33 H13 Z" fill={W} /><path d="M16 16 L17 32 M24 16 L23 32" stroke={D} strokeWidth="2.4" /></> },
  reel: { label: 'Film reel', art: <><circle cx="20" cy="20" r="13" fill={W} /><circle cx="20" cy="20" r="2" fill={D} />{[0, 72, 144, 216, 288].map((a) => <circle key={a} cx="20" cy="12" r="3.2" fill={D} transform={`rotate(${a} 20 20)`} />)}</> },
  note: { label: 'Music note', art: <><path d="M16 9 L30 6 V24" fill="none" stroke={W} strokeWidth="2.6" strokeLinejoin="round" /><path d="M16 9 V27" stroke={W} strokeWidth="2.6" /><path d="M16 9 L30 6 V11 L16 14 Z" fill={W} /><ellipse cx="12.5" cy="28" rx="4.5" ry="3.6" fill={W} /><ellipse cx="26.5" cy="25" rx="4.5" ry="3.6" fill={W} /></> },
  headphones: { label: 'Headphones', art: <><path d="M9 24 V19 A11 11 0 0 1 31 19 V24" fill="none" stroke={W} strokeWidth="2.6" /><rect x="6" y="21" width="7" height="11" rx="3" fill={W} /><rect x="27" y="21" width="7" height="11" rx="3" fill={W} /></> },
  guitar: { label: 'Guitar', art: <><path d="M26 14 L33 7" stroke={W} strokeWidth="3" strokeLinecap="round" /><path d="M31 5 L35 9" stroke={W} strokeWidth="2.4" strokeLinecap="round" /><path d="M24 13 L27 16 Q26 19 23 20 Q25 27 19 31 Q12 35 8 31 Q4 27 9 21 Q13 15 20 17 Q21 14 24 13 Z" fill={W} /><circle cx="15.5" cy="24.5" r="3" fill={D} /></> },
};
export const AVATAR_IDS = Object.keys(AVATAR_ART);
/** The pictures given out automatically. Kept to the first twelve for good, so adding drawings never changes anyone's picture. */
const AUTO_IDS = AVATAR_IDS.slice(0, 12);

/**
 * Flags are the phone's own flag pictures (no drawings to download). A flag is written 'flag:IN'.
 * They look a little different on an iPhone and an Android phone; a Windows computer shows the two letters.
 */
const FLAG_CODES =
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(
    ' ',
  );
const isFlag = (art: string) => /^flag:[A-Z]{2}$/.test(art);
const flagEmoji = (code: string) => String.fromCodePoint(...[...code].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
function flagName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
}
/** A person's own photo: 'photo' as the picture, with the photo itself kept small beside it. */
export const PHOTO = 'photo';

/** The picture to show for a member: the one they chose, else one picked steadily from their id. */
export function avatarOf(member: Pick<Member, 'id' | 'avatar'> & { photo?: string }): string {
  if (member.avatar in AVATAR_ART || isFlag(member.avatar)) return member.avatar;
  if (member.avatar === PHOTO && member.photo) return PHOTO;
  let sum = 0;
  for (const ch of member.id) sum = (sum * 31 + ch.charCodeAt(0)) % 9973;
  return AUTO_IDS[sum % AUTO_IDS.length]!;
}

const BG: Record<MemberColor, string> = {
  ember: 'var(--m-ember)',
  glacier: 'var(--m-glacier)',
  moss: 'var(--m-moss)',
  plum: 'var(--m-plum)',
  gold: 'var(--m-gold)',
  slate: 'var(--m-slate)',
};
const SIZES = { sm: 'size-7', md: 'size-10', lg: 'size-14', xl: 'size-20' } as const;

export function AvatarArt({ art, color, photo, moving, size = 'md', dim, speaking, className }: { art: string; color: MemberColor; photo?: string; /** The address of their moving picture, where it should play. */ moving?: string; size?: keyof typeof SIZES; dim?: boolean; speaking?: boolean; className?: string }) {
  return (
    <span className={cx('relative inline-flex shrink-0', SIZES[size], dim && 'opacity-40', className)} aria-hidden>
      {/* Rings that spread out while this person is talking. */}
      {speaking && (
        <>
          <span className="speak-ring absolute inset-0 rounded-full" style={{ background: BG[color] }} />
          <span className="speak-ring absolute inset-0 rounded-full [animation-delay:0.9s]" style={{ background: BG[color] }} />
        </>
      )}
      {art === PHOTO && moving ? (
        <img src={moving} alt="" draggable={false} className="relative size-full rounded-full object-cover" style={{ background: BG[color] }} />
      ) : (
      <svg viewBox="0 0 40 40" className="relative size-full rounded-full" style={{ background: BG[color] }}>
        {art === PHOTO && photo ? (
          <image href={photo} width="40" height="40" preserveAspectRatio="xMidYMid slice" />
        ) : isFlag(art) ? (
          <text x="20" y="21.5" fontSize="23" textAnchor="middle" dominantBaseline="central">
            {flagEmoji(art.slice(5))}
          </text>
        ) : (
          (AVATAR_ART[art] ?? AVATAR_ART.peak!).art
        )}
      </svg>
      )}
    </span>
  );
}

/** A member's picture, wherever a member is shown. */
export function MemberAvatar({ member, ...rest }: { member: Pick<Member, 'id' | 'avatar' | 'color'> & { photo?: string }; size?: keyof typeof SIZES; dim?: boolean; speaking?: boolean; className?: string }) {
  return <AvatarArt art={avatarOf(member)} color={member.color} photo={member.photo} {...rest} />;
}

/**
 * A member's picture where a moving one is allowed to move: the map and their profile. Give it the
 * trip, so it can fetch the file; until the file is on this phone it shows the still picture.
 */
export function MovingAvatar({ trip, clip, ...rest }: Parameters<typeof AvatarArt>[0] & { trip: string; clip?: string }) {
  const url = useClipUrl(trip, rest.art === PHOTO ? clip : undefined);
  return <AvatarArt {...rest} moving={url || undefined} />;
}

/**
 * Record a moving picture: the front camera in a round frame, one button, three seconds. Then a look
 * at the result before it is used.
 */
function ClipRecorder({ color, onDone, onCancel }: { color: MemberColor; onDone: (made: { gif: Blob; still: string }) => void; onCancel: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'opening' | 'ready' | 'recording' | 'making' | 'made'>('opening');
  const [progress, setProgress] = useState(0);
  const [problem, setProblem] = useState('');
  const [made, setMade] = useState<{ gif: Blob; still: string; url: string } | null>(null);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let gone = false;
    openCamera()
      .then(async (opened) => {
        stream = opened;
        if (gone) return opened.getTracks().forEach((t) => t.stop());
        if (video.current) {
          video.current.srcObject = opened;
          await video.current.play().catch(() => undefined);
        }
        setState('ready');
      })
      .catch((err: Error) => setProblem(err.message));
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  useEffect(() => () => void (made && URL.revokeObjectURL(made.url)), [made]);

  async function record() {
    if (!video.current) return;
    setProblem('');
    setProgress(0);
    setState('recording');
    try {
      const result = await recordClip(video.current, (done) => (setProgress(done), done === 1 && setState('making')));
      setMade({ ...result, url: URL.createObjectURL(result.gif) });
      setState('made');
    } catch (err) {
      setProblem((err as Error).message || 'That did not work. Try again.');
      setState('ready');
    }
  }

  const seconds = CLIP_MS / 1000;
  return (
    <div className="mt-3 rounded-lg border-2 border-line p-3" role="group" aria-label="Record a moving picture">
      <div className="flex items-center gap-4">
        <span className="relative inline-flex size-28 shrink-0 overflow-hidden rounded-full" style={{ background: BG[color] }}>
          {/* The live camera, shown as a mirror. Kept in place under the result so the camera stays ready for another try. */}
          <video ref={video} muted playsInline className="size-full -scale-x-100 object-cover" aria-label="Camera preview" />
          {state === 'made' && made && <img src={made.url} alt="Your moving picture" className="absolute inset-0 size-full object-cover" />}
        </span>
        <div className="min-w-0 flex-1 text-sm">
          {problem ? (
            <p className="font-semibold text-danger">{problem}</p>
          ) : state === 'opening' ? (
            <p className="text-ink-soft">Starting the camera…</p>
          ) : state === 'ready' ? (
            <p className="text-ink-soft">Hold the phone so your face fills the circle, then record. It takes {seconds} seconds. No sound is recorded.</p>
          ) : state === 'recording' ? (
            <p className="font-semibold" role="status">Recording… {Math.max(1, Math.ceil(seconds * (1 - progress)))}</p>
          ) : state === 'making' ? (
            <p className="font-semibold" role="status">Making your picture…</p>
          ) : (
            <p className="text-ink-soft">This is how it will look on the map. {made ? `${Math.round(made.gif.size / 1000)} KB.` : ''}</p>
          )}
          {state === 'recording' && (
            <div className="mt-2 h-2 overflow-hidden rounded-sm bg-wash">
              <div className="h-full origin-left bg-ink" style={{ transform: `scaleX(${progress})` }} />
            </div>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {state === 'made' && made ? (
          <>
            <button type="button" className="h-11 rounded-md bg-ink px-4 font-semibold text-snow active:opacity-85" onClick={() => onDone({ gif: made.gif, still: made.still })}>
              Use this
            </button>
            <button type="button" className="h-11 rounded-md bg-wash px-4 font-semibold active:bg-line" onClick={() => (setMade(null), setState('ready'))}>
              Try again
            </button>
          </>
        ) : (
          <button type="button" disabled={state !== 'ready'} className="h-11 rounded-md bg-ink px-4 font-semibold text-snow active:opacity-85 disabled:opacity-40" onClick={() => void record()}>
            Record {seconds} seconds
          </button>
        )}
        <button type="button" className="h-11 rounded-md px-3 font-semibold text-ink-soft underline decoration-line decoration-2 underline-offset-4" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}

/** Turn a photo from the phone into a small square picture (about 6 KB), so it travels with the trip like any other change. */
export async function photoFromFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot prepare the photo.');
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 128, 128);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', 0.72);
}

const COLOR_LABEL: Record<MemberColor, string> = { ember: 'Red', glacier: 'Blue', moss: 'Green', plum: 'Purple', gold: 'Gold', slate: 'Grey' };
const COLORS = Object.keys(BG) as MemberColor[];

/** How many drawings are offered before "more". With the photo and "more" tiles that makes two tidy rows of six. */
const FIRST = 10;

/**
 * Choose a picture. To keep it calm, only ten drawings show at first, each on a different colour so
 * they look like finished pictures; then a tile for your own photo and one that opens the rest
 * (every drawing, and every national flag, with a search box). Under them, the background colour.
 */
export function PicturePicker({
  art,
  color,
  photo = '',
  onChange,
  taken = [],
  moving,
}: {
  art: string;
  color: MemberColor;
  photo?: string;
  /** `clip` comes with a change of photo: a new recording, or null when a plain photo replaces a moving one. */
  onChange: (next: { art: string; color: MemberColor; photo?: string; clip?: Blob | null }) => void;
  taken?: MemberColor[];
  /** Where a moving picture can be recorded: the address of the current one ('' = none). Leave out to not offer it. */
  moving?: string;
}) {
  const [recording, setRecording] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const gifFile = useRef<HTMLInputElement>(null);

  async function onGif(chosen: File | undefined) {
    if (!chosen) return;
    setProblem('');
    setPreparing(true);
    try {
      const { gif, still } = await clipFromFile(chosen);
      onChange({ art: PHOTO, color, photo: still, clip: gif });
    } catch (err) {
      setProblem((err as Error).message || 'That GIF could not be used. Try another one.');
    }
    setPreparing(false);
  }
  const [more, setMore] = useState(false);
  const [tab, setTab] = useState<'drawings' | 'flags'>('drawings');
  const [find, setFind] = useState('');
  const [problem, setProblem] = useState('');
  const file = useRef<HTMLInputElement>(null);
  // The chosen picture is always among the first shown, wherever it sits in the full list.
  const first = useMemo(() => {
    const ids = AVATAR_IDS.slice(0, FIRST);
    return art in AVATAR_ART && !ids.includes(art) ? [art, ...ids.slice(0, FIRST - 1)] : ids;
  }, [art]);
  const flags = useMemo(() => FLAG_CODES.map((code) => ({ code, name: flagName(code) })).sort((a, b) => a.name.localeCompare(b.name)), []);
  const wanted = find.trim().toLowerCase();
  const shownFlags = wanted ? flags.filter((f) => f.name.toLowerCase().includes(wanted) || f.code.toLowerCase() === wanted) : flags;
  const hidden = AVATAR_IDS.length - FIRST + FLAG_CODES.length;

  async function onPhoto(chosen: File | undefined) {
    if (!chosen) return;
    // A GIF picked through the photo tile is meant to move, where moving pictures are offered.
    if (moving !== undefined && (chosen.type === 'image/gif' || /\.gif$/i.test(chosen.name))) return onGif(chosen);
    setProblem('');
    try {
      onChange({ art: PHOTO, color, photo: await photoFromFile(chosen), clip: null });
    } catch {
      setProblem('That photo could not be used. Try another one.');
    }
  }

  const tile = (id: string, i: number) => {
    const selected = id === art;
    // Unselected ones each get their own colour; the selected one shows the colour you chose.
    const shown = selected ? color : COLORS[i % COLORS.length]!;
    return (
      <button
        key={id}
        type="button"
        role="radio"
        aria-checked={selected}
        aria-label={isFlag(id) ? `Flag of ${flagName(id.slice(5))}` : AVATAR_ART[id]!.label}
        onClick={() => onChange({ art: id, color: selected ? color : shown, photo })}
        className={cx('flex aspect-square items-center justify-center rounded-full border-[3px] p-0.5 transition-transform duration-100', selected ? 'scale-110 border-ink' : 'border-transparent active:scale-95')}
      >
        <AvatarArt art={id} color={shown} className="!size-full" />
      </button>
    );
  };

  return (
    <div>
      <div role="radiogroup" aria-label="Picture" className="grid grid-cols-6 gap-2">
        {/* A flag that is the current picture has no place among the drawings, so it leads the row. */}
        {isFlag(art) && tile(art, 0)}
        {first.slice(0, isFlag(art) ? FIRST - 1 : FIRST).map(tile)}
        <button
          type="button"
          role="radio"
          aria-checked={art === PHOTO}
          aria-label={photo ? 'Your photo. Tap to choose another' : 'Use a photo of your own'}
          onClick={() => (photo && art !== PHOTO ? onChange({ art: PHOTO, color, photo }) : file.current?.click())}
          className={cx('flex aspect-square items-center justify-center rounded-full border-[3px] p-0.5', art === PHOTO ? 'scale-110 border-ink' : 'border-transparent active:scale-95')}
        >
          {photo ? <AvatarArt art={PHOTO} photo={photo} moving={moving || undefined} color={color} className="!size-full" /> : <span className="flex size-full items-center justify-center rounded-full border-2 border-dashed border-ink-soft text-ink-soft"><Camera className="size-5" aria-hidden /></span>}
        </button>
        <button type="button" onClick={() => setMore((open) => !open)} aria-expanded={more} className="flex aspect-square items-center justify-center rounded-full bg-wash text-xs font-bold leading-tight active:bg-line">
          {more ? 'Less' : `+${hidden}`}
        </button>
      </div>
      <input ref={file} type="file" accept="image/*" className="hidden" onChange={(e) => (void onPhoto(e.target.files?.[0]), (e.target.value = ''))} />
      <p className="mt-2 text-sm text-ink-soft">
        {photo ? (
          <button type="button" className="font-semibold underline decoration-line decoration-2 underline-offset-4" onClick={() => file.current?.click()}>
            Change your photo
          </button>
        ) : (
          <>The camera tile uses a photo of your own. </>
        )}
        {!more && ` +${hidden} opens more drawings and every national flag.`}
      </p>
      {moving !== undefined && !recording && (
        <div className="mt-3">
          <p className="text-sm font-semibold">{moving ? 'Your picture moves on the map' : 'Or a moving picture, playing on the map'}</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            <button type="button" className="inline-flex h-11 items-center gap-2 rounded-md bg-wash px-3.5 text-sm font-semibold active:bg-line" onClick={() => setRecording(true)}>
              <Video className="size-4" aria-hidden /> {moving ? 'Record a new one' : 'Record one'}
            </button>
            <button type="button" disabled={preparing} className="inline-flex h-11 items-center gap-2 rounded-md bg-wash px-3.5 text-sm font-semibold active:bg-line disabled:opacity-50" onClick={() => gifFile.current?.click()}>
              <ImageUp className="size-4" aria-hidden /> {preparing ? 'Preparing…' : 'Choose a GIF'}
            </button>
          </div>
          <input ref={gifFile} type="file" accept="image/gif,.gif" className="hidden" aria-label="GIF file" onChange={(e) => (void onGif(e.target.files?.[0]), (e.target.value = ''))} />
        </div>
      )}
      {recording && (
        <ClipRecorder
          color={color}
          onCancel={() => setRecording(false)}
          onDone={({ gif, still }) => {
            setRecording(false);
            onChange({ art: PHOTO, color, photo: still, clip: gif });
          }}
        />
      )}
      {problem && <p className="mt-1 text-sm font-semibold text-danger">{problem}</p>}

      {more && (
        <div className="mt-3 rounded-lg border-2 border-line p-3">
          <div className="mb-3 grid grid-cols-2 gap-1 rounded-md bg-wash p-1" role="tablist" aria-label="More pictures">
            {(['drawings', 'flags'] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cx('h-9 rounded text-sm font-semibold', tab === t ? 'bg-paper shadow-sm' : 'text-ink-soft')}>
                {t === 'drawings' ? `Drawings (${AVATAR_IDS.length})` : `Flags (${FLAG_CODES.length})`}
              </button>
            ))}
          </div>
          {tab === 'drawings' ? (
            <div role="radiogroup" aria-label="All drawings" className="grid grid-cols-6 gap-2">
              {AVATAR_IDS.map(tile)}
            </div>
          ) : (
            <>
              <label className="mb-2 flex h-11 items-center gap-2 rounded-md border-2 border-line bg-paper px-3">
                <Search className="size-4 shrink-0 text-ink-soft" aria-hidden />
                <input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a country" aria-label="Find a country" className="min-w-0 flex-1 bg-transparent outline-none" />
              </label>
              <div role="radiogroup" aria-label="Flags" className="grid max-h-56 grid-cols-6 gap-2 overflow-y-auto overscroll-contain p-1">
                {shownFlags.map((f) => tile(`flag:${f.code}`, 5))}
              </div>
              {shownFlags.length === 0 && <p className="py-3 text-center text-sm text-ink-soft">No country by that name.</p>}
            </>
          )}
        </div>
      )}
      <div role="radiogroup" aria-label="Background colour" className="mt-3 flex items-center gap-2">
        <span className="mr-1 text-sm text-ink-soft">Colour</span>
        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={c === color}
            aria-label={`${COLOR_LABEL[c]}${taken.includes(c) && c !== color ? ', used by someone else' : ''}`}
            onClick={() => onChange({ art, color: c })}
            className={cx('flex size-11 items-center justify-center rounded-full border-[3px]', c === color ? 'border-ink' : 'border-transparent')}
          >
            <span className={cx('block size-7 rounded-full', taken.includes(c) && c !== color && 'opacity-40')} style={{ background: BG[c] }} />
          </button>
        ))}
      </div>
    </div>
  );
}
