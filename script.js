/* ==========================================================================
   Midcoast Maine — builds the guide from restaurants-combined.json.

   Progressive enhancement: the page ships as a slim top bar (wordmark,
   search, filters) and an empty <main>. This script assembles the listings
   as a sortable table on wide screens and a card list on narrow ones, works
   out who's open right now in Maine, and wires up the filters. A "Map" view
   plots the same filtered list on an OpenStreetMap (Leaflet, loaded only
   when the map is first opened), coloured by open / opens later / closed.
   No framework, no build step.
   ========================================================================== */

// getDay() order, Sunday first. Note the data keys Thursday as "thr".
const DAY_KEYS = ["sun", "mon", "tue", "wed", "thr", "fri", "sat"];

const WEEK = [
  ["mon", "Mon", "Monday"],
  ["tue", "Tue", "Tuesday"],
  ["wed", "Wed", "Wednesday"],
  ["thr", "Thu", "Thursday"],
  ["fri", "Fri", "Friday"],
  ["sat", "Sat", "Saturday"],
  ["sun", "Sun", "Sunday"],
];

const TOWNS = [
  { key: "rockland", name: "Rockland" },
  { key: "thomaston", name: "Thomaston" },
  { key: "spruce-head", name: "Spruce Head" },
  { key: "port-clyde", name: "Port Clyde" },
  { key: "camden", name: "Camden" },
];

// Tag words that don't take a plain leading capital.
const TAG_WORDS = { bbq: "BBQ", to: "to" };

// The listings keep Maine time, wherever the reader happens to be.
const TIME_ZONE = "America/New_York";

const SORT_KEYS = ["name", "town", "cuisine"];

// Leaflet comes from a CDN, and only once someone opens the map.
const LEAFLET = {
  css: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  cssIntegrity: "sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=",
  js: "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  jsIntegrity: "sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=",
};

// Zoomed in at least this far, open places get a permanent name label.
const MAP_LABEL_ZOOM = 15;

let TAG_EMOJI = {};
let PLACES = [];
let NOW = maineNow();

const state = {
  open: false,
  openToday: false,
  town: "",
  tags: new Set(),
  query: "",
  sortKey: "name",
  sortDir: "asc",
  view: "list",
};

async function init() {
  const loading = document.getElementById("loading");

  try {
    const [places, tags] = await Promise.all([
      fetchJSON("restaurants-combined.json"),
      fetchJSON("tags.json").catch(() => []),
    ]);
    TAG_EMOJI = normalizeTags(tags);
    PLACES = (Array.isArray(places) ? places : []).map(enrich);
  } catch (err) {
    console.error("Could not load the guide:", err);
    const retry = make("button", "button", "Try again");
    retry.type = "button";
    retry.addEventListener("click", () => {
      loading.textContent = "Gathering the listings…";
      init();
    });
    loading.replaceChildren(
      "The listings didn’t load. Check your connection, then try again. ",
      retry
    );
    return;
  }

  loading.remove();
  setup();
}

async function fetchJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return res.json();
}

function normalizeTags(raw) {
  const src = Array.isArray(raw) ? raw[0] || {} : raw || {};
  const out = {};
  for (const [name, emoji] of Object.entries(src)) {
    out[name.toLowerCase()] = emoji;
  }
  return out;
}

// Fold each raw record into the shape the renderers want.
function enrich(place) {
  const town = TOWNS.find((t) => String(place.id || "").endsWith("-" + t.key));
  const tagList = (place.tags || [])
    .filter(Boolean)
    .map((t) => String(t).toLowerCase());
  const searchText = searchable(
    [place.name, place.address, place.description, town?.name, ...tagList]
      .filter(Boolean)
      .join(" \n ")
  );
  return {
    ...place,
    townKey: town ? town.key : "",
    townName: town ? town.name : "",
    tagList,
    searchText,
    status: statusFor(place.hours || {}),
    sortName: sortName(place.name),
    coords: coordsOf(place),
  };
}

/* -------------------------------------------------------------------------- */

