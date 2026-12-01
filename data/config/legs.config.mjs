// Walking legs, routed one by one between consecutive place ids (see places.config.mjs).
// `via` (optional) forces extra waypoints [lon, lat]; `profileParams` (optional) overrides
// BRouter profile variables for one leg. Every override must be justified in `note`.
export const LEGS = [
  // Ascent: Ghandruk -> ABC
  { from: 'ghandruk', to: 'komrong-danda' },
  { from: 'komrong-danda', to: 'kimrong-khola' },
  { from: 'kimrong-khola', to: 'chhomrong' },
  { from: 'chhomrong', to: 'lower-sinuwa' },
  { from: 'lower-sinuwa', to: 'upper-sinuwa' },
  { from: 'upper-sinuwa', to: 'bamboo' },
  { from: 'bamboo', to: 'dovan' },
  { from: 'dovan', to: 'himalaya' },
  { from: 'himalaya', to: 'deurali' },
  { from: 'deurali', to: 'mbc' },
  { from: 'mbc', to: 'abc' },
  // Way out
  { from: 'chhomrong', to: 'jhinu-danda', profileParams: { SAC_scale_limit: 4 },
    note: 'The direct Chhomrong-Jhinu stone-step trail is tagged sac_scale=alpine_hiking (T4) on OSM ways 744254813, 219995392, 1279026608, 1279026609; the default hiking-mountain profile forbids T4, which made BRouter detour 10.7 km via Kimrong Khola. Limit raised to T4 for this leg only.' },
  { from: 'jhinu-danda', to: 'jhinu-hot-springs' },
  { from: 'jhinu-danda', to: 'samrung' },
  { from: 'samrung', to: 'new-bridge' },
  { from: 'new-bridge', to: 'siwai' },
  // Optional: Jhinu -> Ghandruk (one of the jeep-point options on 14 Dec)
  { from: 'jhinu-danda', to: 'ghandruk' },
  // Alternative exit via Landruk to Kande
  { from: 'jhinu-danda', to: 'landruk' },
  { from: 'landruk', to: 'tolka' },
  { from: 'tolka', to: 'pothana' },
  { from: 'pothana', to: 'australian-camp' },
  { from: 'australian-camp', to: 'kande' },
];
