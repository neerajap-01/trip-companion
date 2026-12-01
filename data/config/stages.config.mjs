// Trek days from seed/itinerary-draft.md. `path` is the sequence of place ids walked;
// each consecutive pair must be a leg in route.geojson (either direction).
// `sleep` is where the night is spent; the previous night for 7 Dec is Ghandruk (6 Dec).
export const PREVIOUS_NIGHT = { date: '2026-12-06', sleep: 'ghandruk' };

export const DAYS = [
  { date: '2026-12-07', plan: 'main', title: 'Ghandruk → Chhomrong', path: ['ghandruk', 'komrong-danda', 'kimrong-khola', 'chhomrong'], sleep: 'chhomrong' },
  { date: '2026-12-08', plan: 'main', title: 'Chhomrong → Bamboo', path: ['chhomrong', 'lower-sinuwa', 'upper-sinuwa', 'bamboo'], sleep: 'bamboo' },
  { date: '2026-12-09', plan: 'main', title: 'Bamboo → Himalaya', path: ['bamboo', 'dovan', 'himalaya'], sleep: 'himalaya' },
  { date: '2026-12-10', plan: 'A', title: 'Plan A: Himalaya → ABC in one push', path: ['himalaya', 'deurali', 'mbc', 'abc'], sleep: 'abc' },
  { date: '2026-12-10', plan: 'B', title: 'Plan B: Himalaya → MBC', path: ['himalaya', 'deurali', 'mbc'], sleep: 'mbc' },
  { date: '2026-12-11', plan: 'A', title: 'Plan A: rest day at ABC', path: ['abc'], sleep: 'abc', prev: 'abc' },
  { date: '2026-12-11', plan: 'B', title: 'Plan B: MBC → ABC pre-dawn for sunrise', path: ['mbc', 'abc'], sleep: 'abc', prev: 'mbc' },
  { date: '2026-12-12', plan: 'main', title: 'ABC → Bamboo', path: ['abc', 'mbc', 'deurali', 'himalaya', 'dovan', 'bamboo'], sleep: 'bamboo' },
  { date: '2026-12-13', plan: 'main', title: 'Bamboo → Jhinu Danda (+ hot springs)', path: ['bamboo', 'upper-sinuwa', 'lower-sinuwa', 'chhomrong', 'jhinu-danda'], sleep: 'jhinu-danda',
    side_trip: { title: 'Jhinu Danda → hot springs and back', path: ['jhinu-danda', 'jhinu-hot-springs', 'jhinu-danda'] } },
  { date: '2026-12-14', plan: 'jeep-siwai', title: 'Jhinu Danda → New Bridge → Siwai (jeep point), then jeep to Pokhara', path: ['jhinu-danda', 'samrung', 'new-bridge', 'siwai'], sleep: 'pokhara-lakeside' },
  { date: '2026-12-14', plan: 'jeep-ghandruk', title: 'Jhinu Danda → Ghandruk (jeep point), then jeep to Pokhara', path: ['jhinu-danda', 'ghandruk'], sleep: 'pokhara-lakeside' },
  { date: '2026-12-14', plan: 'alt-exit-kande', title: 'Alternative exit: Jhinu Danda → Landruk → Tolka → Pothana → Australian Camp → Kande (road)', path: ['jhinu-danda', 'landruk', 'tolka', 'pothana', 'australian-camp', 'kande'], sleep: 'pokhara-lakeside',
    note: 'Shown so its distance and climb can be compared with the jeep options; the walking part ends at the road at Kande.' },
];
