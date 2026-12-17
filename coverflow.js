// Cover Flow Home feed: one video at a time, old iTunes style.
// Reads tiles from YouTube's hidden Home grid and shows them in its own layer.
// Uses `settings` from content.js. content.js calls syncCoverFlow().

const CF_MAX = 30; // videos shown before the "end of feed" card
const CF_TICK_MS = 700; // how often to look for new tiles
const CF_LOAD_MS = 900; // minimum gap between "load more" scrolls
const CF_STALL_TICKS = 10; // ticks with no new tiles before we call it the end
const CF_VISIBLE = 6; // cards drawn each side of the center

let cf = null; // state while mounted, otherwise null

function cfShouldRun() {
  // "Hide Home feed" blocks the grid from loading, so it wins.
  return !!settings.coverflow && !settings.home && location.pathname === "/";
}

function cfEntries() {
  return cf.done ? cf.cards.concat([{ end: true }]) : cf.cards;
}

/* ---------- Reading YouTube's tiles ---------- */

function cfCollect() {
  const tiles = document.querySelectorAll(
    'ytd-browse[page-subtype="home"] ytd-rich-item-renderer'
  );
  for (const tile of tiles) {
    if (tile.querySelector("ytd-ad-slot-renderer, ytd-radio-renderer, ytd-compact-radio-renderer")) continue;
    const a = tile.querySelector('a[href^="/watch"]'); // Shorts use /shorts/, so they drop out here
    if (!a) continue;
    const url = new URL(a.getAttribute("href"), location.origin);
    const id = url.searchParams.get("v");
    if (!id || url.searchParams.has("start_radio")) continue;

    const titleEl = tile.querySelector("#video-title, a.yt-lockup-metadata-view-model__title");
    const title = (titleEl?.textContent || a.getAttribute("title") || a.getAttribute("aria-label") || "").trim();
    const chanEl = tile.querySelector(
      "ytd-channel-name a, #channel-name a, .yt-content-metadata-view-model__metadata-text"
    );
    const channel = (chanEl?.textContent || "").trim();

    const known = cf.byId.get(id);
    if (known) {
      // Tiles fill in late. Keep the best text we have seen.
      if (!known.title && title) known.title = title;
      if (!known.channel && channel) known.channel = channel;
      known.anchor = a;
      continue;
    }
    if (cf.cards.length >= CF_MAX) break;
    const card = { id, anchor: a, title, channel };
    cf.byId.set(id, card);
    cf.cards.push(card);
  }
}

/* ---------- Drawing ---------- */

function cfMakeEl(entry, i) {
  const el = document.createElement("div");
  el.className = "ytd-cf-card";
  if (entry.end) {
    el.classList.add("ytd-cf-end");
    el.textContent = "That's today's feed.";
  } else {
    const img = new Image();
    img.alt = "";
    img.draggable = false;
    img.src = `https://i.ytimg.com/vi/${entry.id}/hq720.jpg`;
    img.onerror = () => {
      img.onerror = null;
      img.src = `https://i.ytimg.com/vi/${entry.id}/mqdefault.jpg`;
    };
    el.append(img);
  }
  el.addEventListener("click", () => (i === cf.index ? cfOpen() : cfGo(i)));
  cf.stage.append(el);
  return el;
}

function cfRender() {
  const entries = cfEntries();
  while (cf.els.length < entries.length) {
    cf.els.push(cfMakeEl(entries[cf.els.length], cf.els.length));
  }
  cf.index = Math.max(0, Math.min(cf.index, entries.length - 1));

  cf.els.forEach((el, i) => {
    const d = i - cf.index;
    const abs = Math.abs(d);
    const s = Math.sign(d);
    const w = el.offsetWidth;
    const x = d === 0 ? 0 : s * (w * 0.62 + (abs - 1) * w * 0.2);
    const z = d === 0 ? 0 : -180;
    const r = d === 0 ? 0 : s * 58; // outer edge turns away, like Cover Flow
    el.style.transform = `translateX(${x}px) translateZ(${z}px) rotateY(${r}deg)`;
    el.style.zIndex = String(100 - abs);
    el.style.opacity = abs > CF_VISIBLE ? "0" : "1";
    el.style.pointerEvents = abs > CF_VISIBLE ? "none" : "auto";
    el.classList.toggle("ytd-cf-center", d === 0);
  });

  const cur = entries[cf.index];
  cf.titleEl.textContent = !cur ? "Loading…" : cur.end ? "Come back tomorrow." : cur.title || "";
  cf.chanEl.textContent = cur && !cur.end ? cur.channel || "" : "";
  cf.countEl.textContent = entries.length ? `${cf.index + 1} / ${entries.length}` : "";
}