function setup() {
  readURL();

  buildFilters();
  wireViewSwitch();
  wireSearch();
  wireSorting();
  trackTopbar();

  document.body.classList.add("is-ready");
  document.getElementById("results").hidden = false;
  writeClock();
  applyAndRender();

  WIDE.addEventListener("change", applyAndRender);
  // Paper always gets the cards, even from the table or the map.
  addEventListener("beforeprint", () => renderCards(currentList()));

  // Keep "open now" true for as long as the page stays open.
  setInterval(tick, 30_000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) tick();
  });
}

function tick() {
  const before = NOW;
  NOW = maineNow();
  if (NOW.dow === before.dow && NOW.mins === before.mins) return;
  writeClock();

  let changed = false;
  for (const p of PLACES) {
    const status = statusFor(p.hours || {});
    if (status.text === p.status.text) continue;
    changed = true;
    p.status = status;
    for (const cache of [ROWS, CARDS]) {
      const node = cache.get(p)?.querySelector(".place__status");
      if (node) paintStatus(node, status);
    }
  }
  // A new day moves the "today" highlight, so everything is rebuilt.
  if (NOW.dow !== before.dow) {
    ROWS.clear();
    CARDS.clear();
    changed = true;
  }
  if (changed) applyAndRender();
}

/* --- List / Map view switch ---------------------------------------------- */

function wireViewSwitch() {
  const group = document.querySelector(".viewswitch");
  if (!group) return;
  group.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-view]");
    if (!btn || btn.dataset.view === state.view) return;
    state.view = btn.dataset.view;
    applyAndRender();
  });
}

/* --- The search bar ------------------------------------------------------ */

function wireSearch() {
  const input = document.getElementById("search-input");
  if (!input) return;
  input.value = state.query;
  input.addEventListener("input", () => {
    state.query = input.value.trim();
    applyAndRender();
  });
}

/* --- The filters: open now / open today, town, tags ----------------------- */

function buildFilters() {
  const town = document.getElementById("town-select");
  for (const t of TOWNS) {
    if (PLACES.some((p) => p.townKey === t.key)) {
      town.append(new Option(t.name, t.key));
    }
  }
  town.addEventListener("change", () => {
    state.town = town.value;
    applyAndRender();
  });

  const freq = new Map();
  for (const p of PLACES) {
    for (const t of p.tagList) freq.set(t, (freq.get(t) || 0) + 1);
  }
  const tags = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([t]) => t);

  const scroll = document.getElementById("tagnav-scroll");
  for (const t of tags) {
    const btn = make("button", "chip");
    btn.type = "button";
    btn.dataset.tag = t;
    btn.append(...tagLabel(t));
    scroll.append(btn);
  }
  scroll.addEventListener("click", (e) => {
    const t = e.target.closest("button")?.dataset.tag;
    if (!t) return;
    if (!state.tags.delete(t)) state.tags.add(t);
    applyAndRender();
  });

  for (const btn of document.querySelectorAll("[data-toggle]")) {
    btn.addEventListener("click", () => {
      state[btn.dataset.toggle] = !state[btn.dataset.toggle];
      applyAndRender();
    });
  }
  for (const btn of document.querySelectorAll("[data-clear]")) {
    btn.addEventListener("click", clearFilters);
  }
}

function isFiltering() {
  return Boolean(
    state.open || state.openToday || state.town || state.tags.size || state.query
  );
}

function clearFilters() {
  state.open = false;
  state.openToday = false;
  state.town = "";
  state.tags.clear();
  state.query = "";
  const input = document.getElementById("search-input");
  input.value = "";
  applyAndRender();
  // The button just pressed is now hidden; don't strand keyboard focus.
  document.getElementById("results").focus();
}

// Reflect the state (which may have come from the URL) in the controls.
function syncFilters() {
  for (const btn of document.querySelectorAll("[data-toggle]")) {
    btn.setAttribute("aria-pressed", String(state[btn.dataset.toggle]));
  }
  for (const btn of document.querySelectorAll("#tagnav-scroll button")) {
    btn.setAttribute("aria-pressed", String(state.tags.has(btn.dataset.tag)));
  }
  const town = document.getElementById("town-select");
  town.value = state.town;
  town.classList.toggle("is-active", Boolean(state.town));
}

