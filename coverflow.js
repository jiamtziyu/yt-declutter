// Cover Flow Home feed: one video at a time, old iTunes style.
// Reads tiles from YouTube's hidden Home grid and shows them in its own layer.
// Uses `settings` from content.js. content.js calls syncCoverFlow().

const CF_MAX = 30; // videos shown before the "end of feed" card
const CF_TICK_MS = 700; // how often to look for new tiles
const CF_LOAD_MS = 900; // minimum gap between "load more" scrolls
const CF_STALL_TICKS = 10; // ticks with no new tiles before we call it the end
const CF_VISIBLE = 6; // cards drawn each side of the center
const CF_DWELL_MS = 350; // wait this long on a video before fetching its likes

const CF_ANGLE = 64; // degrees the side cards turn
const CF_FIRST_GAP = 0.86; // first side card, in card widths from center
const CF_STEP = 0.15; // each further card, in card widths

let cf = null; // state while mounted, otherwise null

const cfCompact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

function cfShouldRun() {
  // "Hide Home feed" blocks the grid from loading, so it wins.
  return !!settings.coverflow && !settings.home && location.pathname === "/";
}

function cfEntries() {
  return cf.done ? cf.cards.concat([{ end: true }]) : cf.cards;
}

/* ---------- Reading YouTube's tiles ---------- */

const CF_RE_VIEWS = /^(no|[\d.,]+\s*[KMB]?)\s+views?$/i;
const CF_RE_AGE = /\bago$|^streamed|^premiered|\bwatching$/i;
const CF_RE_DUR = /^\d{1,2}:\d{2}(:\d{2})?$/;
const CF_RE_BADGE = /^(•|new|live|mix|sponsored|ad|verified|shorts?|\d+\s*(of|\/)\s*\d+)$/i;

function cfLeafTexts(tile) {
  const out = [];
  const w = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const t = w.currentNode.nodeValue.replace(/\s+/g, " ").trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

// Class names change often, so read the tile by what the text looks like.
function cfReadTile(tile, a) {
  const leaves = cfLeafTexts(tile);
  const rest = leaves.filter((t) => !CF_RE_DUR.test(t) && !CF_RE_AGE.test(t) && !CF_RE_BADGE.test(t));

  const titleEl = tile.querySelector(
    "h3[title], #video-title, a.yt-lockup-metadata-view-model__title, h3 a, h3"
  );
  let title = (titleEl?.getAttribute("title") || titleEl?.textContent || "").replace(/\s+/g, " ").trim();
  if (!title) title = [...rest].filter((t) => !CF_RE_VIEWS.test(t)).sort((x, y) => y.length - x.length)[0] || "";

  const views = leaves.find((t) => CF_RE_VIEWS.test(t)) || "";
  // The channel name sits just after the title in reading order.
  const after = rest.slice(rest.findIndex((t) => title.startsWith(t) || t === title) + 1);
  const pickChannel = (list) => list.find((t) => t !== title && !CF_RE_VIEWS.test(t) && t.length < 60);
  const channel =
    (tile.querySelector("ytd-channel-name a, #channel-name a")?.textContent || "").trim() ||
    pickChannel(after) ||
    pickChannel(rest) ||
    "";
  return { title, channel, views };
}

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

    const known = cf.byId.get(id);
    if (known) {
      // Tiles fill in late. Keep the best text we have seen.
      known.anchor = a;
      if (!known.title || !known.channel || !known.views) {
        const t = cfReadTile(tile, a);
        known.title = known.title || t.title;
        known.channel = known.channel || t.channel;
        known.views = known.views || t.views;
      }
      continue;
    }
    if (cf.cards.length >= CF_MAX) break;
    const card = { id, anchor: a, ...cfReadTile(tile, a), likes: "" };
    cf.byId.set(id, card);
    cf.cards.push(card);
  }
}

/* ---------- Likes and exact views, from the watch page ---------- */

function cfUnescape(s) {
  try {
    return JSON.parse(`"${s}"`);
  } catch {
    return s;
  }
}

async function cfFetchDetails(card) {
  if (!card || card.end || card.fetched) return;
  card.fetched = true;
  try {
    const html = await fetch(`/watch?v=${card.id}`, { credentials: "same-origin" }).then((r) => r.text());
    const like =
      html.match(/like this video along with ([\d,]+) other people/i)?.[1]?.replace(/,/g, "") ||
      html.match(/"likeCount":"?(\d+)"?/)?.[1];
    const views = html.match(/"viewCount":"(\d+)"/)?.[1];
    const author = html.match(/"author":"((?:[^"\\]|\\.)*)"/)?.[1];
    const title = html.match(/"videoDetails":\{[^}]*?"title":"((?:[^"\\]|\\.)*)"/)?.[1];
    if (like) card.likes = cfCompact.format(Number(like));
    if (views) card.views = `${cfCompact.format(Number(views))} views`;
    if (!card.channel && author) card.channel = cfUnescape(author);
    if (!card.title && title) card.title = cfUnescape(title);
  } catch {
    card.fetched = false; // try again next time we land here
  }
  if (cf) cfRenderInfo();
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
    img.decoding = "async";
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

