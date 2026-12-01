# Trip Companion

[![CI](https://github.com/neerajap-01/trip-companion/actions/workflows/ci.yml/badge.svg)](https://github.com/neerajap-01/trip-companion/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An installable web app for a group trip that keeps working with no signal: the plan, the map, the money and each other in one place.

Live at **https://trip.neerajpal.dev**. That copy is for my own group: creating a trip there needs a key only I have, so if you want to use it, [host your own copy](#host-your-own-copy). It is free on Cloudflare.

What it is, with screenshots: **https://trip.neerajpal.dev/about**

## Why

It was built for a trek to Annapurna Base Camp, where there is no signal for days at a time. Most group apps stop working there, or lose what you typed. This one saves everything on the phone first and syncs by itself whenever any connection shows up: hotel Wi-Fi, a phone's hotspot, or another phone in the group. When two people edit the same thing while offline, nobody's changes are lost.

## What it does

- **Today and Plan**: the day-by-day itinerary, bookings, to-dos, and a change history of who edited what.
- **Map**: offline maps (downloaded once), your position, routes, optional 3D terrain, and walk recording.
- **Money**: shared expenses, who owes whom, a kitty, a budget, in two currencies.
- **Lists**: packing lists, to-dos, and copies of tickets and permits.
- **Chat and walkie-talkie**: messages, voice notes, shared locations, and a live push-to-talk channel.
- **Emergency**: one-press SOS to the group, whistle and light signals, rescue numbers, health check-ins, and an emergency card with a QR code.
- **Nearby**: phones on the same Wi-Fi or hotspot link directly (scan a QR code or type a short code) and keep sharing with no internet.

It works on phones, tablets, laptops and large screens. Install it from the browser ("Add to Home Screen") so it opens like an app and keeps its data.

## Screenshots

<p>
  <img src="apps/web/public/screens/plan.jpg" width="200" alt="Plan screen: the day-by-day itinerary with bookings and to-dos">
  <img src="apps/web/public/screens/money.jpg" width="200" alt="Money screen: shared expenses and who owes whom">
  <img src="apps/web/public/screens/map.jpg" width="200" alt="Map screen: the offline trail map with a route">
  <img src="apps/web/public/screens/walkie.jpg" width="200" alt="Walkie-talkie screen: live push-to-talk with the group">
  <img src="apps/web/public/screens/nearby.jpg" width="200" alt="Nearby screen: linking phones directly with a QR code or short code, no internet">
  <img src="apps/web/public/screens/sos.jpg" width="200" alt="Emergency screen: one press to send SOS to the group, with rescue numbers">
</p>

## How it is built

| Part | What it is |
| --- | --- |
| `apps/web` | The app: React 19, Vite, TypeScript, TanStack Router, Tailwind v4, Dexie (IndexedDB), MapLibre + PMTiles, installed as a PWA |
| `apps/worker` | The server: a Cloudflare Worker (Hono) with one Durable Object per trip, and R2 for files and map packs. It also serves the built web app |
| `packages/core` | Shared logic: the data model, the sync engine (an append-only change log merged per field), money and history |
| `data` | Scripts and config that build the offline map packs and check the place, route and emergency data |
| `scripts` | Seeding, local testing and maintenance scripts |
| `docs` | The original build plan and design notes |

## How sync works

- Every change is saved on the device first, as a small record added to a log: "this person changed these fields of this expense". Nothing is edited in place.
- Each field remembers when it was last changed. When two changes meet, the later one wins for that field only. So if one person fixes the amount and another fixes the title while both are offline, both fixes stay.
- Every device numbers its own changes. When two sides meet they compare what they have and send each other only what is missing. The same exchange works phone to server and phone to phone (Nearby), and a phone passes on changes it got from others.
- The server keeps each trip's log in its own Durable Object and does not need to understand the changes.
- Money is stored in whole paise (or cents), with the exchange rate saved on each expense, so every phone works out the same balances.

The full design is in [docs/PLAN.md](docs/PLAN.md), section 3.

## Running it locally

Needs Node 22 or newer (22.18 or newer runs the `.ts` files in `scripts/` directly).

```sh
npm install
npm run build                      # build the web app
npm run dev -w @trek/worker        # serve app + API on http://127.0.0.1:8787
```

For live reload while working on the interface, run `npm run dev -w @trek/web` alongside it (http://127.0.0.1:5173, which passes `/api` to the worker).

Create `apps/worker/.dev.vars` (not committed) before starting the worker:

```
CREATOR_KEY=dev-creator-key
ALLOW_LOCAL_PUSH=1
```

To get a local trip with sample data and an invite link: `./scripts/fresh-local.sh` (needs zsh), or `node scripts/seed-abc.ts` and then `node scripts/seed-demo.ts`.

## Tests

```sh
npm test                           # sync, money and history logic (packages/core)
npm run test -w @trek/worker       # server, against the local worker on port 8787 (start it first)
./scripts/e2e.sh                   # builds, starts the local worker, runs the browser tests (Playwright)
npm run typecheck
```

The server tests talk to a running worker, so start `npm run dev -w @trek/worker` first. They need the `.dev.vars` above. `ALLOW_LOCAL_PUSH=1` lets the notification tests use a stand-in push service on this machine; it is never set in production, where only the real push services are contacted.

Every pull request runs the type check, the core tests and the server tests on GitHub Actions. The browser tests are run by hand before a release.

## When something goes wrong on a phone

Each device keeps a diary of things that went wrong or looked odd: an error, a nearby link that failed and why, a microphone that was refused, a sync that did not go through. A line says what the app did, never what anyone wrote or said (no messages, names, keys or codes).

The diary is written on the device first, because most faults happen with no internet. It is sent to the server last of everything: only when the trip's changes, voice messages and photos have all been sent and the walkie-talkie is quiet, one small piece every few minutes. "Report a problem" on the More page sends it straight away if it can. The server keeps diaries in R2 for 30 days.

To read them (whoever holds the creator key):

```sh
CREATOR_KEY=… node scripts/diary.ts <invite-link> [--since 2026-12-04] [--area nearby]
```

## When a trip is over

Two weeks after a trip's last day, the server saves all of it in one file (plan, money, chat, photos, voice messages) and deletes everything else about the trip. It waits while the trip is still in use: any change puts the closing off to three days after that change. A trip with no last day is never closed. Nothing is deleted unless the file is safely stored first.

- The file is kept in the bucket under `archives/<trip>.triparchive`. Private plans, account codes and the app's own bookkeeping are left out of it.
- The owner sees and downloads the files under More, then Owner tools, then "Saved copies of trips", and can make a copy of a running trip there at any time.
- Anyone can open a file with "Open a saved trip" (on the first screen, or under More, then "Add another trip"). It opens as a trip like any other, with no invite and no connection, and nothing in it can be changed.

## Host your own copy

You need a free Cloudflare account. Workers, Durable Objects and R2 all have free tiers that are plenty for a group of friends. Run these from the repository root after `npm install`.

1. **Log in**: `npx wrangler login`.
2. **Make the storage bucket**: `npx wrangler r2 bucket create trek-companion-files`. If you pick another name, change `bucket_name` in `apps/worker/wrangler.jsonc` to match.
3. **Choose the address**: in `apps/worker/wrangler.jsonc`, the `routes` entry points at `trip.neerajpal.dev`. Change the pattern to a domain of your own that is on your Cloudflare account, or delete the `routes` line to use the free `trek-companion.<your-subdomain>.workers.dev` address. You can also change `name`.
4. **Deploy**: `npm run deploy`. This builds the web app and uploads the worker with it.
5. **Set the creator key**: `npx wrangler secret put CREATOR_KEY` (run it in `apps/worker`) and paste a long random value, for example from `openssl rand -hex 24`. Anyone with this key can create trips on your copy, so keep it to yourself.
6. **Upload the offline map**: the app downloads map packs from the bucket under `packs/<file>`. The main map's file name is `source` in `apps/web/src/data/mapPack.json` (now `trek-z15.pmtiles`); the extra maps are listed in `apps/web/src/data/extraPacks.json`. The `.pmtiles` files are not in the repository, so build them as described in [data/README.md](data/README.md), then upload, for example:

   ```sh
   cd apps/worker
   npx wrangler r2 object put trek-companion-files/packs/trek-z15.pmtiles --file ../../data/out/trek-z15.pmtiles --remote
   ```

   Wrangler uploads files up to 300 MB; for bigger ones use an S3 tool such as rclone with R2. Without a map pack the rest of the app still works; the map screen just has nothing to download.
7. **Create a trip**: open your site, choose "Start a new trip instead", fill in the name and dates, enter your creator key and press "Create trip". Then share the trip's invite link with your group from inside the app. (`node scripts/seed-abc.ts <your-site-url> <creator-key>` creates the Annapurna Base Camp trip with its full plan and prints the invite link; it is an example of filling a trip from a script.)

The route, places, points of interest and emergency numbers bundled with the app are for the Annapurna Base Camp trek. For another trip the app works the same, but the map and route data come from `data/config`: change it, re-run the scripts in `data/`, then `node scripts/sync-map-data.mjs` to copy the results into the web app.

Invite links and the creator key work like passwords. Keep them out of the repository: `.creator-key`, `.seed-*.json`, `.dev.vars` and the `seed/` folder are in `.gitignore`.

## How the hosted copy is deployed

The copy at https://trip.neerajpal.dev deploys by itself from the `main` branch: the Cloudflare Worker is connected to this repository (Workers Builds), so every merge to `main` is built and released. Other branches are not built.

Changes go on a feature or bug-fix branch, then a pull request; merging the pull request into `main` is what releases it.

| Setting | Value |
| --- | --- |
| Build command | `npm run build -w @trek/web` |
| Deploy command | `npm run deploy -w @trek/worker` |
| Root directory | `/` |

If you host your own copy you can connect your fork the same way, or just run `npm run deploy` by hand.

## Contributing

Bug reports, ideas and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, tests and how changes are reviewed, and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Security

Please do not open a public issue for a security problem. See [SECURITY.md](SECURITY.md) for how to report it privately.

## Credits

The map and trek data come from open sources. Full details, and the attribution each one asks for, are in [data/README.md](data/README.md).

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the Open Database License (ODbL 1.0). Places, points of interest and the route are taken from it through the Overpass API, and routed with BRouter.
- Map tiles from [Protomaps](https://protomaps.com) (OpenStreetMap and Natural Earth data). Style and icon set from `@protomaps/basemaps` (BSD-3-Clause); icons derived from tangrams/icons (MIT).
- Map fonts: Noto Sans, under the SIL Open Font License 1.1.
- Elevation: SRTM (NASA/USGS) via Open Topo Data, and Copernicus DEM GLO-90 (ESA/EU) via [Open-Meteo](https://open-meteo.com).
- 3D terrain: [Mapterhorn](https://mapterhorn.com/attribution), from Copernicus GLO-30 over Nepal.
- `pmtiles` CLI (BSD-3-Clause) is used to cut the map packs.
- Emergency numbers are checked against the official pages listed in `data/out/emergency.json`.

## License

[MIT](LICENSE). Copyright (c) 2026 Neeraj Pal.

The map data keeps its own licences, listed above. In particular, anything made from OpenStreetMap data stays under the ODbL.
