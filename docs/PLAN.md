# Trek Companion: Build Plan

Working name: **Trek Companion** (rename later).
First real use: **Annapurna Base Camp trek, 4–20 Dec 2026**.
Goal: one installable web app (PWA) the whole group uses on the trail. It has to work **fully offline** and sync when any teahouse Wi-Fi shows up. Afterwards, it turns the trip into a blog.

**Group:** 3 people, no guide or porter. 1 iPhone (Neeraj, the owner and admin), 2 Android.
**Host:** `trip.neerajpal.dev` (decided 25 Nov; the zone is already on the same Cloudflare account, so the DNS record and certificate are created by the deploy).
**Budget rule:** free tiers only. Nothing runs 24/7, so there are no VMs to maintain.

> Hard rule: the time budget is open, but **the trek date is fixed**. Anything used *on the trail* must be done and tested on every phone by **2 Dec**. Post-trip features (blog, public pages) can come after.

---

## 1. Product: what the app does

### A. Trip & group
- Create a trip, then share an **invite link / QR code**. Friends join by entering their name, with no passwords.
- Member profiles: name, avatar colour, blood group, emergency contact, insurance policy + helpline. These are needed for the SOS card.
- **Same person, new phone:** open the invite link on any phone, pick your name, and the whole trip downloads again. A lost or wiped phone loses nothing that was synced.
- **Offline readiness screen** (the pre-flight check before leaving Wi-Fi): app saved for offline ✓ · installed to Home Screen ✓ · storage protected ✓ · map pack downloaded ✓ · everything synced ✓. Anything not ready shows a one-tap fix.
- **Backup:** "Export trip" saves the whole trip as one file on the phone, and "Import" restores it. It needs no server.

### B. Expenses (replaces Splitwise)
- Add an expense in NPR, INR or USD. The **default** NPR↔INR rate is the official peg, 1 INR = 1.6 NPR, so no internet is needed.
- **Rates are editable** (trip settings → currencies), because real money-changer and card rates differ from the peg:
  - Each expense **stores the rate it was entered with**, so changing the rate never silently rewrites old expenses.
  - When the rate changes, ask: "Apply to new expenses only" or "Recalculate all past expenses too".
  - Any single expense can override the rate ("this one was paid by card at 1.58").
  - USD rate: editable too, prefilled from the last-cached online rate.
- Split modes: equal, exact amounts, shares, "everyone except…".
- **Kitty / common pool mode**: one person holds group cash and everyone tops it up. This is common on treks.
- Categories: food, stay, permits, transport, activities (bungee, paragliding…), charging/Wi-Fi/hot shower, SIM/data, gear rental, tips.
- Balances screen: "who owes whom" with the **minimum number of payments** (debt simplification). Settle up in INR via UPI deep link once back in India.
- Per-day and per-category spend chart. Budget per person, with a warning when the group is overspending.

### C. Itinerary & stages (fully editable, even offline)
- The whole trip, not just the trek: Kathmandu, Pokhara, the trek, bungee/paragliding, buses, rest days.
- **Stop types**, each with its own card design: trek stage, activity (bungee, paragliding, boating), transport (bus/jeep/flight), stay, food spot, sightseeing, rest day.
- **Add, edit, reorder, delete and move stops between days on the go, offline.** Edits are ordinary sync operations, so they reach the others whenever anyone syncs. Drag-to-reorder with smooth animation.
- Add a stop by **dropping a pin on the offline map**, searching the bundled place list, or just typing a name.
- Each stop can have time, booking details, cost (which creates a linked expense), notes, contact number and a photo of the ticket.
- Seed data: `seed/itinerary-draft.md`, transcribed from the group's paper plan.
- **Plan A / Plan B** alternatives on a day (e.g. "Himalaya → ABC" vs "Himalaya → MBC"), switchable on the go. The chosen option drives altitude warnings and the map.
- **Status** per stop: idea → tentative → booked → done.
- **Tasks** attached to a stop (book room, rent gear, lockers), which also show on the checklist.
- **Arrival-after-sunset warning** whenever a stop's planned end time is later than local sunset.
- **Decision-point cards** (e.g. at MBC: "continue to ABC?") that combine everyone's latest altitude check-in, daylight left and the altitude jump.
- **Time zones:** store every time with its zone (India UTC+5:30, Nepal UTC+5:45). Multi-leg flights (BLR→DEL→KTM, KTM→BOM→BLR) display as one journey with legs and layovers.
- Trek stage cards show: from → to, distance, ascent/descent, sleeping altitude, typical hours, teahouse notes, water points, and where charging/Wi-Fi are paid.
- **Elevation profile** for each day and for the whole trek, with a "you are here" marker.
- Offline sunrise/sunset times (computed on the phone). December days are short, so it warns: "Leave by 8:30 to reach Deurali before dark."
- Weather: fetch the forecast whenever online (Open-Meteo, free), cache it, and show "forecast from 2 days ago" when offline.

