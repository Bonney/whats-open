# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A static, no-build website listing restaurants in the Rockland/Thomaston/Camden/Spruce Head/Port Clyde, Maine area — who's open and when. Plain HTML/CSS/JS, no framework, no package manager, no build step, no tests.

## Running locally

There's no dev server or build command. Serve the directory with any static file server, e.g.:

```
python3 -m http.server
```

Then open `index.html` (it `fetch()`es `restaurants-combined.json`, so it must be served over HTTP, not opened as a `file://` URL).

## Data architecture

Each restaurant is a single JSON file in `restaurants/<town>/`, named `<slug>.json` (e.g. `restaurants/rockland/adas-kitchen.json`), where `<town>` is one of `rockland`, `thomaston`, `spruce-head`, `port-clyde`, or `camden` (each must also be in `TOWNS` in `script.js`). The `id` field inside the file keeps the `<slug>-<town>` form (e.g. `"adas-kitchen-rockland"`) — `script.js` derives the town from that suffix, not from the file path. `templates/restaurant-template.json` is the blank shape for a new entry, and the VS Code snippet `.vscode/blank_poi_json.code-snippets` (prefix `poi`) inserts the same shape.

Restaurant JSON shape:
```json
{
  "id": "name-city",
  "name": "",
  "description": "",
  "address": "",
  "lat": 44.1037,
  "lng": -69.1089,
  "phone": "",
  "url": "",
  "facebook": "",
  "instagram": "",
  "order": "",
  "tags": [],
  "hours": {
    "mon": [], "tue": [], "wed": [], "thr": [], "fri": [], "sat": [], "sun": []
  }
}
```
- `hours` days are keyed `mon/tue/wed/thr/fri/sat/sun` (note: Thursday is `thr`, not `thu`).
- Each day's value is an array of time-range strings (e.g. `"4 pm - 9 pm"`); empty array means closed. Times are Maine time: `script.js` works out open/closed in `America/New_York` whatever zone the reader is in. A listing with all seven days empty reads "Closed until further notice".
- `url` is the restaurant's own website (also used as the entry name's hyperlink); `facebook`, `instagram`, and `order` are optional links to a Facebook page, an Instagram profile, and an online-ordering page, respectively. All four are omitted or left `""` when unknown, and only render (as "Web"/"Facebook"/"Instagram"/"Order online" links next to the address and phone) when present.
- `lat` / `lng` are the coordinates used by the map view. They're filled in by `scripts/geocode.py` (free, keyless geocoders: the US Census Bureau's, falling back to OpenStreetMap Nominatim), which only touches files that have an `address` but no coordinates (`--force` redoes all) and inserts the two lines after `address` without reformatting the file. The combine workflow runs it before concatenating, so a new listing gets coordinates on push to `main`. A listing without coordinates simply isn't plotted (the map legend counts it as "not yet on the map"); if a geocoder can't place an address, add the coordinates by hand. If an address changes, delete its `lat`/`lng` so it gets re-geocoded.
- `tags` are free-form strings; `tags.json` maps known tag names to a display emoji shown on the filter chips and in each listing's tag line.

