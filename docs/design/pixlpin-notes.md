# pixlpin.com: design notes for the trek companion

Research date: 25 Nov 2026. Looked at the site rendered in headless Chromium at 360×780 (DPR 2) and 1440×900, and exercised its menu, search, long-press menu, card detail and dark theme. Nothing was copied: these are patterns translated into this app's own tokens (`apps/web/src/styles.css`).

Screenshots are in the scratchpad (temporary, can be cleared on reboot):
`/private/tmp/claude-503/-Users-neerajpersonal-Documents-Coding/71f42179-6758-443a-bd63-8f242d11995a/scratchpad/pixlpin/shots/`
(File names below are relative to that folder.)

**12ui MCP server:** not available in this session (no `mcp__12ui__*` tools; the server needs the owner to authenticate). There is no "From 12ui" section.

---

## 1. What pixlpin.com is

A free **design reference gallery** (Next.js). It has about 66K items: app screenshots grouped by app and by flow, websites, ads, UI elements, motion and graphics. It is a Pinterest-style masonry feed with search, categories, saving (needs an account) and a long-press action menu. **It is not a map product.** "Pin" means pinning designs. Its most useful pages for this app are its catalogues of other apps' map screens (`/ui-elements/map-pin`, "371 screens in 55 apps", and `/screens/map`, "966 map designs"). Those screenshots belong to Airbnb, Cash App, Uber Eats, Revolut, Spotify and others, so they are a source of principles only.

### Visual language (measured from computed styles)
- **Type:** one family, Geist Sans, set almost entirely at weight 500 (titles 600). The base text is small: `--text-size` 12px/16px. On the phone the h1 is 20px/26px with -0.4px tracking, the section h2 is 18px/500, body copy is 14px/20px, and counts and labels are 10–11px. There are display tokens for marketing pages (hero 56/60 at -0.04em, section 36/42 at -0.03em). Numbers have their own token (24/32 at -0.04em).
- **Colour:** near-monochrome. Text is `#171717`, muted text `#666`, count text `#8f8f8f`. The page is `#fff`, raised surfaces and pills are `#f2f2f2`, hairlines are `#00000014`. The single accent is an electric blue (`#006bff`), used only for the "Join/Save" CTA and the active-category dot. Danger red `#e5484d` is used sparingly. The "chosen" state inverts: background = text colour, text = page colour.
- **Dark theme:** exists as `:root[data-theme="dark"]` (page `#0a0a0a`, pills `#1a1a1a`, text `#ededed`, hairline `#ffffff24`). It is toggled manually with a sun/moon switch at the bottom of the menu. **It ignores `prefers-color-scheme`**: with the system set to dark, the page still rendered white (`home-m-darkpref.png`). Dark render: `ix2-c-dark.png`.
- **Shape:** pills everywhere (`999px`: 208 elements). Media tiles are 12px, small surfaces 6px, app icons 21% (squircle-ish), and the sheet radius is 20px. **No box shadows anywhere** (0 elements). Depth comes from fills and hairlines.
- **Spacing:** a 4px scale (`--space-1` 4 … `--space-12` 48, then 64, 96). The phone gutter is 12px. The masonry gap is about 4px, with tiles almost edge-to-edge.
- **Layout (phone):** no app bar. The header is a row of **separate floating "islands"** (logo circle, search pill, CTA pill, menu circle, all 40px tall, solid `#f2f2f2` or blue) fixed over full-bleed content, **with no backdrop blur** (`backdrop-filter: none`). Under it is a horizontally scrolling row of category chips (about 32px tall), then a two-column masonry. On sub-pages the logo becomes a back arrow and the search pill shows the page name (`ix2-b-mappin-0.png`).
- **Layout (desktop):** a 240px left sidebar with a category tree, a ⌘K search, and a 4-column masonry (`home-d-00.png`, `apps-d-00.png`).
- **Motion (named tokens):** press feedback `--duration-fast` 120ms, `--press-scale` 0.97. Reveal: 240ms, 8px rise + fade. Sheet in: 360ms `cubic-bezier(.32,.72,0,1)`, out 260ms. Drawer in: 260ms `cubic-bezier(.2,.8,.2,1)`, out 180ms `cubic-bezier(.4,0,1,1)`. Menus: in 180 / out 120ms. Default ease is `cubic-bezier(.16,1,.3,1)`. Two `linear()` springs: 320ms (about 8% overshoot) and a "bouncy" 640ms (about 23%). The "save" confirmation `save-check-pop` runs 480ms, scale 0.4 → 1.35 → 0.92 → 1, with a ring expanding to 1.9× and fading over 560ms. Long-press menu: `hold-menu-pop` scale 0.4 → 1 + fade. A skeleton shimmer runs 1.4s on a loop. The search placeholder rotates ("Dashboards", "Onboarding", "Fintech apps"…) using a **mask-position wipe** (not transform/opacity). Videos autoplay muted, with a 56px round pause button. `prefers-reduced-motion` media queries are present.
- **Accessibility notes:** count text `#8f8f8f` on white is about 3.3:1, which fails AA for small text. Header controls are 40px and chips about 32px, both below a 48px target.

