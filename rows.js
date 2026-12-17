// Netflix-style rows on Home, Search, Subscriptions and a channel's Videos tab.
// YouTube's own list stays on the page, hidden off-screen, so it keeps loading
// results and keeps its own hover preview. We read its tiles and draw rows.
// Rest the mouse on a tile: it grows in place and plays YouTube's preview.
// Uses `settings` from content.js. content.js calls syncRows().

const NF_PER_ROW = 8; // tiles per row on Home, Search and Channel
const NF_HOME_MAX = 30; // Home stops after this many videos
const NF_TICK_MS = 700; // how often to look for new tiles
const NF_GROW_MS = 600; // rest this long on a tile before it grows
const NF_GROW_ANIM_MS = 380; // grow animation; the preview starts after it
const NF_PREVIEW_CHECK_MS = 6000; // give up on a preview that never plays (the first one can be slow)
const NF_MORE_PX = 700; // load more when the last row is this close to the screen bottom

let nf = null; // state while mounted, otherwise null

/* ---------- Pages ---------- */

// Each page: where YouTube's list is, which tiles count, and how rows are named.
const NF_PAGES = {
  home: {
    match: () => location.pathname === "/",
    source: 'ytd-browse[page-subtype="home"]:not([hidden]) ytd-rich-grid-renderer',
    tiles: "ytd-rich-item-renderer",
    max: NF_HOME_MAX,
    rowName: (i) => (i === 0 ? "For you" : "More for you"),
  },
  search: {
    match: () => location.pathname === "/results",
    source: "ytd-search ytd-section-list-renderer",
    tiles: "ytd-video-renderer",
    rowName: (i) => (i === 0 ? "Top results" : "More results"),
  },
  subs: {
    match: () => location.pathname === "/feed/subscriptions",
    source: 'ytd-browse[page-subtype="subscriptions"]:not([hidden]) ytd-rich-grid-renderer',
    tiles: "ytd-rich-item-renderer",
    byDay: true,
  },
  channel: {
    match: () => /^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)\/videos\/?$/.test(location.pathname),
    source: 'ytd-browse[page-subtype="channels"]:not([hidden]) ytd-rich-grid-renderer',
    tiles: "ytd-rich-item-renderer",
    rowName: (i) => (i === 0 ? "Latest uploads" : "Earlier uploads"),
  },
};

function nfPageKind() {
  if (!settings.rows) return null;
  if (location.pathname === "/" && settings.home) return null; // "Hide Home feed" wins
  return Object.keys(NF_PAGES).find((k) => NF_PAGES[k].match()) || null;
}

/* ---------- Reading YouTube's tiles ---------- */

const NF_RE_VIEWS = /^(no|[\d.,]+\s*[KMB]?)\s+views?$/i;
const NF_RE_AGE = /\bago$|^streamed|^premiered/i;
const NF_RE_WATCHING = /\bwatching$/i;
const NF_RE_COUNT = /^[\d.,]+\s*(k|m|b|bn)?$/i;
const NF_RE_DUR = /^\d{1,2}:\d{2}(:\d{2})?$/;
const NF_RE_BADGE = /^(•|new|live|mix|sponsored|ad|verified|shorts?|4k|hd|cc|\d+\s*(of|\/)\s*\d+)$/i;