/* ---------- Moving and opening ---------- */

function cfGo(i) {
  if (!cf) return;
  cf.index = i;
  cfRender();
  cfMaybeLoad();
}

function cfOpen() {
  const cur = cfEntries()[cf.index];
  if (!cur || cur.end) return;
  // Click YouTube's own link so the page changes without a reload.
  if (cur.anchor?.isConnected) cur.anchor.click();
  else location.assign(`/watch?v=${cur.id}`);
}

// YouTube loads more tiles when the page scrolls to the bottom.
// The grid is hidden but still has height, so scroll the page itself.
function cfMaybeLoad() {
  if (cf.done || cf.index < cf.cards.length - 6) return;
  const now = Date.now();
  if (now - cf.lastLoad < CF_LOAD_MS) return;
  cf.lastLoad = now;
  cf.scrolled = true;
  window.scrollTo(0, document.documentElement.scrollHeight);
}

function cfTick() {
  if (!cf) return;
  const before = cf.cards.length;
  cfCollect();
  const nearEnd = cf.index >= cf.cards.length - 6;
  cf.stall = cf.cards.length === before && nearEnd ? cf.stall + 1 : 0;
  if (!cf.done && (cf.cards.length >= CF_MAX || cf.stall >= CF_STALL_TICKS)) cf.done = true;
  cfRender();
  cfMaybeLoad();
}

function cfKey(e) {
  if (!cf || document.documentElement.classList.contains("ytd-cf-grid")) return;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if (e.key === "ArrowRight") cfGo(cf.index + 1);
  else if (e.key === "ArrowLeft") cfGo(cf.index - 1);
  else if (e.key === "Enter") cfOpen();
  else return;
  e.preventDefault();
}
document.addEventListener("keydown", cfKey);

/* ---------- Mount and unmount ---------- */

function cfMount() {
  const root = document.createElement("div");
  root.id = "ytd-cf";

  const stage = document.createElement("div");
  stage.className = "ytd-cf-stage";

  const info = document.createElement("div");
  info.className = "ytd-cf-info";
  const titleEl = document.createElement("div");
  titleEl.className = "ytd-cf-title";
  const chanEl = document.createElement("div");
  chanEl.className = "ytd-cf-channel";
  const countEl = document.createElement("div");
  countEl.className = "ytd-cf-count";
  info.append(titleEl, chanEl, countEl);

  const toggle = document.createElement("button");
  toggle.className = "ytd-cf-toggle";
  toggle.textContent = "Show grid";
  toggle.addEventListener("click", () => {
    const on = document.documentElement.classList.toggle("ytd-cf-grid");
    toggle.textContent = on ? "Cover Flow" : "Show grid";
  });

  root.append(stage, info, toggle);
  root.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const now = Date.now();
      if (now - cf.lastStep < 140) return;
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      cf.acc += dx;
      if (Math.abs(cf.acc) >= 50) {
        cfGo(cf.index + Math.sign(cf.acc));
        cf.acc = 0;
        cf.lastStep = now;
      }
    },
    { passive: false }
  );
  document.body.append(root);

  cf = {
    root, stage, titleEl, chanEl, countEl, toggle,
    cards: [], byId: new Map(), els: [],
    index: 0, done: false, stall: 0,
    lastLoad: 0, lastStep: 0, acc: 0, scrolled: false,
    timer: setInterval(cfTick, CF_TICK_MS),
  };
  cfTick();
}

function cfUnmount() {
  clearInterval(cf.timer);
  cf.root.remove();
  if (cf.scrolled) window.scrollTo(0, 0);
  document.documentElement.classList.remove("ytd-cf-grid");
  cf = null;
}

// Called by content.js on load, on page change, and when a switch changes.
// eslint-disable-next-line no-unused-vars
function syncCoverFlow() {
  if (!document.body) return;
  const run = cfShouldRun();
  if (run && !cf) cfMount();
  else if (!run && cf) cfUnmount();
}