---

## 2. Ranked ideas to adapt (most valuable first)

### 1. Map pins that carry one number, with a clear "selected" inversion and quiet minor pins
- **Seen:** the Map Pin catalogue on pixlpin (Airbnb search map): pins are small pills holding the one value that matters (a price). The selected pin inverts to a dark fill. Lower-priority places shrink to tiny blank lozenges or dots instead of competing. `ix2-b-mappin-0.png`, `ix2-b-mappin-1.png`.
- **Why it works:** the map answers the question by itself. You compare values without opening anything, and the one you are looking at is unmistakable.
- **In this app (Map screen, next to build):**
  - Overnight stops become pills showing **sleeping altitude** in Barlow Condensed (`display tnum`), e.g. `3,230`. Optionally prefix the day: `D6 · 3,230`.
  - Default pill: `bg-paper text-ink`, 2px `border-ink` (outline survives glare and works over any terrain). Selected or tonight: `bg-ink text-snow`, the same inversion the app already uses (Button `ink`).
  - Today's destination gets a 4px **marigold** underline bar, echoing the TabBar "trail blaze". Marigold stays "the next thing to do".
  - Water, toilets and viewpoints are small 10px `ink-soft` dots until zoom ≥ 13, then icon pins.
  - Health posts use `glacier`. Only the **avalanche zone polygon and SOS-related pins use `--danger`**.
  - Visual pins can be small, but **hit-test with a 48px box**: `map.queryRenderedFeatures([[x-24,y-24],[x+24,y+24]])`. Gloved taps then land without bloating the drawing.
- **Effort:** medium. Use a MapLibre symbol layer with `text-field` and an `icon-text-fit` pill sprite, which is GPU-drawn and cheap on a Helio G85. Barlow Condensed needs **bundled glyph PBFs** (generate once with a font-maker and ship them in the PMTiles/asset pack), because MapLibre cannot use the web font directly. A fallback for ≤ 40 stop pins is DOM markers, but prefer symbol layers on the slow phone.
- **Conflicts:** Airbnb's pink/red brand pins and drop shadows must not come across (red = danger, no shadows by day).

### 2. Selected-pin peek card over the map, plus a peeking sheet that summarises the view
- **Seen:** tapping a pin shows a compact card floating over the lower map, with a close button and the map still visible above. With nothing selected, a sheet peeks at the bottom with one summary line ("Over 1,000 places") that drags up into the list. `ix2-b-mappin-0.png` (left: card; right: peeking sheet). Revolut's map shows its empty state inside that same sheet (`mapscreen-m-00.png`).
- **Why it works:** you keep spatial context while reading details, and the list and map are one surface rather than two tabs.
- **In this app:**
  - Map screen bottom: a peek sheet reading `Day 6 · Bamboo → Deurali · 4 stops` (Barlow `text-lg`), dragging up to that day's StopCards.
  - Tapping a pin swaps the peek for a card: `rounded-lg bg-paper border-t-4 border-ink` (same language as `Sheet.tsx`). It shows the stop title (`StopTitle`), `metres(ele)`, a distance/ETA line, and one `primary` Button ("Navigate" or "Mark reached") at `h-14`, plus a 48px close.
  - Build this on the existing **vaul** drawer with `snapPoints` (peek about 96px, half, full) and keep the tab bar visible.