function nfLeafTexts(tile) {
  const out = [];
  const w = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const t = w.currentNode.nodeValue.replace(/\s+/g, " ").trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

// Class names change often, so read the tile by what the text looks like.
function nfReadTile(tile) {
  const leaves = nfLeafTexts(tile);
  const rest = leaves.filter(
    (t) => !NF_RE_DUR.test(t) && !NF_RE_AGE.test(t) && !NF_RE_BADGE.test(t) && !NF_RE_WATCHING.test(t) && !NF_RE_COUNT.test(t)
  );
  const titleEl = tile.querySelector("#video-title, h3[title], a.yt-lockup-metadata-view-model__title, h3 a, h3");
  let title = (titleEl?.getAttribute("title") || titleEl?.textContent || "").replace(/\s+/g, " ").trim();
  if (!title) title = rest.filter((t) => !NF_RE_VIEWS.test(t)).sort((x, y) => y.length - x.length)[0] || "";
  const desc = (tile.querySelector('[class*="metadata-snippet-text"], #description-text')?.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
  // "70K views", or just "65k" in YouTube's newer layouts.
  const short = leaves.find((t) => NF_RE_COUNT.test(t));
  const views = leaves.find((t) => NF_RE_VIEWS.test(t)) || (short ? `${short} views` : "");
  // The channel name sits just after the title in reading order.
  const after = rest.slice(rest.findIndex((t) => title.startsWith(t) || t === title) + 1);
  const pick = (list) => list.find((t) => t !== title && t !== desc && !NF_RE_VIEWS.test(t) && t.length < 60);
  const channel =
    (tile.querySelector("ytd-channel-name a, #channel-name a")?.textContent || "").trim() || pick(after) || pick(rest) || "";
  const duration = leaves.find((t) => NF_RE_DUR.test(t)) || (leaves.some((t) => /^live$/i.test(t)) ? "LIVE" : "");
  const age = leaves.find((t) => NF_RE_AGE.test(t)) || "";
  return { title, channel, views, duration, age, desc };
}

// Subscriptions: one row per day, from YouTube's own "3 hours ago" text.
function nfDayRow(age) {
  // YouTube writes both "3 hours ago" and "3 hr ago".
  const m = age.match(/(\d+)\s*(s|sec|second|m|min|minute|h|hr|hour|d|day|w|wk|week|mo|month|y|yr|year)s?\b/i);
  if (!m) return { key: 9, name: "Older" };
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (/^(s|sec|second|m|min|minute|h|hr|hour)$/.test(unit)) return { key: 0, name: "Today" };
  const day = /^(d|day)$/.test(unit);
  if (day && n === 1) return { key: 1, name: "Yesterday" };
  if (day || (/^(w|wk|week)$/.test(unit) && n === 1)) return { key: 2, name: "This week" };
  return { key: 9, name: "Older" };
}

function nfCollect() {
  const page = NF_PAGES[nf.kind];
  const src = document.querySelector(page.source);
  if (!src) return;
  if (nf.src !== src) {
    nf.src?.removeAttribute("ytd-nf-source");
    nf.src = src;
    src.setAttribute("ytd-nf-source", ""); // declutter.css moves it off-screen
  }
  for (const tile of src.querySelectorAll(page.tiles)) {
    // Skip ads, mixes, Shorts and side shelves such as "People also watched".
    if (tile.closest("ytd-shelf-renderer, ytd-reel-shelf-renderer, ytd-rich-shelf-renderer, ytd-horizontal-card-list-renderer")) continue;
    if (tile.querySelector("ytd-ad-slot-renderer, ytd-radio-renderer, ytd-compact-radio-renderer")) continue;
    const a = tile.querySelector('a[href^="/watch"]');
    if (!a) continue;
    const url = new URL(a.getAttribute("href"), location.origin);
    const id = url.searchParams.get("v");
    if (!id || url.searchParams.has("start_radio") || url.searchParams.has("list")) continue;

    const known = nf.byId.get(id);
    const info = nfReadTile(tile);
    if (known) {
      // Tiles fill in late. Keep the best text we have seen.
      known.tile = tile;
      known.anchor = a;
      for (const k of Object.keys(info)) known[k] = known[k] || info[k];
      continue;
    }
    if (page.max && nf.items.length >= page.max) {
      nf.capped = true;
      break;
    }
    const item = { id, tile, anchor: a, ...info };
    nf.byId.set(id, item);
    nf.items.push(item);
  }
}

/* ---------- Drawing ---------- */

function nfEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

function nfRow(key, name) {
  let row = nf.rows.get(key);
  if (row) return row;
  const el = nfEl("section", "ytd-nf-row");
  el.append(nfEl("h2", "ytd-nf-row-name", name));
  const wrap = nfEl("div", "ytd-nf-wrap");
  const strip = nfEl("div", "ytd-nf-strip");
  const prev = nfEl("button", "ytd-nf-arrow ytd-nf-prev", "‹");
  const next = nfEl("button", "ytd-nf-arrow ytd-nf-next", "›");
  prev.type = next.type = "button";
  prev.setAttribute("aria-label", "Scroll left");
  next.setAttribute("aria-label", "Scroll right");
  prev.addEventListener("click", () => strip.scrollBy({ left: -strip.clientWidth * 0.8, behavior: "smooth" }));
  next.addEventListener("click", () => strip.scrollBy({ left: strip.clientWidth * 0.8, behavior: "smooth" }));
  strip.addEventListener("scroll", nfFollowPreview, { passive: true });
  wrap.append(prev, strip, next);
  el.append(wrap);
  // Keep rows in key order (Subscriptions can add "Today" after "Older" has started).
  const after = [...nf.rows.entries()].filter(([k]) => k > key).sort((x, y) => x[0] - y[0])[0];
  if (after) nf.box.insertBefore(el, after[1].el);
  else nf.box.insertBefore(el, nf.endEl);
  row = { el, strip };
  nf.rows.set(key, row);
  return row;
}

function nfTile(item) {
  const el = nfEl("div", "ytd-nf-tile");
  el.tabIndex = 0;
  const thumb = nfEl("div", "ytd-nf-thumb");
  const img = new Image();
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";
  img.src = `https://i.ytimg.com/vi/${item.id}/hq720.jpg`;
  img.onerror = () => {
    img.onerror = null;
    img.src = `https://i.ytimg.com/vi/${item.id}/mqdefault.jpg`;
  };
  thumb.append(img, nfEl("span", "ytd-nf-len"));
  const title = nfEl("div", "ytd-nf-title");
  const chan = nfEl("div", "ytd-nf-chan");
  const meta = nfEl("div", "ytd-nf-meta"); // length · age · views, shown when grown
  const desc = nfEl("div", "ytd-nf-desc"); // first line of the description, shown when grown
  el.append(thumb, title, chan, meta, desc);

  el.addEventListener("mouseenter", () => nfArm(item));
  el.addEventListener("mouseleave", () => nfShrink(item));
  el.addEventListener("click", () => nfOpen(item));
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") nfOpen(item);
  });
  item.el = el;
  nfFill(item);
  return el;
}