/* --- Sortable table headers ------------------------------------------------ */

function wireSorting() {
  const thead = document.querySelector(".board__table thead");
  if (!thead) return;
  thead.addEventListener("click", (e) => {
    const th = e.target.closest("th[data-sort]");
    if (!th) return;
    const key = th.dataset.sort;
    if (state.sortKey === key) {
      state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
    } else {
      state.sortKey = key;
      state.sortDir = "asc";
    }
    applyAndRender();
  });
}

// Flag today's weekday column in the table header so it reads as "current".
function markTodayColumn() {
  for (const th of document.querySelectorAll(".board__table th[data-day]")) {
    const today = th.dataset.day === todayKey();
    th.classList.toggle("is-today", today);
    if (today) th.setAttribute("aria-current", "date");
    else th.removeAttribute("aria-current");
  }
}

// The map view fills whatever the (variable-height) topbar leaves.
function trackTopbar() {
  const bar = document.querySelector(".topbar");
  new ResizeObserver(() => {
    document.documentElement.style.setProperty(
      "--topbar-h",
      bar.offsetHeight + "px"
    );
  }).observe(bar);
}

/* --- Filter, sort, render --------------------------------------------------- */

function currentList() {
  const terms = searchable(state.query).split(/\s+/).filter(Boolean);
  const list = PLACES.filter((p) => {
    if (state.open && p.status.state !== "open") return false;
    if (state.openToday && !rangesOn(p, todayKey()).length) return false;
    if (state.town && p.townKey !== state.town) return false;
    if (
      state.tags.size &&
      ![...state.tags].some((t) => p.tagList.includes(t))
    ) {
      return false;
    }
    return terms.every((term) => p.searchText.includes(term));
  });

  const dir = state.sortDir === "asc" ? 1 : -1;
  list.sort(
    (a, b) =>
      compareBy(a, b, state.sortKey) * dir ||
      a.sortName.localeCompare(b.sortName)
  );
  return list;
}

function compareBy(a, b, key) {
  switch (key) {
    case "town":
      return a.townName.localeCompare(b.townName);
    case "cuisine":
      return (a.tagList[0] || "~").localeCompare(b.tagList[0] || "~");
    default:
      return a.sortName.localeCompare(b.sortName);
  }
}

// Wide screens have one view — the map with the table under it — and no
// switch; narrower ones show one or the other.
const WIDE = window.matchMedia("(min-width: 78rem)");
const showsMap = () => WIDE.matches || state.view === "map";

function applyAndRender() {
  const list = currentList();

  const onMap = showsMap();
  document.getElementById("board").hidden = onMap && !WIDE.matches;
  document.getElementById("mapview").hidden = !onMap;
  document.querySelector(".guide").dataset.view = WIDE.matches ? "both" : state.view;
  for (const btn of document.querySelectorAll(".viewswitch button")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.view === state.view));
  }

  // Only one of the two is ever on screen, so only build that one.
  if (WIDE.matches) renderTable(list);
  else renderCards(list);
  renderEmpty(list);
  if (onMap) renderMap(list);

  syncFilters();
  writeResults(list);

  for (const th of document.querySelectorAll(".board__table th[data-sort]")) {
    th.setAttribute(
      "aria-sort",
      th.dataset.sort !== state.sortKey
        ? "none"
        : state.sortDir === "asc"
        ? "ascending"
        : "descending"
    );
  }

  writeURL();
}

// Each listing's row and card is built once, then reused on every filter.
const ROWS = new Map();
const CARDS = new Map();

function fill(wrap, list, cache, build) {
  const nodes = list.map((p) => {
    if (!cache.has(p)) cache.set(p, build(p));
    return cache.get(p);
  });
  // Leave an unchanged list alone, so focus and selection survive.
  const same =
    nodes.length === wrap.children.length &&
    nodes.every((node, i) => node === wrap.children[i]);
  if (!same) wrap.replaceChildren(...nodes);
}

function renderTable(list) {
  markTodayColumn();
  fill(document.getElementById("board-body"), list, ROWS, buildRow);
}