**`restaurants-combined.json` is generated, not hand-edited.** A GitHub Actions workflow (`.github/workflows/combine-poi-json.yml`) runs on every push to `main` (or by hand, via `workflow_dispatch`), geocodes any listing missing coordinates, concatenates all files in `restaurants/*/*.json` into `restaurants-combined.json`, and commits/pushes the result (plus any newly geocoded restaurant files) back to `main` if it changed. When adding or editing a restaurant, only touch the individual file under `restaurants/<town>/` — CI will regenerate the combined file on push, but **also rebuild it locally in the same change** (mirroring the workflow's own concatenation logic) so `restaurants-combined.json` stays in sync with `restaurants/*/*.json` for local testing and so the diff is included in the commit:

```bash
combined=()
for file in restaurants/*/*.json; do
  combined+=("$(cat "$file")")
done
combined=$(printf "%s," "${combined[@]}")
combined=${combined%,}
echo "[$combined]" > restaurants-combined.json
```

## Frontend

Below 78rem, a List / Map switch (`.viewswitch` in the topbar, mirrored to `?view=map`) flips between the board below and a full-height map (`#mapview`, which comes before `#board` in the DOM). On wide screens (≥ 78rem, matched in `script.js` by the `WIDE` media query) there is only one view: the switch is hidden, `?view=map` is ignored, and `.guide[data-view="both"]` shows a short map (`37.5dvh`, min `18rem`) across the top with the table under it; `showsMap()` decides whether the map is shown, and the layout re-renders when the window crosses the breakpoint. The map is Leaflet 1.9.4 from unpkg (with SRI hashes), injected by `loadLeaflet()` only the first time the map is opened, over free OpenStreetMap tiles (attribution required; fine for a small site under OSM's tile usage policy — switch the tile URL in `renderMap()` to a keyed free tier like Stadia or MapTiler if traffic grows). `renderMap()` plots the same filtered list the board shows as `L.circleMarker` pins styled by CSS class (`.pin--open` / `--soon` / `--closed`, so they follow the colour tokens and dark mode), with open pins drawn on top, larger, and permanently labelled once zoomed to `MAP_LABEL_ZOOM`. Clicking a pin opens a popup with status, today's hours, tags, directions, and links. Pins sharing an address are nudged apart by `spreadDuplicates()`. The map re-fits its bounds only when the set of pins changes. On wide screens the wheel scrolls the page over the map until the map has been clicked. If Leaflet fails to load, the map collapses to a message with a retry button. On wide screens the topbar also becomes a left sidebar (body is a two-column grid), with the map and table beside it.

The site is styled as a print-style travel guide. There is no big masthead —
a slim top bar carries the wordmark (`<h1>`, which scrolls away on narrow
screens via a negative sticky `top`), search, the List / Map switch, open now /
open today / town filters, and one line of tag chips. Under it a results line
(`#results`) gives the count, how many are open now, the time in Maine, and
"Clear filters". The listing is one flat, alphabetised set of entries (not
grouped by town): a sortable table on wide screens (≥ 78rem, where the guide
widens to `--measure: 100rem`), a card list below that, and flowed guidebook
entries on paper. A container query on each card switches its weekly hours
between today's hours on a button that unfolds the week (`.hours__toggle`) and
a seven-day timetable strip (≥ 30rem).

The table has no Town or Cuisine columns. Each row is just a name `<th>`
(`.board__name`) followed by the seven Mon–Sun day columns. The name cell is a
condensed version of the card — name + status, tags, description, and
contact — built by `boardNameCell()` from the same helpers the cards and map
popups use (`nameNode()`, `statusNode()`, `tagsNode()`, `contactNode()`).

- `index.html` is a static shell: a `<header class="topbar">` (wordmark +
  `.controls`, with an empty `#tagnav-scroll`), a `<main class="guide">` holding
  `#results`, `#mapview`, and `#board` (a `<table>` whose `<thead>` has one
  sortable `th[data-sort="name"]` header then seven `th.board__day[data-day]`
  weekday headers, an empty `#board-body`, an empty `#cards` div, and the
  `#empty` state), and a `<footer class="colophon">`. It loads `colors.css`,
  `typography.css`, `stylesheet.css`, and preloads the font and the listings.
- `colors.css` — colour tokens from the bonney.cc design system, light and
  dark. `stylesheet.css` aliases them; adjust an alias there rather than a token
  here when only this site needs it.
- `pylon.css` — small vendored flexbox layout DSL (`hstack`/`vstack`/`list`/
  etc.). Not loaded by the page; treat as a fixed vendor file.
- `typography.css` — the type system: DM Sans for the wordmark and names
  (self-hosted in `fonts/`, subset to Latin and weights 600–700), the system
  font for everything else, and a fluid (`clamp()`) type scale
  `--step--1`…`--step-5`.
- `stylesheet.css` — CSS reset, design tokens (`:root`), the topbar and
  filters, the board (table + cards), entry components, the map, and a full
  `@media print` treatment (which prints the cards, with the whole week).
  Colours are a pale green ground with a pine-green accent; text colours are
  kept at WCAG AA contrast (4.5:1) in both schemes, so check any change.
- `script.js` (vanilla, no framework, progressive enhancement) fetches
  `restaurants-combined.json` + `tags.json`, enriches each record (town name
  from the `id` suffix, an open/opens-later/closed status from the `hours`
  strings, a folded `searchText`), builds the filters, and re-renders on every
  filter or sort change. Only the table or the cards are rendered, whichever is
  on screen (plus the cards on `beforeprint`); each row and card is built once
  and cached in `ROWS` / `CARDS`. `tick()` refreshes the clock and any changed
  statuses while the page is open. Search matches every word, ignoring case,
  accents, and apostrophes. Several tags match any of them; every other filter
  narrows. Sorting is by name only, via the one table header (`aria-sort`
  reflects state) — `compareBy()`/`SORT_KEYS` still support `town`/`cuisine`
  for the `?sort=` URL param. Filter + sort state is mirrored to the URL query
  string (`?open=1&today=1&town=…&tag=…&q=…&sort=key.dir&view=map`).
