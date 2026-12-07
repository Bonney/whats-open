/* ==========================================================================
   Midcoast Maine — builds the guide from restaurants-combined.json.

   Progressive enhancement: the page ships as a slim top bar (the tag
   nav-bar) and an empty <main>. This script assembles the listings as a
   sortable table on wide screens and a card list on narrow ones, works out
   who's open right now, and wires up the tag filters. A second "Map" view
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

const ACRONYMS = { bbq: "BBQ" };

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
const NOW = new Date();

const state = {
  open: false,
  openToday: false,
  tags: new Set(),
  query: "",
  sortKey: "name",
  sortDir: "asc",
  view: "list",
};

init();

async function init() {
  const loading = document.getElementById("loading");

  try {
    const [places, tags] = await Promise.all([
      fetchJSON("restaurants-combined.json"),
      fetchJSON("tags.json").catch(() => []),
    ]);
    TAG_EMOJI = normalizeTags(tags);
    PLACES = (Array.isArray(places) ? places : []).map(enrich);
    loading?.remove();
    setup();
  } catch (err) {
    console.error("Could not load the guide:", err);
    if (loading) {
      loading.textContent =
        "The listings could not be loaded just now — please try again in a moment.";
    }
  }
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
  const searchText = [
    place.name,
    place.address,
    place.description,
    town ? town.name : "",
    ...tagList,
  ]
    .filter(Boolean)
    .join(" \n ")
    .toLowerCase();
  return {
    ...place,
    townKey: town ? town.key : "",
    townName: town ? town.name : "",
    tagList,
    searchText,
    status: statusFor(place.hours || {}, NOW),
    sortName: sortName(place.name),
    coords: coordsOf(place),
  };
}

/* -------------------------------------------------------------------------- */

function setup() {
  const board = document.getElementById("board");

  readURL();

  buildTagNav();
  wireViewSwitch();
  wireSearch();
  wireSorting();
  markTodayColumn();
  trackTopbar();

  board.hidden = false;
  applyAndRender();
  WIDE.addEventListener("change", applyAndRender);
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

/* --- The tag nav-bar ---------------------------------------------------- */

function buildTagNav() {
  const scroll = document.getElementById("tagnav-scroll");
  if (!scroll) return;

  const freq = new Map();
  for (const p of PLACES) {
    for (const t of p.tagList) freq.set(t, (freq.get(t) || 0) + 1);
  }
  const tags = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([t]) => t);

  const openBtn = chip("Open now", { "data-open": "" });
  openBtn.classList.add("chip--open");
  scroll.append(openBtn);

  const openTodayBtn = chip("Open today", { "data-open-today": "" });
  scroll.append(openTodayBtn);

  for (const t of tags) {
    const emoji = TAG_EMOJI[t];
    scroll.append(
      chip((emoji ? emoji + " " : "") + titleCase(t), { "data-tag": t })
    );
  }

  const clearBtn = chip("Clear", { "data-clear": "" });
  clearBtn.classList.add("chip--clear");
  clearBtn.hidden = true;
  scroll.append(clearBtn);

  scroll.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    if (!btn) return;
    if (btn.hasAttribute("data-open")) {
      state.open = !state.open;
    } else if (btn.hasAttribute("data-open-today")) {
      state.openToday = !state.openToday;
    } else if (btn.hasAttribute("data-tag")) {
      const t = btn.dataset.tag;
      if (state.tags.has(t)) state.tags.delete(t);
      else state.tags.add(t);
    } else if (btn.hasAttribute("data-clear")) {
      state.open = false;
      state.openToday = false;
      state.tags.clear();
      state.query = "";
      const input = document.getElementById("search-input");
      if (input) input.value = "";
    }
    applyAndRender();
  });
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
  const todayKey = DAY_KEYS[NOW.getDay()];
  document
    .querySelector(`.board__table thead th.board__day[data-day="${todayKey}"]`)
    ?.classList.add("is-today");
}

// Keep the sticky table header sitting just under the (variable-height) topbar.
function trackTopbar() {
  const bar = document.querySelector(".topbar");
  if (!bar) return;
  const set = () =>
    document.documentElement.style.setProperty(
      "--topbar-h",
      bar.offsetHeight + "px"
    );
  set();
  addEventListener("resize", set);
}

/* --- Filter, sort, render --------------------------------------------------- */