### D. Offline map (real, not a screenshot)
- MapLibre map with a **downloaded vector-tile pack covering Kathmandu valley, the Pokhara area and the Annapurna region** (PMTiles file hosted on Cloudflare R2, cached on the phone).
- The ABC route as a GPX line, plus pins for villages, teahouses, water, health posts, viewpoints (Poon Hill) and danger zones (avalanche area between Deurali and MBC).
- **GPS blue dot works offline** because GPS doesn't need network. Shows distance and estimated time to the next stop.
- Personal pins: "great tea here", "Rahul's knee hurt here". These feed into the journal.

### E. Health & safety (fully offline)
- **Daily altitude check-in** per person, based on the Lake Louise AMS score (headache, nausea, fatigue, dizziness). No oximeter is coming, so it's symptom-based only. Keep an optional resting heart-rate field, counted by hand.
- Clear rules: when to rest, when to descend, and red-flag symptoms (HACE/HAPE) shown in big red. Clearly marked as guidance, not medical advice.
- Ascent-rate warning: "Sleeping altitude jumps 700 m tomorrow; consider a rest day."
- **SOS screen**: everyone's blood group, emergency contacts, insurance helicopter numbers, nearest health post and a tap-to-call. It can also show current GPS coordinates as text plus a QR code, so a rescuer or a phone with signal can send them.
- Group headcount and check-in at each stop ("everyone reached Bamboo ✓").