- **Effort:** medium.
- **Conflicts:** none if the card uses a border instead of a shadow. Enter with transform only (`translateY`), as vaul already does.

### 3. "Move the map, not the pin" for dropping a stop or regroup point
- **Seen:** a fixed pin in the centre of the map, with an ink pill toast reading "Drag the map to reposition the pin" and Back/Next at the bottom. `ix2-b-mappin-3.png` (right).
- **Why it works:** placing a pin by tapping an exact spot is fiddly, worse with gloves and cold fingers. Panning a big map under a fixed crosshair is forgiving, and the pin never hides under the finger.
- **In this app:** "Add a stop by dropping a pin" (PLAN §B), "Regroup point" and personal pins ("great tea here").
  - Fixed centre pin: `ink` with a marigold dot. The toast is `bg-ink text-snow rounded-full text-sm`.
  - The live coordinates read below in `tnum`. Optionally snap to the nearest bundled place name.
  - Footer: a `ghost` "Back" and a `primary` `size="lg"` "Pin it here".
  - Reuse the coordinate formatting from `Sos.tsx`.
- **Effort:** small–medium.
- **Conflicts:** none. During the pan only MapLibre's canvas moves.

### 4. Floating "island" controls over a full-bleed map (no app bar, no blur)
- **Seen:** on the phone, pixlpin's header is separate solid pills and circles floating over the content with no bar behind them and no backdrop blur (`home-m-01.png`, `home-m-02.png`). On sub-pages the left island becomes a back arrow and the search pill shows the page title (`ix2-b-mappin-0.png`).
- **Why it works:** the content (here, the map) gets the whole screen height, and each control stays legible because it carries its own solid fill.
- **In this app (Map screen only; other screens keep their header):**
  - Top-left: a 48px circle (`bg-paper border-2 border-ink`) for "locate me".
  - Top-centre: a pill showing the current day/area, which opens place search (idea 6).
  - Top-right: **the red SOS circle** (it must stay on every screen), keeping `#c8102e`.
  - Bottom-right above the sheet: a compass/north-up circle.
  - Use 48px rather than pixlpin's 40px. Leave a 12–16px gap between islands so a gloved thumb does not hit two at once.
- **Effort:** small.
- **Conflicts:** pixlpin uses translucent media surfaces in places (`--surface-media-blur: blur(24px)`). Do **not** carry over any blur or translucency; use solid `paper` + `ink` border, which also reads better in snow glare.

### 5. A warm "done" confirmation: the check-pop with a fading ring
- **Seen:** pixlpin's save confirmation (`save-check-pop`: 480ms, scale 0.4 → 1.35 → 0.92 → 1, with a ring scaling to 1.9× and fading over 560ms). Seen in the CSS tokens and keyframes. I did not trigger it, because saving needs an account.
- **Why it works:** one short, physical acknowledgement that the thing registered. That matters when the network is silent and you are unsure anything happened.
- **In this app:** the "warm micro-interactions, confetti-free" line in PLAN §4. Use it for:
  - the altitude check-in being submitted
  - "Mark reached" on a stop
  - "everyone reached Bamboo ✓"
  - an expense saved offline (pair it with the sync pill)

  Use an `ok` check in a circle with an `ok-wash` ring, add `--dur-pop: 480ms`, and use keyframes on **transform/opacity only**. Tone the peak down to about 1.15 for a calmer feel. It is already neutralised by the app's lite-mode and reduced-motion rules (the 0.01ms override). Keep the text change ("Saved on this phone") so the meaning never depends on the motion.
- **Effort:** small.
- **Conflicts:** none.

### 6. Typed search results for the bundled place list
- **Seen:** pixlpin's search goes full screen on the phone with a Cancel button. Each result is a 48px tile (icon or thumbnail) plus a title plus a **type line** ("Screen", "UI element", "App · Cars and mobility"). The first row is "search for exactly what you typed". `ix-07-search-map.png`. While loading it shows skeleton rows the same size as real results (`ix-05-search-mid.png`).
- **Why it works:** many kinds of place share one list, and the type line removes ambiguity ("Deurali" the village vs "Deurali" the teahouse) without extra screens.
- **In this app:** "search the bundled place list" (PLAN §B) and the Map's top pill.
  - Each row: `Row` from `bits.tsx` with a 48px `rounded-md bg-wash` leading tile (lucide icon: BedDouble, Droplet, Cross, Mountain).
  - Title is the place name. Detail line: `Teahouse · 2,920 m · Day 5` (`tnum`).
  - An "Add “<typed text>” as a new place" row always comes first or last.
  - Skip skeletons: the data is local and instant.