function currentList() {
  const todayKey = DAY_KEYS[NOW.getDay()];
  const list = PLACES.filter((p) => {
    if (state.open && p.status.state !== "open") return false;
    if (state.openToday && !((p.hours && p.hours[todayKey]) || []).length) {
      return false;
    }
    if (
      state.tags.size &&
      ![...state.tags].some((t) => p.tagList.includes(t))
    ) {
      return false;
    }
    if (state.query && !p.searchText.includes(state.query.toLowerCase())) {
      return false;
    }
    return true;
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

  renderTable(list);
  renderCards(list);
  document.getElementById("empty").hidden = list.length > 0;
  if (onMap) renderMap(list);

  const filtering =
    state.open ||
    state.openToday ||
    state.tags.size > 0 ||
    state.query.length > 0;
  for (const btn of document.querySelectorAll("#tagnav-scroll button")) {
    if (btn.hasAttribute("data-open")) {
      btn.setAttribute("aria-pressed", String(state.open));
    } else if (btn.hasAttribute("data-open-today")) {
      btn.setAttribute("aria-pressed", String(state.openToday));
    } else if (btn.hasAttribute("data-tag")) {
      btn.setAttribute("aria-pressed", String(state.tags.has(btn.dataset.tag)));
    } else if (btn.hasAttribute("data-clear")) {
      btn.hidden = !filtering;
    }
  }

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

  writeColophon(list.length);
  writeURL();
}

function renderTable(list) {
  const body = document.getElementById("board-body");
  body.replaceChildren();
  const todayKey = DAY_KEYS[NOW.getDay()];

  for (const p of list) {
    const tr = document.createElement("tr");
    tr.dataset.state = p.status.state;

    tr.append(boardNameCell(p));

    for (const [key] of WEEK) {
      const td = document.createElement("td");
      td.className = "board__day";
      if (key === todayKey) td.classList.add("is-today");

      const ranges = (p.hours && p.hours[key]) || [];
      if (!ranges.length) {
        td.textContent = "–";
        td.dataset.closed = "";
      } else {
        for (const raw of ranges) {
          const parsed = parseRange(raw);
          const span = document.createElement("span");
          span.className = "board__day-range";
          span.title = raw;
          span.textContent = parsed ? formatRange(parsed, true) : raw;
          td.append(span);
        }
      }
      tr.append(td);
    }

    body.append(tr);
  }
}

// The table's name cell — a condensed rendering of the same info as a card
// (name, status, tags, description, contact), minus the weekly hours, which
// the table already shows as its own seven day columns.
function boardNameCell(place) {
  const cell = document.createElement("th");
  cell.scope = "row";
  cell.className = "board__name";

  const head = document.createElement("div");
  head.className = "board__name-head";
  head.append(nameNode(place));
  const status = document.createElement("span");
  status.className = "place__status";
  status.dataset.state = place.status.state;
  if (place.status.closingSoon) status.dataset.closingSoon = "";
  status.textContent = place.status.text;
  head.append(status);
  cell.append(head);

  if (place.tagList.length) {
    const tags = document.createElement("p");
    tags.className = "place__tags";
    for (const tag of place.tagList) {
      const span = document.createElement("span");
      span.className = "tag";
      const emoji = TAG_EMOJI[tag];
      span.textContent = (emoji ? emoji + " " : "") + titleCase(tag);
      tags.append(span);
    }
    cell.append(tags);
  }

  if (place.description) {
    const desc = document.createElement("p");
    desc.className = "place__desc";
    desc.textContent = place.description;
    cell.append(desc);
  }

  if (hasContact(place)) {
    const contact = document.createElement("p");
    contact.className = "place__contact";
    if (place.address) {
      const addr = document.createElement("a");
      addr.className = "place__addr";
      addr.textContent = shortAddress(place.address);
      addr.href =
        "https://www.google.com/maps/search/?api=1&query=" +
        encodeURIComponent(place.address);
      addr.target = "_blank";
      addr.rel = "noopener";
      contact.append(addr);
    }
    if (place.phone) {
      const phone = document.createElement("a");
      phone.className = "place__phone";
      phone.textContent = place.phone;
      phone.href = "tel:" + place.phone.replace(/[^\d+]/g, "");
      contact.append(phone);
    }
    for (const link of contactLinks(place)) contact.append(link);
    cell.append(contact);
  }

  return cell;
}

// Whether a place has anything to show in its .place__contact line.
function hasContact(place) {
  return Boolean(
    place.address ||
      place.phone ||
      place.url ||
      place.facebook ||
      place.instagram ||
      place.order
  );
}

// The web / Facebook / Instagram / online-order links, in that order —
// shared between the card and the table's condensed name cell.
function contactLinks(place) {
  const specs = [
    ["place__web", "url", "Web"],
    ["place__facebook", "facebook", "Facebook"],
    ["place__instagram", "instagram", "Instagram"],
    ["place__order", "order", "Order online"],
  ];
  const links = [];
  for (const [cls, field, label] of specs) {
    if (!place[field]) continue;
    const a = document.createElement("a");
    a.className = cls;
    a.textContent = label;
    a.href = place[field];
    a.target = "_blank";
    a.rel = "noopener";
    links.push(a);
  }
  return links;
}

function renderCards(list) {
  const wrap = document.getElementById("cards");
  wrap.replaceChildren();
  for (const p of list) wrap.append(buildCard(p));
}

function buildCard(place) {
  const tpl = document.getElementById("tpl-card");
  const el = tpl.content.firstElementChild.cloneNode(true);

  // Name — a link when we have a URL, plain text otherwise.
  el.querySelector("[data-name]").replaceWith(nameNode(place));

  // Open / closed status
  const statusEl = el.querySelector("[data-status]");
  statusEl.textContent = place.status.text;
  statusEl.dataset.state = place.status.state;
  if (place.status.closingSoon) statusEl.dataset.closingSoon = "";
  statusEl.hidden = false;
  el.dataset.open = String(place.status.state === "open");

  // Town
  const townEl = el.querySelector("[data-town]");
  if (place.townName) {
    townEl.textContent = place.townName;
    townEl.hidden = false;
  }

  // Tags
  const tagsEl = el.querySelector("[data-tags]");
  if (place.tagList.length) {
    for (const tag of place.tagList) {
      const span = document.createElement("span");
      span.className = "tag";
      const emoji = TAG_EMOJI[tag];
      span.textContent = (emoji ? emoji + " " : "") + titleCase(tag);
      tagsEl.append(span);
    }
    tagsEl.hidden = false;
  }

  // Description (rare, but a few have one)
  const descEl = el.querySelector("[data-desc]");
  if (place.description) {
    descEl.textContent = place.description;
    descEl.hidden = false;
  }

  // Contact
  const addrEl = el.querySelector("[data-addr]");
  if (place.address) {
    addrEl.textContent = shortAddress(place.address);
    addrEl.href =
      "https://www.google.com/maps/search/?api=1&query=" +
      encodeURIComponent(place.address);
    addrEl.target = "_blank";
    addrEl.hidden = false;
  }
  const phoneEl = el.querySelector("[data-phone]");
  if (place.phone) {
    phoneEl.textContent = place.phone;
    phoneEl.href = "tel:" + place.phone.replace(/[^\d+]/g, "");
    phoneEl.hidden = false;
  }
  const linkFields = [
    ["[data-web]", place.url],
    ["[data-facebook]", place.facebook],
    ["[data-instagram]", place.instagram],
    ["[data-order]", place.order],
  ];
  for (const [selector, href] of linkFields) {
    if (!href) continue;
    const a = el.querySelector(selector);
    a.href = href;
    a.hidden = false;
  }
  if (!hasContact(place)) {
    el.querySelector(".place__contact").remove();
  }

  // Weekly schedule
  const dl = el.querySelector("[data-hours]");
  const todayKey = DAY_KEYS[NOW.getDay()];
  for (const [key, short, long] of WEEK) {
    const row = document.createElement("div");
    row.className = "hours__day";
    if (key === todayKey) row.classList.add("is-today");

    const dt = document.createElement("dt");
    const abbr = document.createElement("abbr");
    abbr.title = long;
    abbr.textContent = short;
    dt.append(abbr);

    const dd = document.createElement("dd");
    const ranges = (place.hours && place.hours[key]) || [];
    if (!ranges.length) {
      dd.textContent = "Closed";
      dd.dataset.closed = "";
    } else {
      for (const raw of ranges) {
        const parsed = parseRange(raw);
        const span = document.createElement("span");
        span.className = "hours__val";
        span.title = raw;
        if (parsed) {
          span.append(
            labelled("is-long", formatRange(parsed)),
            labelled("is-compact", formatRange(parsed, true))
          );
        } else {
          span.textContent = raw;
        }
        dd.append(span);
      }
    }
    row.append(dt, dd);
    dl.append(row);
  }
  dl.setAttribute(
    "aria-label",
    `Weekly hours for ${place.name || "this listing"}`
  );

  return el;
}

function nameNode(place) {
  const el = document.createElement(place.url ? "a" : "span");
  el.className = "place__link";
  el.textContent = place.name || "Unnamed listing";
  if (place.url) {
    el.href = place.url;
    el.target = "_blank";
    el.rel = "noopener";
  }
  return el;
}

function chip(label, attrs) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "chip";
  b.setAttribute("aria-pressed", "false");
  b.textContent = label;
  for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
  return b;
}

function writeColophon(shown) {
  const el = document.getElementById("colophon-count");
  if (!el) return;
  const total = PLACES.length;
  el.textContent =
    (shown === total ? `${total} listings` : `${shown} of ${total} listings`) +
    " · Rockland, Thomaston, Camden, Spruce Head & Port Clyde, Maine";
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
    legend.textContent = "The map could not be loaded just now.";
    return;
  }
  // The view may have changed while Leaflet was loading.
  if (!showsMap()) return;

  if (!MAP) {
    MAP = L.map("map", { scrollWheelZoom: true });
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(MAP);
    MAP.setView([44.08, -69.12], 11);
    MAP.on("zoomend", syncMapLabels);
  }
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
  const el = document.createElement("div");
  el.className = "pin__popup";

  const head = document.createElement("div");
  head.className = "place__head";
  head.append(nameNode(place));
  el.append(head);

  const status = document.createElement("p");
  status.className = "place__status";
  status.dataset.state = place.status.state;
  if (place.status.closingSoon) status.dataset.closingSoon = "";
  status.textContent = place.status.text;
  el.append(status);

  const todayKey = DAY_KEYS[NOW.getDay()];
  const ranges = (place.hours && place.hours[todayKey]) || [];
  const today = document.createElement("p");
  today.className = "pin__today";
  today.textContent =
    "Today: " +
    (ranges.length
      ? ranges
          .map((raw) => {
            const r = parseRange(raw);
            return r ? formatRange(r) : raw;
          })
          .join(", ")
      : "closed");
  el.append(today);

  if (place.tagList.length) {
    const tags = document.createElement("p");
    tags.className = "place__tags";
    for (const tag of place.tagList) {
      const span = document.createElement("span");
      span.className = "tag";
      const emoji = TAG_EMOJI[tag];
      span.textContent = (emoji ? emoji + " " : "") + titleCase(tag);
      tags.append(span);
    }
    el.append(tags);
  }

  const contact = document.createElement("p");
  contact.className = "place__contact";
  if (place.address) {
    const addr = document.createElement("a");
    addr.className = "place__addr";
    addr.textContent = "Directions";
    addr.href =
      "https://www.google.com/maps/dir/?api=1&destination=" +
      encodeURIComponent(place.address);
    addr.target = "_blank";
    addr.rel = "noopener";
    contact.append(addr);
  }
  if (place.phone) {
    const phone = document.createElement("a");
    phone.className = "place__phone";
    phone.textContent = place.phone;
    phone.href = "tel:" + place.phone.replace(/[^\d+]/g, "");
    contact.append(phone);
  }
  for (const link of contactLinks(place)) contact.append(link);
  if (contact.childElementCount) el.append(contact);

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

function labelled(cls, text) {
  const span = document.createElement("span");
  span.className = cls;
  span.textContent = text;
  return span;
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

function statusFor(hours, now) {
  const dow = now.getDay();
  const todayKey = DAY_KEYS[dow];
  const yesterdayKey = DAY_KEYS[(dow + 6) % 7];
  const mins = now.getHours() * 60 + now.getMinutes();

  // Still open from a range that started yesterday and crossed midnight.
  for (const raw of hours[yesterdayKey] || []) {
    const r = parseRange(raw);
    if (r && r.end > 1440 && mins < r.end - 1440) {
      return openStatus(r.end - 1440, mins);
    }
  }

  const today = (hours[todayKey] || []).map(parseRange).filter(Boolean);
  let nextOpen = null;
  for (const r of today) {
    if (mins >= r.start && mins < r.end) {
      return openStatus(r.end, mins);
    }
    if (mins < r.start && (nextOpen == null || r.start < nextOpen)) {
      nextOpen = r.start;
    }
  }
  if (nextOpen != null) {
    return { state: "soon", text: `Opens ${formatClock(nextOpen)}` };
  }
  if ((hours[todayKey] || []).length) {
    return { state: "closed", text: "Closed now" };
  }
  return { state: "closed", text: "Closed today" };
}

/* --- Small helpers ----------------------------------------------------- */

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
    if (ACRONYMS[lower]) return ACRONYMS[lower];
    return word.charAt(0).toUpperCase() + word.slice(1);
  });
}