### E2. Group comms ("walkie-talkie")
One mechanism covers every case: a voice clip is just another piece of trip data, so it travels over whatever sync path exists at that moment.
- **Walkie-talkie = near-live voice clips.** Hold the button, talk, release. The clip is sent the moment you let go and plays on the other phones about 1–2 seconds later. This is how Zello works. It was chosen over a live WebRTC call (the earlier plan) because:
  - it works on weak, patchy mountain data, where a live call stutters or drops;
  - nothing is lost: if the others are offline, the same clip waits and plays later (like WhatsApp's single tick);
  - it needs no TURN relay servers and no separate audio stack to debug before 2 Dec.
  - Limit to know: a web app can only play sound while it is open. With the app closed, a clip arrives as a notification (if push is on) and plays when opened.
- **Group text chat** rides the same channel.
- **No internet, same hotspot:** phones on the Tecno's hotspot pair once per session by scanning a QR code, which opens a direct WebRTC *data* channel. The normal sync protocol (§3) runs over it, so expenses, itinerary edits, chat and voice clips all flow with zero internet. Browsers allow WebRTC on a local network, so the mixed-content block below doesn't apply.
- **Base station (experimental):** the Tecno (Nepal SIM, hotspot always on) runs a small Node program in **Termux** that acts as an always-on peer speaking the same sync protocol. Phones then sync through it without pairing with each other, and it forwards everything to Cloudflare whenever the SIM has signal. Range is roughly 30–50 m outdoors.
  - **Device:** Tecno Pova 2 (LE7), Android 11, HiOS, Helio G85, 4 GB RAM. Set up on 25 Nov: see `device-setup/README.md` (Termux + Node 24 installed, battery limits off, wake lock automatic).
  - **Known blocker: mixed content.** The app is served over HTTPS. Browsers block an HTTPS page from calling a plain `http://`/`ws://` server on the local network, and a valid certificate for a LAN address needs DNS, which doesn't exist offline. The mic, GPS and service workers all require HTTPS, so the app can't be served from the phone over HTTP either.
  - **Spike (Tier 3, max 1 day) on the real phones**, in order:
    1. WebRTC data channel to the base station (pure-TS `werift` in Node, so no native builds in Termux), signalled by a QR on the Tecno's screen.
    2. Signalling-free WebRTC: the base station uses a fixed certificate and fixed ICE credentials, so the phone can build the connection answer locally with no QR (the libp2p "webrtc-direct" technique).
    3. A `window.open` popup to the base station's HTTP page relaying via `postMessage` (check iOS standalone mode).
    4. If none is reliable, drop the base station. Phone-to-phone QR pairing stays, and the Tecno is just the hotspot.
- **Last known location** of each member: shared whenever their phone syncs, and shown on the map with "seen 40 min ago at Bamboo".
- **Regroup points**: pin "wait for everyone at the Deurali teahouse", which shows on everyone's map.
- **Whistle code card**, offline and no tech needed: 1 blast = where are you, 2 = come to me, 3 = help. The international distress signal is 6 blasts a minute.

### F. Shared checklists
- Packing list: personal and group items, with who is carrying what.
- Permits & documents: ACAP permit, TIMS, ID copies, insurance, cash plan.

### G. Trail journal → blog
- Quick notes, photos and voice memos, auto-tagged with time, GPS, altitude and day/stage.
- Photos are compressed on the phone and kept locally, then uploaded in a queue. A web app can't reliably tell Wi-Fi from mobile data (and behind the Tecno hotspot everything looks like Wi-Fi), so instead of "Wi-Fi only" there is a **data saver switch**: on = photos wait until you tap "Upload now"; off = they upload whenever there's a connection. Text data (expenses, itinerary, check-ins) is tiny and always syncs.
- **Videos do NOT go through this app.** Neeraj's DJI Osmo Pocket 4 (4K60) auto-uploads to his Google Drive over the phone hotspot, which is already tested. The app just tracks it:
  - A "Footage" log per day, with a clip count and an "uploaded to Drive ✓ / still on card" status (manual tick, offline).
  - After the trip: connect Google Drive (read-only) so the blog editor can pick clips. Videos in the public blog are embedded from YouTube (unlisted), not stored by us, because hosting video isn't free.
- **After the trip:** "Generate blog" uses the Claude API to draft one post per day (or one long story) from the journal, photos, route and stats. You edit it, then publish it on your own domain as a beautiful public page: map route animation, photo gallery, elevation chart, expense summary (optional and private by default).

### H. Sync status (trust is everything offline)
- Always-visible pill: "All saved on this phone · last synced at Chhomrong, 2 days ago · 14 changes waiting".
- Never lose data, never show a scary error. Saving works without network by design.

### Stretch (only if time allows)
- **Phone-to-phone sync with no internet via QR codes**: one phone shows animated QR codes and another scans them, so expenses can be merged at 4,000 m with zero signal.
- Push notifications when someone adds an expense, checks in or sends a voice message (Web Push; iPhone needs the app installed and iOS 16.4+).

---

## 2. Tech stack (decided)

| Layer | Choice | Why this, not the alternative |
|---|---|---|
| Frontend | **React + Vite + TypeScript** | Huge ecosystem and well supported. Next.js is unnecessary: this is an offline app, not an SEO site (the blog pages can be server-rendered separately). |
| Routing | **TanStack Router** | Type-safe, works purely client-side, so it's ideal for offline. |
| UI | **Tailwind v4 + shadcn/ui** | Fast and fully customisable, and we own the component code. |
| Animation | **Motion** (framer-motion) + **View Transitions API** | Smooth page and gesture animations. Respects reduced-motion. |
| PWA | **vite-plugin-pwa (Workbox)** | Precaches the app shell, so it opens instantly in airplane mode. |
| Local database | **Dexie (IndexedDB)** | All data lives on the phone first. Reactive queries update the UI live. |
| Sync | **Custom operation log (see §3)** | Simple, debuggable, and handles days offline. Avoids heavy CRDT libraries. |
| Backend | **Cloudflare Workers + Hono** | Free tier, fast everywhere, already available to you. |
| Per-trip state | **Durable Object per trip (SQLite storage)** | One "room" per trip stores its operation log and handles live sync over WebSocket. |
| Global DB | **None before the trek.** Cloudflare D1 arrives with the blog phase (published posts). | One trip needs no index: the trip's Durable Object is addressed directly by the trip ID from the invite link. Fewer moving parts before 2 Dec. |
| Files | **Cloudflare R2** | Photos, voice notes and the offline map tile pack. No egress fees. |
| Maps | **MapLibre GL + PMTiles (Protomaps extract)** | Free and fully offline. No Google/Mapbox keys or billing. |
| Charts | Lightweight SVG (visx or hand-rolled) | Small bundle, which matters on slow Wi-Fi. |
| Walkie-talkie | **Voice clips (MediaRecorder) sent over the sync channel**; WebRTC *data* channels only for the no-internet hotspot path | Survives bad networks, queues offline, and needs no TURN servers (see §1 E2). |
| Blog AI | **Default (free): export the journal and have Claude Code write the blog** under the existing subscription. Optional: Claude API from a Worker (pay-per-use, a few cents per blog). | The user wants free tiers only. |
| Hosting | **One Cloudflare Worker** at `trip.neerajpal.dev` serves both the app files (static assets) and `/api/*` | One deploy and one origin, so there's no CORS to configure. |
| Tooling | npm workspaces, Vitest, Playwright, Wrangler | No extra installs needed on this laptop. |

**Not needed:** Redis, Postgres, Firebase, Supabase, or AWS/GCP VMs. Nothing runs 24/7. Workers and Durable Objects wake on request and sleep otherwise.

Free-tier fit, all Cloudflare, for 3 users:
- **Workers:** 100k requests/day
- **Durable Objects:** SQLite-backed, on the free plan. Uses WebSocket hibernation so idle connections cost nothing.
- **D1:** 5 GB (blog phase only)
- **R2:** 10 GB storage, free egress. Compressed photos plus the map pack fit easily.
- **Weather:** Open-Meteo, free with no key
- **Map data:** Protomaps extract, free

## 2a. Phone hardware from the web app (decided: PWA, no native app for v1)

| Hardware | Web API | iPhone (Safari PWA) | Android (Chrome) | Use in app |
|---|---|---|---|---|
| GPS location | Geolocation | ✅ offline, app open only | ✅ offline, app open only | Blue dot, distance to next stop, pins |
| GPS altitude | `coords.altitude` | ✅ (±10–30 m) | ✅ usually | "You are at 3,240 m" on the elevation profile |
| Compass heading | DeviceOrientation (`webkitCompassHeading` on iOS, `deviceorientationabsolute` on Android) | ✅ needs a permission tap | ✅ | Heading cone on the map + **compass mode** |
| Microphone | getUserMedia | ✅ | ✅ | Push-to-talk, voice notes |
| Camera | getUserMedia / file input | ✅ | ✅ | Photos, ticket scans, QR pairing |
| Keep screen on | Wake Lock | ✅ recent iOS | ✅ | Navigation mode, walkie-talkie mode |
| Vibration | Vibration API | ❌ | ✅ | Haptics on Android only |
| Flashlight | torch constraint | ❌ | ✅ | SOS strobe (iPhone: full-screen white/red flashing instead) |
| Motion sensors | DeviceMotion | ✅ | ✅ | Optional step count while the app is open |
| Push notifications | Web Push | ✅ installed PWA, iOS 16.4+ | ✅ | Expense/check-in/voice alerts |
| Bluetooth phone↔phone | — | ❌ | ❌ (Chrome can only connect to gadgets) | Not possible; use hotspot mode |
| Barometer | — | ❌ | ❌ | Not possible; use GPS altitude |
| Background GPS (screen off) | — | ❌ | ❌ | Not possible; record tracks with Organic Maps and import GPX |

**Compass mode** (new feature): a full-screen arrow pointing to any target (next stop, regroup point, a friend's last known location, or a dropped pin) with distance and altitude difference. It works fully offline.

**Why not native (for now):**
- Installing a self-built iOS app on Neeraj's iPhone needs either the $99/yr Apple Developer account or free Xcode signing, and free signing **expires every 7 days**. Installed 3 Dec, it would stop working mid-trek, which conflicts with the free-tier rule.
- Native doesn't solve offline iPhone↔Android voice either. Apple's peer-to-peer (MultipeerConnectivity) is iPhone-only, and Bluetooth Low Energy is too slow for voice.
- What native *would* add is background GPS and the barometer. Both are covered by Organic Maps (track recording, GPX export) plus the iPhone's built-in Compass app (elevation).
- **Expo React Native was considered and deferred** (25 Nov):
  - The iPhone still needs signing ($99, or a 7-day expiry).
  - Expo Go can't run the offline MapLibre map (it needs a custom dev build), and it only supports the latest Expo SDK, so it could break if it updates.
  - It would mean two storage/sync layers (SQLite on native, IndexedDB on web), which doubles testing before 2 Dec.
  - It still gives no iPhone↔Android offline voice.
- **Future-proofing:** structure the repo as a monorepo with `packages/core` (op-log, data models, currency maths, debt settlement, itinerary rules) in plain TypeScript with no browser APIs. A future Expo app can reuse it unchanged.
- **Later (optional):** wrap the same web app with **Capacitor** to make an Android APK (free to sideload) if background tracking is ever needed. Same codebase.

## 2b. Constraints we're designing around
- **No true Bluetooth walkie-talkie in a web app.** iPhone Safari has no Web Bluetooth at all. Android Chrome can only *connect to* Bluetooth gadgets; it can't make phones talk to each other. Offline live voice is therefore only possible over a **shared hotspot** (experimental mode above). For real off-grid comms, the options are: stay within sight, use the whistle code, or rent a satellite messenger (e.g. Garmin inReach) in Thamel or Pokhara. Note that Nepal regulates radio walkie-talkies, so check before bringing any.
- **4K60 video vs mountain network:** above Chhomrong there's little to no 4G, and upload speed is ~1–5 Mbps where it exists. A 2–3 GB clip can take hours and drains both the phone (hotspot) and the camera. Expect most uploads in Pokhara, Kathmandu or the lower villages. Carry 2 large microSD cards and **never delete from a card until the clip is verified in Drive**. Nepali "unlimited" plans often throttle after a daily fair-use limit.
- **Neeraj's iPhone is the only iOS device**, and he is the admin. He must install the app to the Home Screen (prevents Safari's 7-day data wipe; needed for push and reliable mic access).
- **Battery:** running a hotspot all day for the Osmo plus walkie-talkie mode drains fast. The app gets a low-battery mode, and power banks go on the packing list.

---

## 3. Offline sync design (the heart of the app)

Every change is an **operation** appended to a log. Nothing is edited in place.

```
Op {
  device, seq        // each phone numbers its own ops 1, 2, 3… with no gaps; (device, seq) is the op's unique ID
  member             // who made the change
  hlc                // hybrid logical clock: orders changes even if phone clocks are wrong
  type, eid          // which thing: ("expense", id), ("stop", id), ("checkin", id) …
  fields             // only the fields that changed; { deleted: true } removes it
  v                  // format version
}
```

**Merging (why nothing is ever lost or clashes):**
- Every thing (expense, stop, …) is a set of fields, and each field remembers the clock of its last change. Applying an op means: for each field, keep whichever change has the later clock.
- That rule gives the same result in any order and any number of times, so phones can sync in any sequence, through any path, and always end up identical. This property is covered by randomised tests (§8).
- Deleting is just a `deleted` field, so a delete and an edit made at the same time don't corrupt anything.
- List order (itinerary stops) uses fractional order keys, so two people reordering the same day both keep their moves.
- Clock guard: a phone whose clock is wildly ahead can't drag everyone's clock forward by more than a day.

**Syncing (one protocol for every path):**
- Each side keeps a small table: "from phone A I have ops 1–57, from phone B 1–12…". Two sides compare tables and send each other only what's missing. No server-assigned numbers are involved, so the *same* exchange works phone ↔ Cloudflare, phone ↔ phone over the hotspot, and phone ↔ base station. A phone also passes along ops it received from others.
- Cloudflare path: one HTTP round trip (`POST /api/trips/:id/sync`) on app open, on reconnect and on focus, plus a WebSocket while the app is open so changes appear live. iPhone Safari has no Background Sync, so we never rely on it.
- The server stores the op log in the trip's Durable Object and never needs to understand the ops. Unknown op types from a newer app version are kept and forwarded, not dropped.

**On the phone:**
- Ops and the merged state are both saved in IndexedDB (Dexie) in one transaction. Screens read the merged state with live queries.
- **Files (photos, voice clips):** stored on the phone by content hash and referenced from ops. They upload to R2 through the Worker in a separate queue. Voice clips are small and always go; photos obey the data-saver switch.
- **Storage safety:** call `navigator.storage.persist()`, and tell iPhone users to **install to Home Screen**, because Safari can wipe a plain tab's data after 7 days unused.
- **Money** is stored as whole minor units (paise) with the exchange rate saved on the expense, and split remainders are assigned by a fixed rule, so every phone computes identical balances.

---

## 3a. Security & privacy
The trip holds health details, emergency contacts and photos, and the Worker is on the public internet.
- The trip ID and a separate trip key are long random values. The key lives in the invite link's `#fragment`, which browsers never send to servers or put in logs. Every API call must present the key; the Durable Object stores only its hash.
- Photos and voice clips in R2 are only served through the Worker with the trip key. Nothing is public until the blog phase, and then only what's explicitly published.
- Creating a new trip requires a creator key (a Worker secret), so strangers can't use up the free tier.
- Anyone holding the invite link has full access, which is right for three friends. Share it only in the group.

---

## 4. Design direction

### Mobile-first (decided)
- Design for a **360 px wide phone screen first**. Desktop is just a centred phone-width layout, plus a wider blog view after the trip.
- Bottom tab bar (Today · Plan · Map · Money · More), thumb-reach actions, and bottom sheets instead of modals. A red **SOS** button sits in the header of every screen, and one **+** button adds an expense, note, photo, check-in or stop from anywhere.
- **Today** is the home screen: today's stage or activity, the next thing to do, time left until sunset, weather, who has checked in, today's spend, and the sync pill.

### Low-end Android performance budget (decided)
The group has a **very cheap, slow Android phone** (64 GB, 7,000 mAh) that serves as the hotspot. It is also the **test device**: if the app is smooth on it, it's smooth everywhere.
- Initial JS ≤ ~200 KB gzipped. The map, charts and voice are lazy-loaded per screen.
- Animate only `transform`/`opacity`, with no layout-thrashing animations and no heavy blur/backdrop-filter.
- Long lists are virtualised. Images are resized on the phone before storing.
- **Auto "lite mode"** when `navigator.deviceMemory ≤ 2` or `hardwareConcurrency ≤ 4`, or when the battery is low: fewer animations, no map 3D/hillshade. The user can toggle it manually.
- Test on that phone every few days during the build, not only at the end.

- **Feel:** "Himalayan dawn". Warm sunrise accents on deep slate, with mountain-ridge line art and altitude as a recurring visual motif.
- **Readable in harsh snow glare:** a bright, high-contrast light theme by day and a dark theme for teahouse nights. The app already computes sunrise and sunset, so the **theme follows the sun** automatically (manual override in settings).
- **Glove-friendly:** large tap targets (≥ 48 px), primary actions in thumb reach, and a one-tap "Add expense" floating button.
- **Battery-friendly:** no constant GPS (location only on request or during an explicit "track today" mode), and no heavy animations in low-battery mode.
- **Delight:** animated elevation profile filling as the trek progresses, a satisfying "summit" moment at ABC, and confetti-free but warm micro-interactions.
- Use the `frontend-design`, `impeccable` and `emil-design-eng` skills while building screens.

---

## 5. Build order

Ordered by "what hurts most if it's missing on the trail", with the riskiest experiments last so they can be cut without touching anything else.

**Tier 0: foundation (first)**
1. Monorepo, `packages/core` (ops, clock, merge, money, settlement) with tests.
2. Worker + trip Durable Object sync + R2 files. **Deploy to `trip.neerajpal.dev` early**, so installing, offline start and storage are tested on real phones from the first day, not the last.
3. App shell: design system, PWA/offline, local database, sync engine, join-by-invite, sync pill.
4. Data pipeline (runs in parallel): verified places, altitudes, the trek route with elevation, the offline map pack, emergency contacts (§7).

**Tier 1: trail-critical (must be solid by 2 Dec)**
5. Today screen + editable itinerary seeded from `seed/itinerary-draft.md` (stop types, Plan A/B, status, tasks, time zones, sunset warning).
6. Expenses + balances + kitty + editable rates.
7. Health check-ins + decision-point card + SOS screen + whistle card.
8. Offline readiness screen + export/import backup.

**Tier 2: makes the trip better**
9. Offline map with route, pins, GPS dot, GPS altitude, compass mode, GPX import.
10. Journal (notes + photos) + footage log.
11. Checklists (packing, permits).
12. Chat + walkie-talkie voice clips + last-known location + regroup points.
13. Elevation profile, weather, spend charts.

**Tier 3: experiments (cut freely)**
14. No-internet hotspot sync via QR-paired WebRTC data channel.
15. Base-station spike on the Tecno (max 1 day).
16. Push notifications.

**Field test, 2–3 Dec:** install on all 3 phones (1 iPhone + 2 Android). Airplane mode for a full day, fake expenses on each phone, edit the itinerary offline, then sync and compare. Test voice clips online and on the hotspot.

**Deploy freeze from 3 Dec:** no new versions go out during the trek except an emergency fix, so a half-downloaded update can never break the app on the trail.

**After the trek (from 21 Dec):**
17. Blog generator (journal export → Claude Code, optional Claude API) + editor + Google Drive clip picker.
18. Public trip pages on `trip.neerajpal.dev` (adds D1).
19. Reuse for future treks (EBC, Kedarkantha, …), optional Capacitor/Expo shell.

---

## 6. Decisions log
- 3 people, no guide or porter; 1 iPhone (admin) + 2 Android.
- Domain: subdomain of `neerajpal.dev`.
- No pulse oximeter, so the health check-in is symptom-based.
- Currency rates are editable; each expense snapshots its rate.
- Itinerary covers the whole trip (activities like bungee too) and is editable offline.
- Videos go Osmo Pocket 4 → phone hotspot → Google Drive, outside this app.
- Free tiers only: everything on Cloudflare, no VMs, no Redis/Postgres/Firebase.

- Subdomain: `trip.neerajpal.dev` (25 Nov review).
- Walkie-talkie is near-live voice clips over the sync channel, not a live WebRTC call (25 Nov review).
- Sync uses per-device op numbers, so one protocol serves cloud, hotspot and base station (25 Nov review).

## 7. Data that must be verified, not remembered
Everything factual that someone might rely on at 4,000 m is generated by scripts from named sources and stored in `data/` with its source, never typed from memory.
- **Places:** coordinates and altitudes for every stop, from OpenStreetMap plus an elevation model.
- **Route:** the walking line Ghandruk → Chhomrong → Bamboo → Himalaya → MBC → ABC and down via Jhinu Danda, with elevation along it. Stage distance, ascent and descent are computed from it.
- **Map pack:** a Protomaps extract (Kathmandu valley, Pokhara, Kushma, Annapurna Sanctuary) saved on the phone in browser file storage (OPFS) and read directly from there. Map fonts and icons are bundled too, because labels silently vanish offline otherwise.
- **Emergency contacts:** Nepal police, tourist police, ambulance, the Indian Embassy in Kathmandu, rescue coordination, each with its source link and the date checked. All editable in the app.
- **Sunset:** computed astronomically, but deep valleys lose light earlier, so warnings fire 45 minutes before the computed time.
- **Altitude guidance:** follows the published Lake Louise AMS score and standard ascent advice, shown as guidance and not as medical advice.

## 8. Testing
- **Core logic (Vitest):** merge gives the same result for every ordering and duplication of ops (randomised), clock behaviour, sync table exchange, currency conversion, split remainders, settlement totals always sum to zero.
- **Sync end to end:** two simulated phones against the real Worker locally: both edit offline, sync in either order, states must match.
- **Browser (Playwright):** join, add expense offline, reload offline, come back online and sync.
- **Real devices:** the Tecno over the debugging link (slowest phone = performance bar) and the iOS Simulator during the build; the real iPhone for install-to-Home-Screen, mic, compass and storage persistence at the field test.

## 9. Repo layout
```
trek-companion/
  packages/core/    plain TypeScript, no browser APIs: ops, clock, merge, sync tables, money, settlement, itinerary + health rules
  apps/web/         the PWA (React, Vite, TanStack Router, Tailwind, Dexie)
  apps/worker/      Hono API + trip Durable Object; also serves the built web app
  data/             pipeline scripts and their generated, sourced output
  seed/             the group's paper plan and its transcription
  device-setup/     how the Tecno was prepared
```

## 10. Still needed from the user
- Each member's SOS details (blood group, emergency contact, insurance policy and helpline). These are entered in the app, never stored in the repo.
- The real iPhone for one session at the field test (install to Home Screen, microphone, compass).
- The two friends' phones for the field test on 2–3 Dec.
