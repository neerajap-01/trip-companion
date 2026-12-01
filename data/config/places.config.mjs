// Places to resolve from OpenStreetMap.
// `names` is a case-insensitive regex matched against name / name:en / alt_name / old_name
// (several spellings on purpose). The search runs inside `region` (bbox below).
// `pick` pins the OSM element when the search returns several candidates; the
// script fails if the pinned element is NOT among the search results, so a pin can
// never silently bypass the name search.
// `note` is carried into places.json.

export const REGIONS = {
  kathmandu: [27.62, 85.22, 27.78, 85.45], // south, west, north, east
  pokhara: [28.13, 83.9, 28.3, 84.08],
  trek: [28.15, 83.6, 28.6, 83.98],
};

export const PLACES = [
  // Kathmandu
  { id: 'kathmandu-thamel', name: 'Kathmandu (Thamel)', kind: 'city', region: 'kathmandu', names: 'thamel|ठमेल', filter: 'place', pick: 'node/1349697740' },
  { id: 'tribhuvan-airport', name: 'Tribhuvan International Airport', kind: 'airport', region: 'kathmandu', names: 'tribhuvan international|त्रिभुवन अन्तर्राष्ट्रिय', filter: 'aeroway=aerodrome', pick: 'way/118505122' },
  { id: 'kathmandu-tourist-bus-stop', name: 'Kathmandu tourist bus stop (Pokhara buses)', kind: 'bus-station', region: 'kathmandu', names: 'pokhara tourist bus|tourist bus', filter: 'highway=bus_stop|amenity=bus_station', pick: 'node/5864596986',
    note: 'OSM bus stop tagged name:en="Pokhara Tourist Bus" on Pushpalal Path (Kantipath area). Departure point for your specific operator not verified.' },

  // Pokhara
  { id: 'pokhara', name: 'Pokhara', kind: 'city', region: 'pokhara', names: '^pokhara$|^पोखरा$', filter: 'place', pick: 'node/29922899' },
  { id: 'pokhara-lakeside', name: 'Pokhara Lakeside', kind: 'city', region: 'pokhara', names: '^lakeside (road|marg)$', filter: 'highway', pick: 'way/591300129',
    note: 'OSM has no place node for Lakeside; this is the centre of the "Lakeside Road" way. Lakeside is a ~2 km strip along Phewa Lake.' },
  { id: 'pokhara-airport', name: 'Pokhara International Airport (PHH)', kind: 'airport', region: 'pokhara', names: 'pokhara international airport|पोखरा अन्तराष्ट्रिय', filter: 'aeroway=aerodrome', pick: 'way/364334224' },
  { id: 'pokhara-old-airport', name: 'Pokhara Airport, old domestic (PKR)', kind: 'airport', region: 'pokhara', names: '^pokhara airport$', filter: 'aeroway=aerodrome', pick: 'way/126708147',
    note: 'Older domestic aerodrome next to the city centre. Rising Nepal (21 Jan 2025, https://risingnepaldaily.com/news/55753): scheduled domestic flights incl. Kathmandu moved to Pokhara International (PHH) on 1 Jan 2023; only Jomsom flights, helicopters and ultralights use the old airport. Check your ticket.' },

  // Road head / approach
  { id: 'nayapul', name: 'Nayapul', kind: 'trailhead', region: 'trek', names: '^naya ?pul$', filter: 'place', pick: 'node/293719256',
    note: 'A second OSM hamlet called "Naya Pul" exists far east (28.328, 83.893); not this one.' },
  { id: 'birethanti', name: 'Birethanti', kind: 'village', region: 'trek', names: 'birethanti', filter: 'place', pick: 'node/293718991' },
  { id: 'siwai', name: 'Siwai', kind: 'trailhead', region: 'trek', names: 'siwai|sewai', filter: 'place', pick: 'node/4475423119' },
  { id: 'kimche', name: 'Kimche', kind: 'village', region: 'trek', names: 'kimche|kimchi', filter: 'place', pick: 'node/1383015207' },
  { id: 'ghandruk', name: 'Ghandruk', kind: 'village', region: 'trek', names: 'gh?andruk|घान्द्रुक', filter: 'place', pick: 'node/388572114' },

  // ABC trail
  { id: 'komrong-danda', name: 'Komrong (Kimrong) Danda', kind: 'lodge-cluster', region: 'trek', names: 'komrong|kimrong danda|kimorong danda', filter: 'place', pick: 'node/1747827110' },
  { id: 'kimrong-khola', name: 'Kimrong Khola', kind: 'lodge-cluster', region: 'trek', names: 'kimrong kh?o?h?la|kimorong khola|kimrong kohla', filter: 'place', pick: 'node/2291204206' },
  { id: 'chhomrong', name: 'Chhomrong', kind: 'village', region: 'trek', names: 'chh?om?rong|chomrong|chhomrung|chomrung', filter: 'place', pick: 'node/293722508',
    note: 'OSM has two Chhomrong nodes. This is the upper one (hamlet, DEM ~2,190 m) where the trail from Jhinu/Kimrong arrives. The other node (village, node/5858824233) sits lower in the village (DEM ~1,990 m) although both carry ele=2160.' },
  { id: 'lower-sinuwa', name: 'Lower Sinuwa (Bhanuwa)', kind: 'lodge-cluster', region: 'trek', names: 'bhanuwa|lower sinuwa', filter: 'place', pick: 'node/3424902285',
    note: 'OSM names this "Bhanuwa (Lower Sinuwa)".' },
  { id: 'upper-sinuwa', name: 'Upper Sinuwa', kind: 'lodge-cluster', region: 'trek', names: '^sinuwa$|^sinuwa \\(', filter: 'place', pick: 'node/293722510',
    note: 'OSM node is just "Sinuwa" (name:en "Sinuwa (2340)") with the Sinuwa lodges next to it; it is above Bhanuwa/Lower Sinuwa, so treated as Upper Sinuwa (inferred from position and lodges).' },
  { id: 'bamboo', name: 'Bamboo', kind: 'lodge-cluster', region: 'trek', names: 'bamboo', filter: 'place', pick: 'node/293722511' },
  { id: 'dovan', name: 'Dovan', kind: 'lodge-cluster', region: 'trek', names: 'dovan|dobhan|doban', filter: 'place', pick: 'node/293725458',
    note: 'OSM also has "Upper Doban" (node/6966300011) ~500 m further up.' },
  { id: 'himalaya', name: 'Himalaya', kind: 'lodge-cluster', region: 'trek', names: '^himalaya$|^himalaya hotel', filter: 'place', pick: 'node/293725459' },
  { id: 'hinku-cave', name: 'Hinku Cave', kind: 'activity', region: 'trek', names: 'hinku|hinko', filter: 'natural=cave_entrance', pick: 'node/1382932111',
    note: 'Landmark (rock overhang) on the trail; not a lodge stop.' },
  { id: 'deurali', name: 'Deurali', kind: 'lodge-cluster', region: 'trek', names: '^deurali', filter: 'place', pick: 'node/293725461',
    note: 'Many "Deurali" exist in OSM (it means "pass"); this is the one in the Modi Khola valley above Himalaya.' },
  { id: 'mbc', name: 'Machhapuchhre Base Camp (MBC)', kind: 'base-camp', region: 'trek', names: 'machh?a?puchh?h?a?re base|machapuchare base|mbc', filter: '', pick: 'way/620058338' },
  { id: 'abc', name: 'Annapurna Base Camp (ABC)', kind: 'base-camp', region: 'trek', names: 'annapurna base camp|^abc$', filter: '', pick: 'way/620058337' },

  // Way out
  { id: 'jhinu-danda', name: 'Jhinu Danda', kind: 'village', region: 'trek', names: 'jhinu|jhinnu|jinu', filter: 'place', pick: 'node/293722563' },
  { id: 'jhinu-hot-springs', name: 'Jhinu hot springs', kind: 'hot-spring', region: 'trek', names: 'jhinu hot|jinu hot|hot ?spring', filter: 'natural=hot_spring', pick: 'node/881809317' },
  { id: 'samrung', name: 'Samrung', kind: 'village', region: 'trek', names: 'samrung|samrong', filter: 'place', pick: 'node/293722564' },
  { id: 'new-bridge', name: 'New Bridge', kind: 'village', region: 'trek', names: 'new bridge|naya pul', filter: 'place', pick: 'node/293718994' },

  // Alternative exit
  { id: 'landruk', name: 'Landruk', kind: 'village', region: 'trek', names: 'landruk', filter: 'place', pick: 'node/987557830' },
  { id: 'tolka', name: 'Tolka', kind: 'village', region: 'trek', names: 'tolka', filter: 'place', pick: 'node/987557837' },
  { id: 'pothana', name: 'Pothana', kind: 'village', region: 'trek', names: 'pothana', filter: 'place', pick: 'node/988616553' },
  { id: 'australian-camp', name: 'Australian Camp', kind: 'lodge-cluster', region: 'trek', names: 'australian', filter: 'place', pick: 'node/1366597402' },
  { id: 'dhampus', name: 'Dhampus', kind: 'village', region: 'trek', names: '^dhampus$', filter: 'place', pick: 'node/988616263' },
  { id: 'kande', name: 'Kande', kind: 'trailhead', region: 'trek', names: '^kande$|^kade$', filter: 'place', pick: 'node/6976485209',
    note: 'OSM name is "Kade" with name:en "Kande".' },

  // Kushma
  { id: 'kushma', name: 'Kushma', kind: 'city', region: 'trek', names: 'kushma|kusma|कुश्मा', filter: 'place', pick: 'node/3385063307' },
  { id: 'the-cliff-bungee', name: 'The Cliff (Kushma bungee)', kind: 'activity', region: 'trek', names: '^the cliff$|bungee|bungy', filter: '', pick: 'node/13055717501',
    note: 'OSM node tagged attraction=bungee_jumping, website thecliffnepal.com. The bungee footbridge is way/870647006.' },
];

// Known in the itinerary but NOT resolvable from OSM; listed in places.json as unverified.
export const UNRESOLVED = [
  { id: 'pokhara-tourist-bus-park', name: 'Pokhara Tourist Bus Park', why: 'No OSM feature named "Tourist Bus Park/Station" in Pokhara (Overpass regex "tourist" and Nominatim both searched). Coordinates not guessed.',
    research: 'Kathmandu Post, 6 Sep 2026: "The tourist bus park at Mustang Chowk in Pokhara" (https://kathmandupost.com/money/2026/09/06/prithvi-highway-collapse-leaves-pokhara-s-tourist-buses-idle-as-air-traffic-soars). An older Republica piece mentions Rastra Bank Chowk. Same article reports a Prithvi Highway (Kathmandu-Pokhara) landslide blockage in Sep 2026: re-check road status before booking the 5 Dec bus.' },
];