// Put the latest text into a tile.
function nfFill(item) {
  const el = item.el;
  if (!el) return;
  const set = (sel, text) => {
    const n = el.querySelector(sel);
    if (n.textContent !== text) n.textContent = text;
  };
  set(".ytd-nf-len", item.duration || "");
  set(".ytd-nf-title", item.title || "");
  set(".ytd-nf-chan", item.channel || "");
  set(".ytd-nf-meta", [item.duration, item.age, item.views].filter(Boolean).join(" · "));
  set(".ytd-nf-desc", (item.desc || "").split(/\n/)[0]);
}

function nfRender() {
  const page = NF_PAGES[nf.kind];
  nf.items.forEach((item, i) => {
    if (!item.el) {
      const { key, name } = page.byDay ? nfDayRow(item.age) : { key: Math.floor(i / NF_PER_ROW), name: page.rowName(Math.floor(i / NF_PER_ROW)) };
      nfRow(key, name).strip.append(nfTile(item));
    } else {
      nfFill(item);
    }
  });
  nf.endEl.textContent = nf.capped ? "That's today's feed." : "";
}

/* ---------- Grow and preview ---------- */

const NF_ENTER = ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"];
const NF_LEAVE = ["pointerout", "pointerleave", "mouseout", "mouseleave"];

