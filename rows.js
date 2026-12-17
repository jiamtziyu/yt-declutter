// Netflix-style rows on Home, Search, Subscriptions and a channel's Videos tab.
// YouTube's own list stays on the page, hidden off-screen, so it keeps loading
// results and keeps its own hover preview. We read its tiles and draw:
//   - a big main video at the top that plays YouTube's preview on its own,
//   - a first row of tall (portrait) tiles that shares the first screen with it,
//   - more rows of wide tiles below.
// Rest the mouse on any tile: the main video changes to it and plays it.
// Uses `settings` from content.js. content.js calls syncRows().

const NF_PER_ROW = 8; // tiles per row on Home, Search and Channel
const NF_HOME_MAX = 30; // Home stops after this many videos
const NF_TICK_MS = 700; // how often to look for new tiles
const NF_FOCUS_MS = 450; // rest this long on a tile before the main video changes to it
const NF_PREVIEW_TRIES = 2; // YouTube's first preview after a page load sometimes fails
const NF_PREVIEW_CHECK_MS = 6000; // give up on a preview that never plays (the first one can be slow)
const NF_HERO_SHARE = 0.58; // the main video's share of the first screen; the portrait row gets the rest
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

function nfImg(id) {
  const img = new Image();
  img.alt = "";
  img.decoding = "async";
  img.src = `https://i.ytimg.com/vi/${id}/hq720.jpg`;
  img.onerror = () => {
    img.onerror = null;
    img.src = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  };
  return img;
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
  const img = nfImg(item.id);
  img.loading = "lazy";
  thumb.append(img, nfEl("span", "ytd-nf-len"));
  // The title shows under wide tiles, and over the picture on tall tiles.
  const text = nfEl("div", "ytd-nf-text");
  text.append(nfEl("div", "ytd-nf-title"), nfEl("div", "ytd-nf-chan"));
  el.append(thumb, text);

  el.addEventListener("mouseenter", () => {
    clearTimeout(nf.focusTimer);
    nf.focusTimer = setTimeout(() => nfSetHero(item), NF_FOCUS_MS);
  });
  el.addEventListener("mouseleave", () => clearTimeout(nf.focusTimer));
  el.addEventListener("focus", () => nfSetHero(item));
  el.addEventListener("click", () => nfOpen(item));
  el.addEventListener("keydown", (e) => {
    if (e.key === "Enter") nfOpen(item);
  });
  item.el = el;
  nfFill(item);
  return el;
}

function nfSetText(root, sel, text) {
  const n = root.querySelector(sel);
  if (n && n.textContent !== text) n.textContent = text;
}

// Put the latest text into a tile, and into the main video if it shows this item.
function nfFill(item) {
  if (item.el) {
    nfSetText(item.el, ".ytd-nf-len", item.duration || "");
    nfSetText(item.el, ".ytd-nf-title", item.title || "");
    nfSetText(item.el, ".ytd-nf-chan", item.channel || "");
  }
  if (nf.hero === item) nfFillHero();
}

function nfRender() {
  const page = NF_PAGES[nf.kind];
  nf.items.forEach((item, i) => {
    if (!item.el) {
      const { key, name } = page.byDay
        ? nfDayRow(item.age)
        : { key: Math.floor(i / NF_PER_ROW), name: page.rowName(Math.floor(i / NF_PER_ROW)) };
      nfRow(key, name).strip.append(nfTile(item));
    } else {
      nfFill(item);
    }
  });
  if (!nf.hero && nf.items[0]) nfSetHero(nf.items[0]);
  nf.endEl.textContent = nf.capped ? "That's today's feed." : "";
}

/* ---------- The main video ---------- */

function nfMakeHero() {
  const hero = nfEl("div", "ytd-nf-hero");
  const bg = nfEl("div", "ytd-nf-hero-bg"); // blurred copy of the picture, edge to edge
  const media = nfEl("div", "ytd-nf-hero-media"); // the 16:9 picture; the preview plays over it
  media.append(nfEl("span", "ytd-nf-len"));
  const info = nfEl("div", "ytd-nf-hero-info");
  info.append(
    nfEl("div", "ytd-nf-hero-title"),
    nfEl("div", "ytd-nf-hero-chan"),
    nfEl("div", "ytd-nf-hero-meta"),
    nfEl("div", "ytd-nf-hero-desc")
  );
  const play = nfEl("button", "ytd-nf-hero-play", "▶  Play");
  play.type = "button";
  info.append(play);
  hero.append(bg, media, info);
  hero.addEventListener("click", () => nf.hero && nfOpen(nf.hero));
  return hero;
}

function nfSetHero(item) {
  if (!nf || nf.hero === item) return;
  nfStopPreview();
  nf.hero = item;
  nf.tries = 0;
  for (const it of nf.items) it.el?.classList.toggle("ytd-nf-current", it === item);
  for (const sel of [".ytd-nf-hero-bg", ".ytd-nf-hero-media"]) {
    const box = nf.heroEl.querySelector(sel);
    box.querySelector("img")?.remove();
    box.prepend(nfImg(item.id));
  }
  nfFillHero();
  nfFetchDesc(item);
  if (nfHeroInView()) nfStartPreview(item);
}