// Fit the layer to YouTube's middle section, so the left menu stays clear.
function cfLayout() {
  const pm = document.querySelector("ytd-page-manager");
  const bar = document.querySelector("#masthead-container, ytd-masthead");
  const left = pm ? Math.max(0, Math.round(pm.getBoundingClientRect().left)) : 0;
  const top = bar ? Math.round(bar.getBoundingClientRect().bottom) : 56;
  cf.root.style.left = `${left}px`;
  cf.root.style.top = `${top}px`;

  const sw = cf.stage.clientWidth;
  const sh = cf.stage.clientHeight;
  const cw = Math.round(Math.max(220, Math.min(sw * 0.40, ((sh * 0.74) * 16) / 9, 640)));
  if (cw !== cf.cw) {
    cf.cw = cw;
    cf.stage.style.setProperty("--cw", `${cw}px`);
    cf.sig = ""; // force a redraw
  }
}

function cfRenderInfo() {
  const cur = cfEntries()[cf.index];
  cf.titleEl.textContent = !cur ? "Loading…" : cur.end ? "Come back tomorrow." : cur.title || "";
  cf.chanEl.textContent = cur && !cur.end ? cur.channel || "" : "";
  const bits = [];
  if (cur && !cur.end) {
    if (cur.views) bits.push(cur.views);
    if (cur.likes) bits.push(`👍 ${cur.likes}`);
  }
  cf.statsEl.textContent = bits.join("  ·  ");
  const n = cfEntries().length;
  cf.countEl.textContent = n ? `${cf.index + 1} / ${n}` : "";
}

function cfRender() {
  const entries = cfEntries();
  cf.index = Math.max(0, Math.min(cf.index, entries.length - 1));

  // Skip the redraw when nothing changed.
  const sig = `${entries.length}|${cf.index}|${cf.cw}`;
  const changed = sig !== cf.sig;
  cf.sig = sig;

  if (changed) {
    while (cf.els.length < entries.length) {
      cf.els.push(cfMakeEl(entries[cf.els.length], cf.els.length));
    }
    const w = cf.cw; // known width, so no layout reads inside the loop
    cf.els.forEach((el, i) => {
      const d = i - cf.index;
      const abs = Math.abs(d);
      const far = abs > CF_VISIBLE;
      el.style.display = far ? "none" : "";
      if (far) return;
      const s = Math.sign(d);
      const x = d === 0 ? 0 : s * w * (CF_FIRST_GAP + (abs - 1) * CF_STEP);
      const z = d === 0 ? 0 : -150;
      const r = d === 0 ? 0 : s * CF_ANGLE; // outer edge turns away, like Cover Flow
      el.style.transform = `translate3d(${x}px, 0, ${z}px) rotateY(${r}deg)`;
      el.style.zIndex = String(100 - abs);
      el.classList.toggle("ytd-cf-reflect", abs <= 2);
    });
  }
  cfRenderInfo();

  // Fetch likes once we rest on a video for a moment.
  if (cf.detailFor !== cf.index) {
    cf.detailFor = cf.index;
    clearTimeout(cf.detailTimer);
    const cur = entries[cf.index];
    cf.detailTimer = setTimeout(() => cfFetchDetails(cur), CF_DWELL_MS);
  }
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
  cfLayout();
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
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    const now = Date.now();
    if (now - cf.lastStep < 110) return; // hold the key without flooding the animation
    cf.lastStep = now;
    cfGo(cf.index + (e.key === "ArrowRight" ? 1 : -1));
  } else if (e.key === "Enter") {
    e.preventDefault();
    cfOpen();
  }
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
  const mk = (cls) => {
    const el = document.createElement("div");
    el.className = cls;
    return el;
  };
  const titleEl = mk("ytd-cf-title");
  const chanEl = mk("ytd-cf-channel");
  const statsEl = mk("ytd-cf-stats");
  const countEl = mk("ytd-cf-count");
  info.append(titleEl, chanEl, statsEl, countEl);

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
    root, stage, titleEl, chanEl, statsEl, countEl, toggle,
    cards: [], byId: new Map(), els: [],
    index: 0, done: false, stall: 0, cw: 0, sig: "",
    detailFor: -1, detailTimer: 0,
    lastLoad: 0, lastStep: 0, acc: 0, scrolled: false,
    timer: setInterval(cfTick, CF_TICK_MS),
    onResize: () => cf && cfLayout(),
  };
  window.addEventListener("resize", cf.onResize);
  const pm = document.querySelector("ytd-page-manager");
  if (pm && window.ResizeObserver) {
    cf.ro = new ResizeObserver(cf.onResize); // fires when the left menu opens or closes
    cf.ro.observe(pm);
  }
  cfTick();
}

function cfUnmount() {
  clearInterval(cf.timer);
  clearTimeout(cf.detailTimer);
  window.removeEventListener("resize", cf.onResize);
  cf.ro?.disconnect();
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