- **Effort:** small (the list UI). The data is already planned.
- **Conflicts:** none.

### 7. Named motion tokens with fast exits
- **Seen:** pixlpin names every duration by purpose. Exits are faster than entrances (sheet 360 in / 260 out; drawer 260 / 180; menus 180 / 120), and press feedback is 120ms at 0.97 scale (from `styles-home.json`).
- **Why it works:** consistent feel across screens, and dismissals never make you wait.
- **In this app:** add to `@theme`:
  - `--dur-press: 120ms`
  - `--dur-reveal: 240ms`
  - `--dur-sheet-in: 360ms`
  - `--dur-sheet-out: 240ms`
  - `--ease-sheet: cubic-bezier(.32,.72,0,1)` (this is also vaul's own default curve, so they match)

  Keep the existing `--ease-out-quint` for reveals. Button already does `active:scale-[0.98] duration-100`, which is close: just tokenise it. The existing `rise-in` keyframe (6px) matches pixlpin's 8px reveal.
- **Effort:** small.
- **Conflicts:** do not adopt the 640ms "bouncy" `linear()` spring for anything larger than an icon. Overshoot on sheets reads as sloppy, and long animations cost frames on the G85.

### 8. Clusters as numbered circles, and an empty state that lives in the map sheet
- **Seen:** on the `/screens/map` catalogue, Cash App's ATM map groups dense pins into numbered circles (`mapscreen-m-02.png`). Revolut's map says "No ATM found in this area. Retry" inside its bottom sheet instead of blanking the map (`mapscreen-m-00.png`).
- **Why it works:** no pin soup around Kathmandu/Thamel and Pokhara Lakeside, and an empty result explains itself where your eyes already are.
- **In this app:**
  - Use MapLibre's built-in `cluster: true` on the POI source. Cluster circles are `bg-ink text-snow` with the count in Barlow `tnum` (never red, never marigold).
  - Peek-sheet empty state, using the `Empty` component's words-plus-action pattern: "No teahouses in view" + `quiet` Button "Show the whole route" (fit bounds), and, where relevant, "The offline map pack isn't on this phone yet" + `primary` "Download map (Wi-Fi)". That ties into the Offline readiness screen.
- **Effort:** small (clusters are a config flag), small (empty state).
- **Conflicts:** none.

### 9. Ink-filled segmented control for map layers and list filters
- **Seen:** `All | laptop | phone` segments with the chosen one filled in the text colour and the others on a `#f2f2f2` pill (`apps-m-00.png`, `ix2-b-mappin-0.png`). Its dark version inverts cleanly (`ix2-c-dark.png`). The theme switch in the menu is the same control with sun and moon icons (`ix-02-menu.png`).
- **Why it works:** the selected state is the strongest contrast on the screen and needs no colour, so it survives glare and works with both themes.
- **In this app:**
  - Map layer filter: `Route | Stays | Water | Health`.
  - Money: `All | Mine`.
  - Settings theme override: `Auto (sun) | Day | Night`.
  - Container `bg-wash rounded-md`, chosen segment `bg-ink text-snow`, **height 48px** (pixlpin's is about 32), `aria-pressed` or radio semantics.
  - Animate the chosen fill sliding with `transform: translateX` (pixlpin's `--duration-segment` is 260ms).
- **Effort:** small.
- **Conflicts:** only the size. Do not copy the 32px height.

### 10. Photo strips with a "shrinking edge" dot indicator
- **Seen:** app tiles on `/apps` are a header row (icon + name + "656 screens") over a swipeable strip of screens, with 5 page dots where the outermost dot is smaller to hint "more beyond" (`apps-m-01.png`, `mapscreen-m-01.png`).
- **Why it works:** it shows that there are more photos without a count, and the header tells you what you are swiping before you swipe.
- **In this app:** journal photos on a StopCard or a map peek card: a header "Bamboo · 6 photos", then a CSS scroll-snap strip (`overflow-x: auto; scroll-snap-type: x mandatory`, which needs no JS and is cheap), with dots at most 5, edge dots 4px and the rest 6px, coloured `ink-soft`/`ink`. Use photos already resized on the phone (PLAN §4), `loading="lazy"`, `decoding="async"`.
- **Effort:** small–medium.
- **Conflicts:** no autoplay and no video. Keep the strip off the Today screen's critical path on the slow phone.

(Considered and ranked out: pixlpin's long-press "hold menu", where the card lifts and tilts, the page dims and 48px round actions fan out around your finger (`ix-09-hold-800ms.png`). It looks good and the actions are a good size, but long-press is undiscoverable, clashes with map long-press/pan gestures, and every action would still need a visible tap path. Revisit only as a shortcut on expense rows.)

---

## 3. Looks good there, but do not adopt here

- **Infinite masonry of autoplaying videos and remote images.** Needs network, burns battery and decode time, and is meaningless offline.
- **Electric-blue CTA (`#006bff`).** The primary action here is marigold. A second loud accent would dilute "the one thing to do next".
- **Brand-red/pink pins and red CTAs** in the catalogued map apps (Airbnb "Reserve", red pins, Spotify's red venue pin). They break "red means danger and nothing else".
- **12px base text, 10–11px labels, `#8f8f8f` counts (about 3.3:1).** Too small and too faint for snow glare and tired eyes. The app's 17px base and ink-soft `#46557c` stay.
- **40px header controls and about 32px chips.** Below the 48px glove target.
- **Rotating search placeholder with a mask-position wipe.** It animates `mask-position` (repaints every frame, not transform/opacity), runs constantly, and changes text the user did not ask for.
- **Looping skeleton shimmer (1.4s infinite).** Local data does not need loading placeholders, and a constant animation wastes battery.
- **Translucent/blurred media surfaces (`blur(24px) saturate(140%)` token).** backdrop-filter is banned for the slow phone and reads poorly in glare.
- **640ms bouncy spring, and long "flip"/"crossfade" transitions (600ms, 450ms).** Too long for a slow phone, and overshoot on large surfaces looks unsteady.
- **Near-black `#0a0a0a` dark theme, manually toggled, ignoring the system setting.** The app's night theme is deliberately deep ink-blue and follows the sun. Keep that.
- **Hover-only affordances and the ⌘K palette.** Desktop patterns with no meaning on a gloved phone.
- **Login-wall fade at the end of content** ("Join for Free or Login to continue", `headspace-m-05.png`). Nothing in this app should be gated.
- **Google/Apple base-map styling** in the catalogued screens. Online tiles and their brand look. The app uses its own Protomaps style offline.

---

## 4. Caveats

- pixlpin is a gallery. Its **own** UI gave the patterns in ideas 4–7 and 9 and the "do not adopt" list. The map-specific ideas (1, 2, 3, 8, 10) come from **third-party apps' screenshots catalogued on pixlpin** (Airbnb, Cash App, Revolut, Uber Eats). I saw them only as static images, so I could not measure their motion, sizes or colours, and they are principles only.
- I did not log in, so the account-only parts were not seen: Save, collections, the save-check animation in action, and content below the "Join to continue" fade.
- Motion values come from CSS tokens and keyframes, not frame-by-frame recording. I did not record how the long-press menu or sheet actually feel over time.
- Tapping a feed card did a normal page navigation to `/d/<slug>` (no overlay layer was found). The detail layout is in `detail-m-00.png` and `ix2-a-open-160ms.png`.
- The dark theme was rendered by setting `data-theme="dark"` locally after my scripted tap on the menu's theme switch did not register. The switch is visible in `ix-02-menu.png`.
- Pages visited (each once per viewport):
  - `/`, `/apps`, `/apps/headspace-imfa` and one design detail page, at both 360 px and 1440 px
  - `/ui-elements/map-pin` and `/screens/map`, at 360 px only
  - one extra home-page load for the style probe and the two interaction passes

  I did not visit `/sponsor` or the category pages.
- The 12ui MCP server was not available, so there is no 12ui section.