function nfFire(el, types) {
  const r = el.getBoundingClientRect();
  const opts = { bubbles: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  for (const t of types) el.dispatchEvent(new (t.startsWith("pointer") ? PointerEvent : MouseEvent)(t, opts));
}

function nfArm(item) {
  clearTimeout(nf.growTimer);
  nf.growTimer = setTimeout(() => nfGrow(item), NF_GROW_MS);
}

function nfGrow(item) {
  if (!nf || nf.grown === item) return;
  if (nf.grown) nfShrink(nf.grown);
  nf.grown = item;
  item.el.classList.add("ytd-nf-grown");
  // Keep the grown tile fully inside its row.
  setTimeout(() => {
    if (nf?.grown !== item) return;
    item.el.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, NF_GROW_ANIM_MS);
  setTimeout(() => nf?.grown === item && nfStartPreview(item), NF_GROW_ANIM_MS + 120);
  nfFetchDesc(item);
}

function nfShrink(item) {
  clearTimeout(nf?.growTimer);
  if (!nf || nf.grown !== item) return;
  nfStopPreview();
  item.el.classList.remove("ytd-nf-grown");
  nf.grown = null;
}

// Search tiles carry a description line; other pages need it from the watch page.
async function nfFetchDesc(item) {
  if (item.desc || item.descTried) return;
  item.descTried = true;
  try {
    const html = await fetch(`/watch?v=${item.id}`, { credentials: "same-origin" }).then((r) => r.text());
    const raw = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/)?.[1];
    if (raw) item.desc = JSON.parse(`"${raw}"`).split("\n").find((l) => l.trim()) || "";
    if (nf) nfFill(item);
  } catch {
    item.descTried = false;
  }
}

function nfPlaceThumbVars() {
  const thumb = nf?.grown?.el.querySelector(".ytd-nf-thumb");
  if (!thumb) return;
  const r = thumb.getBoundingClientRect();
  const root = document.documentElement;
  root.style.setProperty("--nf-pv-x", `${r.left}px`);
  root.style.setProperty("--nf-pv-y", `${r.top}px`);
  root.style.setProperty("--nf-pv-w", `${r.width}px`);
  root.style.setProperty("--nf-pv-h", `${r.height}px`);
}

// The preview box is pinned to the screen. Move it with the tile on scroll.
function nfFollowPreview() {
  if (nf?.previewing) nfPlaceThumbVars();
}

function nfStartPreview(item) {
  const thumb = item.tile?.querySelector("ytd-thumbnail, yt-thumbnail-view-model, a[href^='/watch']");
  if (!thumb) return;
  nfPlaceThumbVars();
  document.documentElement.classList.add("ytd-nf-previewing");
  nf.previewing = { item, thumb };
  nfFire(thumb, NF_ENTER);

  // Wait for YouTube's preview, then turn its sound on.
  const t0 = Date.now();
  clearInterval(nf.checkTimer);
  nf.checkTimer = setInterval(() => {
    if (!nf || nf.previewing?.item !== item) return clearInterval(nf?.checkTimer);
    const v = document.querySelector("ytd-video-preview video");
    if (v && !v.paused && v.currentTime > 0) {
      clearInterval(nf.checkTimer);
      item.el.classList.add("ytd-nf-playing");
      if (settings.rowsSound && v.muted) {
        v.muted = false; // Chrome may refuse until you have clicked on the page once
        if (v.paused) {
          v.muted = true;
          v.play().catch(() => {});
        }
      }
      return;
    }
    if (Date.now() - t0 > NF_PREVIEW_CHECK_MS) {
      clearInterval(nf.checkTimer);
      nfStopPreview(); // no preview: the tile stays grown, with its picture
    }
  }, 150);
}

function nfStopPreview() {
  if (!nf) return;
  clearInterval(nf.checkTimer);
  if (nf.previewing) {
    nfFire(nf.previewing.thumb, NF_LEAVE);
    nf.previewing.item.el.classList.remove("ytd-nf-playing");
    nf.previewing = null;
  }
  document.documentElement.classList.remove("ytd-nf-previewing");
}

function nfOpen(item) {
  nfStopPreview();
  // Click YouTube's own link, so the page changes without a reload.
  if (item.anchor?.isConnected) item.anchor.click();
  else location.assign(`/watch?v=${item.id}`);
}

/* ---------- Loading more ---------- */

// YouTube loads more when its "load more" marker comes into view. Its list is
// off-screen, so when our last row nears the bottom of the screen we pin that
// marker inside the screen for a moment (invisibly; see .ytd-nf-more in CSS).
function nfMaybeLoad() {
  const page = NF_PAGES[nf.kind];
  if (page.max && nf.items.length >= page.max) return document.documentElement.classList.remove("ytd-nf-more");
  const near = nf.box.getBoundingClientRect().bottom < innerHeight + NF_MORE_PX;
  document.documentElement.classList.toggle("ytd-nf-more", near);
}

function nfTick() {
  if (!nf) return;
  if (!nf.box.isConnected) nfPlaceBox();
  nfCollect();
  nfRender();
  nfMaybeLoad();
}

/* ---------- Mount and unmount ---------- */

// Our rows sit just before YouTube's (hidden) list.
function nfPlaceBox() {
  const src = document.querySelector(NF_PAGES[nf.kind].source);
  if (src && src.previousElementSibling !== nf.box) src.before(nf.box);
}

function nfMount(kind) {
  const box = nfEl("div");
  box.id = "ytd-nf";
  box.dataset.page = kind;
  const endEl = nfEl("div", "ytd-nf-end");
  box.append(endEl);
  nf = {
    kind, key: location.pathname + location.search, box, endEl,
    items: [], byId: new Map(), rows: new Map(), src: null, capped: false,
    grown: null, growTimer: 0, previewing: null, checkTimer: 0,
    timer: setInterval(nfTick, NF_TICK_MS),
  };
  document.documentElement.classList.add("ytd-nf-active");
  window.addEventListener("scroll", nfFollowPreview, { passive: true });
  window.addEventListener("scroll", nfMaybeLoadOnScroll, { passive: true });
  nfTick();
}

function nfMaybeLoadOnScroll() {
  if (nf) nfMaybeLoad();
}

function nfUnmount() {
  nfStopPreview();
  clearInterval(nf.timer);
  clearTimeout(nf.growTimer);
  window.removeEventListener("scroll", nfFollowPreview);
  window.removeEventListener("scroll", nfMaybeLoadOnScroll);
  nf.src?.removeAttribute("ytd-nf-source");
  nf.box.remove();
  nf = null;
  document.documentElement.classList.remove("ytd-nf-active", "ytd-nf-more", "ytd-nf-previewing");
}

// Called by content.js on load, on page change, and when a switch changes.
// eslint-disable-next-line no-unused-vars
function syncRows() {
  if (!document.body) return;
  const kind = nfPageKind();
  const key = location.pathname + location.search;
  if (nf && (nf.kind !== kind || nf.key !== key)) nfUnmount();
  if (kind && !nf) nfMount(kind);
}