function renderCards(list) {
  fill(document.getElementById("cards"), list, CARDS, buildCard);
}

function buildRow(place) {
  const tr = make("tr");
  tr.append(boardNameCell(place));

  for (const [key] of WEEK) {
    const td = make("td", "board__day");
    if (key === todayKey()) td.classList.add("is-today");
    const ranges = rangesOn(place, key);
    if (!ranges.length) {
      const dash = make("span", "", "–");
      dash.setAttribute("aria-hidden", "true");
      td.append(dash, make("span", "u-visually-hidden", "Closed"));
      td.dataset.closed = "";
    }
    for (const raw of ranges) {
      const parsed = parseRange(raw);
      const span = make(
        "span",
        "board__day-range",
        parsed ? formatRange(parsed, true) : raw
      );
      span.title = raw;
      td.append(span);
    }
    tr.append(td);
  }
  return tr;
}

// The table's name cell — a condensed rendering of the same info as a card
// (name, status, tags, description, contact), minus the weekly hours, which
// the table already shows as its own seven day columns.
function boardNameCell(place) {
  const cell = make("th", "board__name");
  cell.scope = "row";

  const head = make("div", "place__head");
  const name = nameNode(place);
  // Announce just the name as the row's header, not the whole cell.
  name.id = "row-" + place.id;
  cell.setAttribute("aria-labelledby", name.id);
  head.append(name, statusNode(place));
  cell.append(head);

  if (place.tagList.length) cell.append(tagsNode(place));
  if (place.description) {
    cell.append(make("p", "place__desc", place.description));
  }
  cell.append(contactNode(place));
  return cell;
}

function buildCard(place) {
  const card = make("article", "place");

  const head = make("div", "place__head");
  const heading = make("h2", "place__name");
  heading.append(nameNode(place));
  head.append(heading, statusNode(place));
  card.append(head);

  if (place.townName || place.tagList.length) {
    card.append(tagsNode(place, place.townName));
  }
  if (place.description) {
    card.append(make("p", "place__desc", place.description));
  }
  card.append(contactNode(place), ...weekNodes(place));
  return card;
}

// The weekly schedule. On a narrow card it folds down to today's hours
// behind a button; wider cards and paper always show the whole week.
function weekNodes(place) {
  const dl = make("dl", "hours");
  dl.id = "hours-" + place.id;
  dl.setAttribute(
    "aria-label",
    `Weekly hours for ${place.name || "this listing"}`
  );

  for (const [key, short, long] of WEEK) {
    const row = make("div", "hours__day");
    if (key === todayKey()) row.classList.add("is-today");

    const dt = make("dt");
    const abbr = make("abbr", "", short);
    abbr.title = long;
    dt.append(abbr);

    const dd = make("dd");
    const ranges = rangesOn(place, key);
    if (!ranges.length) {
      dd.textContent = "Closed";
      dd.dataset.closed = "";
    }
    for (const raw of ranges) {
      const parsed = parseRange(raw);
      const span = make("span", "hours__val", parsed ? "" : raw);
      span.title = raw;
      if (parsed) {
        span.append(
          make("span", "is-long", formatRange(parsed)),
          make("span", "is-compact", formatRange(parsed, true))
        );
      }
      dd.append(span);
    }
    row.append(dt, dd);
    dl.append(row);
  }

  const toggle = make("button", "hours__toggle");
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", dl.id);
  toggle.append(
    make("span", "hours__today", "Today: " + todayHours(place)),
    make("span", "hours__more", "Full week")
  );
  toggle.addEventListener("click", () => {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", String(open));
  });
  return [toggle, dl];
}

/* --- Pieces shared by the table, the cards, and the map popups ------------- */

