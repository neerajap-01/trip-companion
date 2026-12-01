# data/ — verified trek data pipeline

Everything here that someone might rely on at 4,000 m comes from a named source through a
re-runnable script (docs/PLAN.md §7). Nothing in `out/` is typed by hand except the research list in
`config/emergency.sources.mjs`, and even that is re-checked against its source pages by a script.

## Layout

```
config/   inputs a human edits: which OSM element is which place, legs, trek days, map region, emergency sources
scripts/  plain Node ESM (Node 25, built-in fetch, no npm deps)
out/      generated outputs (commit these, except *.pmtiles)
.cache/   every HTTP response, keyed by request (git-ignored)
.tools/   downloaded binaries: pmtiles CLI, @protomaps/basemaps package (git-ignored)
```

## Re-running

Run from `data/`, in this order (each step reads the previous step's output):

| Step | Command | Output | Network (first run only) |
|---|---|---|---|
| 1 | `node scripts/01-places.mjs` | `out/places.json`, `out/places-audit.json` | Overpass, Open Topo Data, Open-Meteo |
| 2 | `node scripts/02-route.mjs` | `out/route.geojson` | BRouter, Open Topo Data, Open-Meteo |
| 3 | `node scripts/03-stages.mjs` | `out/stages.json` | none |
| 4 | `node scripts/04-pois.mjs` | `out/pois.geojson` | Overpass |
| 5 | `node scripts/05-map-pack.mjs` | `out/trek-z15.pmtiles`, `out/trek-z14.pmtiles`, `out/map-pack.json`, `out/map-assets/` | GitHub, build.protomaps.com, npm |
| 6 | `node scripts/06-emergency.mjs` | `out/emergency.json` | the source pages |

- All scripts are idempotent. Every response is cached in `.cache/` and never re-fetched; delete
  the matching cache file (each has a `.meta.json` with its URL) or the whole folder to refresh.
- Requests use the generic User-Agent `trek-data-pipeline/1.0`, are spaced ≥1.1 s apart, back off
  on 429/5xx (honouring `Retry-After`), and fall back to Overpass mirrors
  (overpass-api.de → overpass.kumi.systems → overpass.private.coffee).
- Open-Meteo's free quota is 5,000 locations/hour; a cold run of step 2 uses ~4,000. If you hit a
  429 the script waits out `Retry-After` (up to 50 min) by itself.
- Map pack: the Protomaps build list is cached on first run, so re-runs keep the same build. To
  move to a newer build: `PROTOMAPS_BUILD=YYYYMMDD node scripts/05-map-pack.mjs` after deleting
  `out/trek-z*.pmtiles`. z13/z14 are cut locally from the z15 file. The script keeps z15 and z14
  and deletes z13 (sizes of all three are recorded in `map-pack.json`).
- `pdftotext` (poppler) is optional; without it, PDF sources in step 6 are reported as
  "not machine-checkable" and numbers found only in PDFs stay unconfirmed.

## Method notes

**Places.** Each place has a case-insensitive name regex with several spellings
(Chhomrong/Chomrong, Dovan/Dobhan/Doban, Machhapuchhre/Machapuchare …) searched by Overpass
inside a region bbox. `pick` in `config/places.config.mjs` pins the OSM element when several match;
the script fails if the pinned element is not among the search hits. `places-audit.json` lists every
candidate found. Ways use their centre point.

**Elevation.** `ele_m` = NASA SRTM GL1 30 m (Open Topo Data, bilinear) at the OSM point.
`ele_glo90` = Copernicus GLO-90 (Open-Meteo; nearest 90 m cell, no interpolation) and `ele_osm` =
the OSM `ele` tag, both kept for comparison; differences over 100 m are written to `ele_flag`.
A village spans tens of metres of height, so read `ele_m` as ±30 m.

**Route.** BRouter (`hiking-mountain` profile) routes each leg over OSM footpaths. The line is
densified to ≤30 m and each vertex gets the **median of three elevations**: SRTM30, GLO-90
**averaged over a 180 m window along the line**, and BRouter's own value. Why each step:
- SRTM30 has a void-fill artefact in the Modi Khola gorge between Deurali and MBC (up to +500 m
  over ~1.2 km); SRTM alone gives +1,167 m / −676 m for a leg with ~490 m net gain.
- GLO-90 from Open-Meteo is the nearest 90 m cell, so on steep slopes it jumps tens of metres
  between cells (raw GLO-90 gives 2–4× the ascent of the other sources on every leg). Averaging it
  over ±90 m, its own resolution, removes the steps. The first version of this script used raw
  GLO-90 in the median; where SRTM was broken the median then followed the noisy GLO-90, and
  Deurali → MBC still came out at +878 m / −362 m (kept as `*_median_raw_glo`).
- The median of three removes any single-source spike.

`ascent_m` / `descent_m` (what the app shows) use **10 m hysteresis** on that median profile: a
climb or drop is only counted once the elevation has moved ≥10 m from the last counted level.
`ascent_range_m` / `descent_range_m` are the min–max of three estimates that fail in different
ways: the recommended one, BRouter's elevation alone, and the median profile after a 100 m moving
average (which under-counts short ups and downs). Also kept per leg: `*_thr5` (5 m hysteresis),
`*_smoothed100`, `*_median_raw_glo` and `ascent_by_source` / `descent_by_source` (srtm30m,
glo90_smoothed, brouter, glo90_raw). Sanity checks per leg: line within 300 m of both places;
length ≤3× straight-line distance; SRTM30, smoothed GLO-90 and BRouter agreeing within 150 m of
ascent (expected warnings: Deurali → MBC, from the SRTM artefact, and Jhinu Danda → Ghandruk,
where the spread is 151 m). Distances are 2D lengths along OSM ways; published day distances are
often 10–20% longer (e.g. ABC → Bamboo: ours 13.8 km, Stingy Nomads 15.5 km).
One override: Chhomrong → Jhinu Danda allows SAC T4 paths (see `config/legs.config.mjs`).

**Ascent cross-check (25 Nov 2026).** Published per-day totals, compared with the sum of our legs
(recommended, range in brackets):

| Stretch | Published ascent / descent | Ours |
|---|---|---|
| Chhomrong → Dovan | 1,060 / 620 m, from lower Chhomrong ~140 m below our start (Explore) | 917 / 613 m |
| Dovan → Deurali | 760 / 80 m (Explore) | 730 / 73 m (666–744 / 11–87) |
| Deurali → MBC | 540 / 40 m (Explore); 483 / 57 m (Stingy Nomads) | 601 / 92 m (549–606 / 40–92) |
| MBC → ABC | 430 m (Explore, MBC–ABC–MBC 430 / 430); ~456 m (Stingy Nomads, MBC–ABC–MBC 456 / 456) | 427 / 0 m (397–427) |
| Deurali → ABC | 954 / 58 m (Stingy Nomads) | 1,028 / 92 m |
| MBC → Bamboo | 140 / 1,550 m (Explore) | 211 / 1,575 m |
| Bamboo → Jhinu Danda | 690 / 1,230 m (Explore) | 646 / 1,243 m |

Sources: Explore trip notes AS (https://www.explore.co.uk/trip-notes/AS/10971); Stingy Nomads
(https://stingynomads.com/annapurna-base-camp-trek-itinerary/). Neither says how its figures were
measured. Agreement is within ~10% everywhere except Deurali → MBC, where ours is 60–120 m higher
than both: treat that leg's ascent as 480–610 m. Read day totals as ±10–15%.

**Stages.** `config/stages.config.mjs` maps each itinerary day (7–14 Dec, Plan A/B on 10–11 Dec,
three exits on 14 Dec) to a sequence of place ids; legs walked backwards swap ascent/descent.
Day ascent/descent = sum of the legs' recommended figures; `ascent_range_m` / `descent_range_m` =
sum of the legs' range ends (a wide envelope). Start/end/sleep altitudes are `ele_m` (SRTM30 at the
OSM point). Sleep gain = sleeping `ele_m` minus the previous night's (6 Dec night = Ghandruk).

**POIs.** One Overpass bbox query, then local filtering: within 1 km of any leg or 800 m of a trek
place; bridges only within 150 m of the line and only if named or suspension. Unnamed lodges and
~70 unnamed viewpoint nodes are dropped. A `drinking-water` POI is a mapped tap/spring, not a
statement that the water is safe untreated.

**Emergency.** Researched by web search on 2026-11-25; `scripts/06-emergency.mjs` re-fetches every
source page and keeps a number only if its digits appear on at least one of them (Devanagari digits
normalised). `sources_agreeing` says on how many pages it was found.

## Sources, licences and the attribution the app must show

| Source | Used for | Licence / attribution requirement |
|---|---|---|
| OpenStreetMap (via Overpass API, Nominatim for exploration) | places, POIs, route network | ODbL 1.0. App must show **"© OpenStreetMap contributors"** with a link to https://www.openstreetmap.org/copyright wherever the map or this data is shown. Derived data (places/route/pois) stays ODbL. |
| BRouter (brouter.de public instance) | route geometry | Routing service over OSM data; the output is OSM-derived (ODbL attribution as above). Be gentle with the free server. |
| NASA SRTM GL1 30 m via Open Topo Data (api.opentopodata.org) | `ele_m`, route elevation | SRTM is public domain (NASA/USGS); credit "SRTM (NASA/USGS) via Open Topo Data". Open Topo Data public API: 1 call/s, 1,000 calls/day. |
| Copernicus DEM GLO-90 (2021 release) via Open-Meteo Elevation API | cross-check elevation, route median | Open-Meteo's elevation docs: "All users of Open-Meteo data must provide a clear attribution to the Copernicus program as well as a reference to Open-Meteo." e.g. "Elevation: Copernicus DEM GLO-90 (ESA/EU), via Open-Meteo.com". |
| Protomaps daily planet build (build.protomaps.com) | `trek-z15.pmtiles` | Tiles are OSM-derived (ODbL) + Natural Earth (public domain). Show **"Protomaps © OpenStreetMap"** (the style's default attribution string). |
| protomaps/basemaps-assets (GitHub) | glyphs, sprites | Fonts: Noto Sans, SIL Open Font License 1.1 (`out/map-assets/fonts/OFL.txt` bundled). Sprites: "derived from MIT-licensed tangrams/icons" (basemaps-assets README) — MIT, keep the notice. |
| @protomaps/basemaps (npm) | which font stacks / sprite set the style uses | BSD-3-Clause. |
| go-pmtiles CLI | extraction | BSD-3-Clause (build tool only, not shipped). |
| Official pages listed per entry in `emergency.json` | emergency numbers | Facts with source URLs; no licence issue. |

Suggested single attribution line in the app's map corner:
`Protomaps © OpenStreetMap contributors · Elevation: SRTM (NASA), Copernicus DEM GLO-90 via Open-Meteo`

## Known gaps

- **Pokhara Tourist Bus Park** is not in OSM under any name; it is listed under `unverified` in
  `places.json` without coordinates. Research (Kathmandu Post, 6 Sep 2026) places it at Mustang
  Chowk, but no coordinate is taken from memory.
- **Lakeside, Pokhara** has no place node in OSM; the centre of the "Lakeside Road" way is used.
- **Upper vs Lower Sinuwa**: OSM has "Bhanuwa (Lower Sinuwa)" and a plain "Sinuwa" with the Sinuwa
  lodges, ~1.2 km apart and ~280 m higher. The plain one is treated as Upper Sinuwa (inferred).
- **Chhomrong** has two OSM nodes both tagged ele=2160; the lower one is really ~1,990 m. The
  upper one (where the trail from Jhinu/Kimrong arrives) is used.
- **Old Pokhara airport (PKR)**: research says scheduled domestic flights moved to Pokhara
  International (PHH) on 1 Jan 2023, with Jomsom flights, helicopters and ultralights still at the
  old field; both are in `places.json`.
- **Route caveats**: BRouter follows OSM ways as mapped; seasonal variants (e.g. the winter/summer
  trail lines between Deurali and MBC, landslide diversions) are not modelled. Elevation in the
  Deurali–MBC gorge is the least reliable part of the profile (SRTM void artefact; our ascent is
  60–120 m above two published figures there).
- **Emergency numbers not confirmed**: see `unconfirmed` in `emergency.json` (Manipal Teaching
  Hospital, Gandaki Medical College, health posts on the route, the MBC first-aid centre, Mediciti
  emergency code, NTB crisis unit).
- **Glyph ranges**: only Latin + Devanagari ranges (plus all empty stubs) are bundled. The app
  should answer any other range request with an empty PBF.
- OSM POI coverage is volunteer-made: a missing lodge/tap/clinic in `pois.geojson` does not mean it
  does not exist; lodges change every season.
