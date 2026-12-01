import { Backpack, BatteryCharging, BedDouble, Cookie, Cross, Droplets, Flashlight, Footprints, Glasses, HeartPulse, Package, Pill, Plug, Shirt, Wallet, type LucideIcon } from 'lucide-react';

/** Where a packing item goes, in the order the headings are shown on the Packing list. */
export const PACKING_CATEGORIES = ['Clothes', 'Feet', 'Sleep', 'Gear', 'Light and power', 'Health', 'Wash and skin', 'Money and papers', 'Food', 'Other'] as const;
export type PackingCategory = (typeof PACKING_CATEGORIES)[number];

/** The icon beside each heading. A row can have a more exact one (a plug for a charger). */
export const CATEGORY_ICON: Record<PackingCategory, LucideIcon> = {
  Clothes: Shirt,
  Feet: Footprints,
  Sleep: BedDouble,
  Gear: Backpack,
  'Light and power': BatteryCharging,
  Health: Pill,
  'Wash and skin': Droplets,
  'Money and papers': Wallet,
  Food: Cookie,
  Other: Package,
};

/**
 * Words that say what an item is. Read top to bottom and the first match wins, so the order matters:
 * "sleeping bag" must be seen before anything that would take "bag", and "sanitiser gel" is for
 * washing, not medicine, so washing comes before health.
 */
const RULES: { category: PackingCategory; icon: LucideIcon; words: string[] }[] = [
  { category: 'Sleep', icon: BedDouble, words: ['sleeping bag', 'sleeping mat', 'pillow', 'earplug', 'eye mask'] },
  { category: 'Gear', icon: Glasses, words: ['sunglasses', 'glacier glasses', 'goggles'] },
  { category: 'Feet', icon: Footprints, words: ['sock', 'boot', 'shoe', 'sandal', 'slipper', 'flip flop', 'crocs', 'microspike', 'crampon', 'gaiter', 'insole'] },
  {
    category: 'Clothes',
    icon: Shirt,
    words: ['jacket', 'fleece', 'thermal', 'trouser', 'pant', 'shorts', 't-shirt', 'tshirt', 'tee', 'shirt', 'hat', 'cap', 'beanie', 'buff', 'neck warmer', 'balaclava', 'glove', 'mitten', 'underwear', 'innerwear', 'sweater', 'hoodie', 'vest', 'poncho', 'down'],
  },
  { category: 'Light and power', icon: Flashlight, words: ['headlamp', 'head torch', 'torch', 'flashlight'] },
  { category: 'Light and power', icon: BatteryCharging, words: ['power bank', 'powerbank', 'battery', 'batteries', 'solar'] },
  { category: 'Light and power', icon: Plug, words: ['charger', 'cable', 'adapter', 'adaptor', 'plug', 'extension'] },
  {
    category: 'Gear',
    icon: Backpack,
    words: ['memory card', 'sd card', 'camera', 'backpack', 'daypack', 'rucksack', 'duffel', 'duffle', 'rain cover', 'pole', 'bottle', 'bladder', 'purification', 'purifier', 'filter', 'dry bag', 'zip bag', 'ziplock', 'zip lock', 'umbrella', 'knife', 'whistle', 'lock'],
  },
  { category: 'Money and papers', icon: Wallet, words: ['cash', 'money', 'wallet', 'rupee', 'dollar', 'card', 'passport', 'permit', 'tims', 'visa', 'insurance', 'photo', 'photocopy', 'photocopies', 'ticket', 'id'] },
  { category: 'Food', icon: Cookie, words: ['snack', 'chocolate', 'energy bar', 'bar', 'nut', 'dry fruit', 'biscuit', 'cookie', 'candy', 'toffee', 'tea', 'coffee', 'electrolyte'] },
  {
    category: 'Wash and skin',
    icon: Droplets,
    words: ['sunscreen', 'sun cream', 'sunblock', 'vaseline', 'lip balm', 'moisturiser', 'moisturizer', 'cold cream', 'sanitiser', 'sanitizer', 'wet wipe', 'wipe', 'towel', 'soap', 'shampoo', 'toothbrush', 'toothpaste', 'toilet paper', 'tissue', 'deodorant', 'shower gel', 'comb'],
  },
  { category: 'Health', icon: Cross, words: ['first aid', 'antiseptic', 'plaster', 'band-aid', 'band aid', 'bandaid', 'bandage', 'blister', 'crepe'] },
  { category: 'Health', icon: HeartPulse, words: ['oximeter', 'thermometer', 'inhaler'] },
  {
    category: 'Health',
    icon: Pill,
    words: ['medicine', 'medication', 'paracetamol', 'ibuprofen', 'diamox', 'acetazolamide', 'ors', 'antacid', 'cetirizine', 'antihistamine', 'lozenge', 'spray', 'gel', 'tablet', 'pill', 'capsule', 'loperamide', 'antibiotic'],
  },
];

// One pattern per rule: a whole word or phrase, with an optional plural ending, never part of a longer word
// ("cap" in "cap", "caps", but not in "capsule"; "ors" but not in "colors").
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const MATCHERS = RULES.map((rule) => ({
  ...rule,
  pattern: new RegExp(`(^|[^a-z])(${rule.words.map(escape).join('|')})(s|es)?(?![a-z])`, 'i'),
}));

/** Which heading an item goes under, and its icon. Anything not recognised is "Other". */
export function packingKind(title: string): { category: PackingCategory; icon: LucideIcon } {
  const hit = MATCHERS.find((m) => m.pattern.test(title));
  return hit ? { category: hit.category, icon: hit.icon } : { category: 'Other', icon: Package };
}

/** Common things to carry on a trek in the Himalaya, most needed first. Shown as one-tap ideas. */
export const PACKING_IDEAS = [
  'Down jacket',
  'Rain jacket',
  'Fleece',
  'Thermal top',
  'Thermal bottoms',
  'Woollen socks',
  'Trekking boots',
  'Sleeping bag',
  'Headlamp',
  'Water bottle',
  'Sunglasses',
  'Sunscreen',
  'Power bank',
  'Trekking poles',
  'Warm hat',
  'Gloves',
  'Sun cap',
  'Buff',
  'Trekking trousers',
  'Quick-dry t-shirts',
  'Sandals',
  'Daypack',
  'Rain cover',
  'Spare batteries',
  'Water purification tablets',
  'Charger and cable',
  'Plug adapter',
  'Lip balm',
  'Wet wipes',
  'Hand sanitiser',
  'Toilet paper',
  'Quick-dry towel',
  'Paracetamol',
  'ORS sachets',
  'Diamox',
  'Band-aids',
  'Cash in rupees',
  'Snacks',
  'Dry bags',
  'Zip bags',
];

/**
 * Pasted or typed text as separate items: one per line or bullet, and with `commas`, one per comma too
 * (right for packing, "socks, gloves, hat"; wrong for a to-do like "Call Ram, ask about the jeep").
 * List marks at the start ("- ", "1. ", "[ ]") are dropped, and so are repeats.
 */
export function splitItems(text: string, commas: boolean): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text.split(commas ? /\r?\n|[•·▪●◦,;]/ : /\r?\n|[•·▪●◦]/)) {
    const item = raw
      .replace(/^\s*(?:[-*–+]|\d+[.)]|\[[ xX]?\])\s+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!item || seen.has(item.toLowerCase())) continue;
    seen.add(item.toLowerCase());
    out.push(item);
  }
  return out;
}