function make(tag, className = "", text = "") {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function nameNode(place) {
  const name = place.name || "Unnamed listing";
  return place.url
    ? outLink("place__link", place.url, name)
    : make("span", "place__link", name);
}

function outLink(className, href, text) {
  const a = make("a", className, text);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener";
  return a;
}

function statusNode(place) {
  const el = make("p", "place__status");
  paintStatus(el, place.status);
  return el;
}

function paintStatus(el, status) {
  el.dataset.state = status.state;
  el.toggleAttribute("data-closing-soon", Boolean(status.closingSoon));
  el.textContent = status.text;
}

// The dot-separated line of tags, led by the town where there's one to show.
function tagsNode(place, town = "") {
  const p = make("p", "place__tags");
  if (town) p.append(make("span", "tag place__town", town));
  for (const tag of place.tagList) {
    const span = make("span", "tag");
    span.append(...tagLabel(tag));
    p.append(span);
  }
  return p;
}

// A tag's emoji (decoration, so hidden from screen readers) and its name.
function tagLabel(tag) {
  const label = titleCase(tag);
  if (!TAG_EMOJI[tag]) return [label];
  const emoji = make("span", "tag__emoji", TAG_EMOJI[tag]);
  emoji.setAttribute("aria-hidden", "true");
  return [emoji, " " + label];
}

// Address, phone, and links. On the map the address becomes "Directions".
function contactNode(place, directions = false) {
  const p = make("p", "place__contact");
  if (place.address) {
    const q = encodeURIComponent(place.address);
    p.append(
      directions
        ? outLink(
            "place__addr",
            "https://www.google.com/maps/dir/?api=1&destination=" + q,
            "Directions"
          )
        : outLink(
            "place__addr",
            "https://www.google.com/maps/search/?api=1&query=" + q,
            shortAddress(place.address)
          )
    );
  }
  if (place.phone) {
    const phone = make("a", "place__phone", place.phone);
    phone.href = "tel:" + place.phone.replace(/[^\d+]/g, "");
    p.append(phone);
  }
  for (const [field, label] of [
    ["url", "Website"],
    ["facebook", "Facebook"],
    ["instagram", "Instagram"],
    ["order", "Order online"],
  ]) {
    if (!place[field]) continue;
    const a = outLink("place__out", place[field], label);
    a.setAttribute("aria-label", `${label}, ${place.name}`);
    p.append(a);
  }
  p.hidden = !p.childElementCount;
  return p;
}

/* --- The results line and the empty state ---------------------------------- */

function writeResults(list) {
  const total = PLACES.length;
  const open = list.filter((p) => p.status.state === "open").length;
  const text =
    (isFiltering() ? `${list.length} of ${total} places` : `${total} places`) +
    (list.length && !state.open ? `, ${open} open now` : "");
  // A live region: only touch it when there's something new to announce.
  const el = document.getElementById("results-count");
  if (el.textContent !== text) el.textContent = text;
  // The empty state has its own button, so don't offer two.
  document.querySelector("#results [data-clear]").hidden =
    !isFiltering() || !list.length;
}

function writeClock() {
  const day = WEEK.find(([key]) => key === todayKey())[2];
  document.getElementById("results-clock").textContent =
    `${day}, ${formatClock(NOW.mins)} in Maine`;
}

function renderEmpty(list) {
  document.getElementById("empty").hidden = list.length > 0;
  document.querySelector(".board__table").hidden = !list.length;
  if (list.length) return;
  const onlyOpen =
    state.open && !state.town && !state.tags.size && !state.query;
  document.getElementById("empty-text").textContent = onlyOpen
    ? "Nothing in the guide is open right now."
    : "No places match your search and filters.";
}

/* --- The map ------------------------------------------------------------- */

let MAP = null;          // the Leaflet map, once built
let MAP_LAYER = null;    // the current set of pins
let MAP_FITTED = "";     // ids the view was last fitted to
let leafletLoading = null;

function loadLeaflet() {
  if (window.L) return Promise.resolve();
  leafletLoading ||= new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = LEAFLET.css;
    css.integrity = LEAFLET.cssIntegrity;
    css.crossOrigin = "";
    document.head.append(css);

    const js = document.createElement("script");
    js.src = LEAFLET.js;
    js.integrity = LEAFLET.jsIntegrity;
    js.crossOrigin = "";
    js.onload = resolve;
    js.onerror = () => {
      leafletLoading = null;
      css.remove();
      js.remove();
      reject(new Error("Leaflet failed to load"));
    };
    document.head.append(js);
  });
  return leafletLoading;
}