function nfFillHero() {
  const it = nf.hero;
  const h = nf.heroEl;
  nfSetText(h, ".ytd-nf-hero-title", it.title || "");
  nfSetText(h, ".ytd-nf-hero-chan", it.channel || "");
  nfSetText(h, ".ytd-nf-hero-meta", [it.duration, it.age, it.views].filter(Boolean).join(" · "));
  nfSetText(h, ".ytd-nf-hero-desc", it.desc || "");
  nfSetText(h, ".ytd-nf-len", it.duration || "");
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

function nfHeroInView() {
  const r = nf.heroEl.querySelector(".ytd-nf-hero-media").getBoundingClientRect();
  return r.width > 0 && r.bottom > r.height / 2 && r.top < innerHeight - r.height / 2;
}

// The first screen holds the main video and the portrait row, nothing cut off.
function nfFitScreen() {
  const top = nf.box.getBoundingClientRect().top + scrollY;
  const h = Math.max(420, innerHeight - top - 12);
  nf.box.style.setProperty("--nf-screen", `${h}px`);
  nf.box.style.setProperty("--nf-hero-h", `${Math.round(h * NF_HERO_SHARE)}px`);
}

/* ---------- Preview ---------- */

const NF_ENTER = ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"];
const NF_LEAVE = ["pointerout", "pointerleave", "mouseout", "mouseleave"];

function nfFire(el, types) {
  const r = el.getBoundingClientRect();
  const opts = { bubbles: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  for (const t of types) el.dispatchEvent(new (t.startsWith("pointer") ? PointerEvent : MouseEvent)(t, opts));
}

// YouTube's preview box is pinned to the screen. Keep it on the main video's picture.
function nfPlacePreview() {
  const r = nf?.heroEl.querySelector(".ytd-nf-hero-media").getBoundingClientRect();
  if (!r) return;
  const root = document.documentElement;
  root.style.setProperty("--nf-pv-x", `${r.left}px`);
  root.style.setProperty("--nf-pv-y", `${r.top}px`);
  root.style.setProperty("--nf-pv-w", `${r.width}px`);
  root.style.setProperty("--nf-pv-h", `${r.height}px`);
}

function nfStartPreview(item) {
  const thumb = item.tile?.isConnected && item.tile.querySelector("ytd-thumbnail, yt-thumbnail-view-model, a[href^='/watch']");
  if (!thumb) return;
  nfPlacePreview();
  document.documentElement.classList.add("ytd-nf-previewing");
  nf.previewing = { item, thumb };
  nf.tries++;
  nfFire(thumb, NF_ENTER);

  // Wait for YouTube's preview, then turn its sound on.
  const t0 = Date.now();
  clearInterval(nf.checkTimer);
  nf.checkTimer = setInterval(() => {
    if (!nf || nf.previewing?.item !== item) return clearInterval(nf?.checkTimer);
    const v = document.querySelector("ytd-video-preview video");
    if (v && !v.paused && v.currentTime > 0) {
      clearInterval(nf.checkTimer);
      nf.heroEl.classList.add("ytd-nf-playing");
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
      nfStopPreview(); // no preview: the main video keeps its picture
      if (nf.tries < NF_PREVIEW_TRIES && nf.hero === item && nfHeroInView()) setTimeout(() => nf?.hero === item && nfStartPreview(item), 300);
    }
  }, 150);
}

function nfStopPreview() {
  if (!nf) return;
  clearInterval(nf.checkTimer);
  if (nf.previewing) {
    nfFire(nf.previewing.thumb, NF_LEAVE);
    nf.previewing = null;
  }
  nf.heroEl.classList.remove("ytd-nf-playing");
  document.documentElement.classList.remove("ytd-nf-previewing");
}

// Play while the main video is on screen; stop when you scroll away from it.
function nfOnScroll() {
  if (!nf) return;
  nfMaybeLoad();
  const seen = nfHeroInView();
  if (nf.previewing) {
    if (seen) nfPlacePreview();
    else nfStopPreview();
  } else if (seen && nf.hero && nf.tries < NF_PREVIEW_TRIES) {
    nf.tries = 0;
    nfStartPreview(nf.hero);
  }
}

function nfOnResize() {
  if (!nf) return;
  nfFitScreen();
  nfPlacePreview();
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
  nfFitScreen();
  nfMaybeLoad();
  // Play the main video on its own once it is laid out and on screen.
  if (nf.hero && !nf.previewing && nf.tries === 0 && nfHeroInView()) nfStartPreview(nf.hero);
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
  const heroEl = nfMakeHero();
  box.append(heroEl, endEl);
  nf = {
    kind, key: location.pathname + location.search, box, heroEl, endEl,
    items: [], byId: new Map(), rows: new Map(), src: null, capped: false,
    hero: null, focusTimer: 0, previewing: null, checkTimer: 0, tries: 0,
    timer: setInterval(nfTick, NF_TICK_MS),
  };
  document.documentElement.classList.add("ytd-nf-active");
  window.addEventListener("scroll", nfOnScroll, { passive: true });
  window.addEventListener("resize", nfOnResize, { passive: true });
  nfTick();
}

function nfUnmount() {
  nfStopPreview();
  clearInterval(nf.timer);
  clearTimeout(nf.focusTimer);
  window.removeEventListener("scroll", nfOnScroll);
  window.removeEventListener("resize", nfOnResize);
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
