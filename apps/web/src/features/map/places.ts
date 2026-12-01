import placesJson from '@/data/places.json';

export interface Place {
  id: string;
  name: string;
  kind: string;
  lat: number;
  lon: number;
  ele: number;
}

export const PLACES = placesJson as Place[];
export const PLACE_BY_ID = new Map(PLACES.map((p) => [p.id, p]));

const simplify = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Every way someone might type a place: "Machhapuchhre Base Camp (MBC)" answers to the full name, the part before the brackets, and "MBC". */
const NAMES = new Map<string, Place>();
for (const place of PLACES) {
  const inBrackets = /\(([^)]+)\)/.exec(place.name)?.[1];
  for (const form of [place.name, place.name.replace(/\s*\([^)]*\)/g, ''), inBrackets, place.id.replace(/-/g, ' ')]) {
    if (form && !NAMES.has(simplify(form))) NAMES.set(simplify(form), place);
  }
}
for (const [alias, id] of [['abc', 'abc'], ['annapurna base camp', 'abc'], ['mbc', 'mbc'], ['machhapuchhre base camp', 'mbc'], ['kathmandu', 'kathmandu-thamel'], ['thamel', 'kathmandu-thamel'], ['sinuwa', 'upper-sinuwa'], ['pokhara', 'pokhara-lakeside']] as const) {
  const place = PLACE_BY_ID.get(id);
  if (place) NAMES.set(alias, place);
}

/** The known place a typed name refers to, if any. */
export const findPlace = (text: string): Place | undefined => NAMES.get(simplify(text));

/** Short names to suggest while typing. */
export const PLACE_SUGGESTIONS = PLACES.map((p) => p.name.replace(/\s*\([^)]*\)/g, ''));