async function renderMap(list) {
  const legend = document.getElementById("map-legend");
  try {
    await loadLeaflet();
  } catch (err) {
    console.error(err);
    const retry = make("button", "button", "Try again");
    retry.type = "button";
    retry.addEventListener("click", () => renderMap(currentList()));
    legend.replaceChildren("The map didn’t load. ", retry);
    document.getElementById("mapview").classList.add("is-failed");
    return;
  }
  document.getElementById("mapview").classList.remove("is-failed");
  // The view may have changed while Leaflet was loading.
  if (!showsMap()) return;

  if (!MAP) {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    MAP = L.map("map", {
      scrollWheelZoom: false,
      zoomAnimation: !still,
      fadeAnimation: !still,
      markerZoomAnimation: !still,
    });
    // On wide screens the map sits above the table, where a wheel over it
    // should scroll the page; it only zooms once the map has been clicked.
    MAP.on("focus", () => MAP.scrollWheelZoom.enable());
    MAP.on("blur", () => {
      if (WIDE.matches) MAP.scrollWheelZoom.disable();
    });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(MAP);
    MAP.setView([44.08, -69.12], 11);
    MAP.on("zoomend", syncMapLabels);
  }
  if (!WIDE.matches) MAP.scrollWheelZoom.enable();
  MAP.invalidateSize();

  const mapped = list.filter((p) => p.coords);
  MAP_LAYER?.remove();
  MAP_LAYER = L.featureGroup();

  // Draw closed first so open pins sit on top where they overlap.
  const rank = { closed: 0, soon: 1, open: 2 };
  const ordered = [...mapped].sort(
    (a, b) => rank[a.status.state] - rank[b.status.state]
  );
  const spots = spreadDuplicates(ordered);
  for (const p of ordered) {
    const marker = L.circleMarker(spots.get(p), {
      radius: p.status.state === "open" ? 9 : 7,
      weight: 2,
      fillOpacity: 1,
      className: "pin pin--" + p.status.state,
    });
    marker.place = p;
    marker.bindPopup(() => mapPopup(p), { maxWidth: 280 });
    MAP_LAYER.addLayer(marker);
  }
  MAP_LAYER.addTo(MAP);
  syncMapLabels();

  // Re-fit only when the set of pins changes, so a re-render that doesn't
  // change what's shown doesn't throw away the reader's pan and zoom.
  const key = mapped.map((p) => p.id).join("|");
  if (key !== MAP_FITTED && mapped.length) {
    // Extra room at the bottom so no pin hides under the legend.
    MAP.fitBounds(MAP_LAYER.getBounds(), {
      paddingTopLeft: [40, 40],
      paddingBottomRight: [40, 110],
      maxZoom: 16,
    });
  }
  MAP_FITTED = key;

  writeMapLegend(list, mapped);
}

// Permanent name labels on the open pins, but only once zoomed in far enough
// for them not to pile up on top of each other.
function syncMapLabels() {
  const zoomedIn = MAP.getZoom() >= MAP_LABEL_ZOOM;
  MAP_LAYER?.eachLayer((marker) => {
    const permanent = zoomedIn && marker.place.status.state === "open";
    if (marker.getTooltip()?.options.permanent === permanent) return;
    marker.unbindTooltip();
    marker.bindTooltip(marker.place.name || "Unnamed listing", {
      direction: "top",
      offset: [0, -8],
      className: "pin__label",
      permanent,
    });
  });
}

// Places that share an address (or a building) would hide one another, so
// nudge each repeat a few metres around a small circle.
function spreadDuplicates(places) {
  const seen = new Map();
  const spots = new Map();
  for (const p of places) {
    const key = p.coords.join(",");
    const n = seen.get(key) || 0;
    seen.set(key, n + 1);
    const angle = (n * Math.PI * 2) / 6;
    const r = n ? 0.00012 : 0;
    spots.set(p, [
      p.coords[0] + r * Math.sin(angle),
      p.coords[1] + r * Math.cos(angle) * 1.4,
    ]);
  }
  return spots;
}

function mapPopup(place) {
  const el = make("div", "pin__popup");
  el.append(
    nameNode(place),
    statusNode(place),
    make("p", "pin__today", "Today: " + todayHours(place))
  );
  if (place.tagList.length) el.append(tagsNode(place));
  el.append(contactNode(place, true));
  return el;
}

function writeMapLegend(list, mapped) {
  const legend = document.getElementById("map-legend");
  const count = { open: 0, soon: 0, closed: 0 };
  for (const p of mapped) count[p.status.state]++;
  legend.replaceChildren();
  for (const [stateKey, label] of [
    ["open", "open now"],
    ["soon", "opens later today"],
    ["closed", "closed"],
  ]) {
    if (!count[stateKey]) continue;
    const item = document.createElement("span");
    item.className = "mapview__key";
    item.dataset.state = stateKey;
    item.textContent = `${count[stateKey]} ${label}`;
    legend.append(item);
  }
  const missing = list.length - mapped.length;
  if (missing) {
    const note = document.createElement("span");
    note.className = "mapview__missing";
    note.textContent = `${missing} not yet on the map`;
    note.title = list
      .filter((p) => !p.coords)
      .map((p) => p.name)
      .join(", ");
    legend.append(note);
  }
}

/* --- URL state ---------------------------------------------------------- */

function readURL() {
  const q = new URLSearchParams(location.search);
  if (q.get("open") === "1") state.open = true;
  if (q.get("today") === "1") state.openToday = true;
  const town = q.get("town");
  if (TOWNS.some((t) => t.key === town)) state.town = town;
  for (const t of q.getAll("tag")) state.tags.add(t.toLowerCase());
  const query = q.get("q");
  if (query) state.query = query;
  if (q.get("view") === "map") state.view = "map";
  const sort = q.get("sort");
  if (sort) {
    const [key, dir] = sort.split(".");
    if (SORT_KEYS.includes(key)) {
      state.sortKey = key;
      state.sortDir = dir === "desc" ? "desc" : "asc";
    }
  }
}

function writeURL() {
  const q = new URLSearchParams();
  if (state.open) q.set("open", "1");
  if (state.openToday) q.set("today", "1");
  if (state.town) q.set("town", state.town);
  for (const t of state.tags) q.append("tag", t);
  if (state.query) q.set("q", state.query);
  if (state.sortKey !== "name" || state.sortDir !== "asc") {
    q.set("sort", `${state.sortKey}.${state.sortDir}`);
  }
  if (state.view === "map") q.set("view", "map");
  const qs = q.toString();
  history.replaceState(null, "", qs ? "?" + qs : location.pathname);
}

/* --- Hours: parsing, formatting, open-now ------------------------------- */

// "4 pm", "9:30 pm", "4pm", "12 am" → minutes since midnight, or null.
function parseClock(str) {
  const m = String(str)
    .trim()
    .match(/^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\.?$/i);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (/p/i.test(m[3])) h += 12;
  return h * 60 + (m[2] ? Number(m[2]) : 0);
}

// "4 pm - 9:30 pm" → { start, end } in minutes; end may exceed 1440 (past midnight).
function parseRange(str) {
  const parts = String(str).split(/\s*[–-]\s*/);
  if (parts.length !== 2) return null;
  const start = parseClock(parts[0]);
  let end = parseClock(parts[1]);
  if (start == null || end == null) return null;
  if (end <= start) end += 24 * 60;
  return { start, end };
}

function formatClock(min) {
  min = ((Math.round(min) % 1440) + 1440) % 1440;
  let h = Math.floor(min / 60);
  const m = min % 60;
  const mer = h >= 12 ? "pm" : "am";
  h = h % 12 || 12;
  return (m ? `${h}:${String(m).padStart(2, "0")}` : `${h}`) + mer;
}

function formatRange({ start, end }, compact = false) {
  let a = formatClock(start);
  let b = formatClock(end);
  if (compact) {
    // "11:30am" → "11:30a", and drop it entirely on the start when it matches.
    a = a.replace(/([ap])m$/, "$1");
    b = b.replace(/([ap])m$/, "$1");
  }
  // Drop the meridian on the start time when it matches the end: "4–9pm".
  const aMer = a.slice(compact ? -1 : -2);
  const bMer = b.slice(compact ? -1 : -2);
  const trimmed = aMer === bMer ? a.slice(0, compact ? -1 : -2) : a;
  return `${trimmed}–${b}`;
}

// Under this many minutes from closing, status reads "Closing soon" instead
// of "Open" (state stays "open" — it still counts for the "Open now" filter).
const CLOSING_SOON_MINUTES = 30;

function openStatus(endMin, mins) {
  const closingSoon = endMin - mins <= CLOSING_SOON_MINUTES;
  return {
    state: "open",
    closingSoon,
    text: `${closingSoon ? "Closing soon" : "Open"} · until ${formatClock(endMin)}`,
  };
}

function statusFor(hours) {
  const { dow, mins } = NOW;
  const on = (offset) =>
    (hours[DAY_KEYS[(dow + offset + 7) % 7]] || [])
      .map(parseRange)
      .filter(Boolean)
      .sort((a, b) => a.start - b.start);

  // Still open from a range that started yesterday and crossed midnight.
  for (const r of on(-1)) {
    if (r.end > 1440 && mins < r.end - 1440) {
      return openStatus(r.end - 1440, mins);
    }
  }

  for (const r of on(0)) {
    if (mins >= r.start && mins < r.end) return openStatus(r.end, mins);
    if (mins < r.start) {
      return { state: "soon", text: `Opens ${formatClock(r.start)}` };
    }
  }

  // Done for today: say when it next opens. Day 7 is this weekday again.
  for (let offset = 1; offset <= 7; offset++) {
    const [next] = on(offset);
    if (!next) continue;
    const day = WEEK.find(([key]) => key === DAY_KEYS[(dow + offset) % 7])[1];
    const when =
      offset === 1 ? "tomorrow" : offset === 7 ? `next ${day}` : day;
    return {
      state: "closed",
      text: `Closed · opens ${when} ${formatClock(next.start)}`,
    };
  }
  return { state: "closed", text: "Closed until further notice" };
}

// The day of the week (0 = Sunday) and minutes past midnight, in Maine.
function maineNow() {
  const parts = {};
  for (const { type, value } of new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    weekday: "short",
    hour: "numeric",
    minute: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date())) {
    parts[type] = value;
  }
  return {
    dow: DAY_KEYS.findIndex((k) => parts.weekday.toLowerCase().startsWith(k.slice(0, 2))),
    mins: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function todayKey() {
  return DAY_KEYS[NOW.dow];
}

function rangesOn(place, key) {
  return (place.hours && place.hours[key]) || [];
}

function todayHours(place) {
  const ranges = rangesOn(place, todayKey()).map((raw) => {
    const r = parseRange(raw);
    return r ? formatRange(r) : raw;
  });
  return ranges.join(", ") || "closed";
}

/* --- Small helpers ----------------------------------------------------- */

// Fold case, accents, and apostrophes, so "cafe" finds "Café" and "adas"
// finds "Ada's".
function searchable(text) {
  return String(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .toLowerCase();
}

// [lat, lng] from a record's "lat"/"lng" fields, or null when it has none.
function coordsOf(place) {
  const lat = Number(place.lat);
  const lng = Number(place.lng);
  if (place.lat == null || place.lng == null) return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return [lat, lng];
}

function sortName(name) {
  return String(name || "").replace(/^the\s+/i, "").toLowerCase();
}

// "179 Main St, Thomaston ME 04861" → "179 Main St, Thomaston" — the town
// tail is enough on the board, where there's no room for the state and ZIP.
function shortAddress(addr) {
  return String(addr).replace(/,?\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?\s*$/, "");
}

function titleCase(str) {
  return String(str).replace(/[\w’']+/g, (word) => {
    const lower = word.toLowerCase();
    if (TAG_WORDS[lower]) return TAG_WORDS[lower];
    return word.charAt(0).toUpperCase() + word.slice(1);
  });
}

init();
