// Cover Flow Home feed: one video at a time, old iTunes style.
// Reads tiles from YouTube's hidden Home grid and shows them in its own layer.
// Uses `settings` from content.js. content.js calls syncCoverFlow().

const CF_MAX = 30; // videos shown before the "end of feed" card
const CF_TICK_MS = 700; // how often to look for new tiles
const CF_LOAD_MS = 900; // minimum gap between "load more" scrolls
const CF_STALL_TICKS = 10; // ticks with no new tiles before we call it the end
const CF_VISIBLE = 6; // cards drawn each side of the center
const CF_DWELL_MS = 350; // wait this long on a video before fetching its likes
const CF_HOVER_MS = 600; // hover this long on the center video to start the preview
const CF_OPEN_MS = 480; // length of the "zoom into the video" animation
const CF_PREVIEW_WAIT_MS = 6000; // give up on a preview that never starts playing

// 3D layout, in card widths (w). Side cards turn to face the center: the edge
// near the center goes back, the outer edge comes forward. All side cards on
// one side are parallel, so each card further out sits behind the one before
// it in real depth. The browser sorts by that depth (preserve-3d), so the
// overlap on screen matches the overlap in space.
const CF_ANGLE = 65; // degrees the side cards turn
const CF_DEPTH = 0.6; // how far back the side cards sit
const CF_FIRST_GAP = 0.86; // center of the first side card, from the middle
const CF_STEP = 0.12; // gap between side cards
const CF_PERSPECTIVE = 2.2; // camera distance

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
const CF_RE_AGE = /\bago$|^streamed|^premiered/i;
const CF_RE_WATCHING = /\bwatching$/i;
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
  const rest = leaves.filter(
    (t) => !CF_RE_DUR.test(t) && !CF_RE_AGE.test(t) && !CF_RE_BADGE.test(t) && !CF_RE_WATCHING.test(t)
  );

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
  // Length and upload age, in YouTube's own words ("12:34", "1 week ago").
  const duration = leaves.find((t) => CF_RE_DUR.test(t)) || (leaves.some((t) => /^live$/i.test(t)) ? "LIVE" : "");
  const age = leaves.find((t) => CF_RE_AGE.test(t)) || "";
  return { title, channel, views, duration, age };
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
      if (!known.title || !known.channel || !known.views || !known.duration || !known.age) {
        const t = cfReadTile(tile, a);
        known.title = known.title || t.title;
        known.channel = known.channel || t.channel;
        known.views = known.views || t.views;
        known.duration = known.duration || t.duration;
        known.age = known.age || t.age;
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

function cfClock(total) {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = String(total % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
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
    const secs = Number(html.match(/"lengthSeconds":"(\d+)"/)?.[1]);
    if (!card.duration && secs) card.duration = cfClock(secs);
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
    const badge = document.createElement("div");
    badge.className = "ytd-cf-badge"; // length and age pill, shown on the center card
    el.append(badge);
  }
  el.addEventListener("click", () => (i === cf.index ? cfOpen() : cfGo(i)));
  cf.track.append(el);
  return el;
}

// Fit the layer to YouTube's middle section, so the left menu stays clear.
function cfLayout() {
  const pm = document.querySelector("ytd-page-manager");
  // The top bar itself, not its container: the container also spans the chips row.
  const bar = document.querySelector("ytd-masthead");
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
    cf.stage.style.perspective = `${Math.round(cw * CF_PERSPECTIVE)}px`;
    cf.sig = ""; // force a redraw
  }
}

function cfSetBadge(el, c) {
  const b = el?.querySelector(".ytd-cf-badge");
  if (!b) return;
  const key = `${c.duration || ""}|${c.age || ""}`;
  if (b.dataset.k === key) return;
  b.dataset.k = key;
  b.textContent = "";
  if (c.duration) {
    const strong = document.createElement("b");
    strong.textContent = c.duration;
    b.append(strong);
  }
  if (c.duration && c.age) b.append(" · ");
  if (c.age) b.append(c.age);
}

function cfRenderInfo() {
  const cur = cfEntries()[cf.index];
  if (cur && !cur.end) cfSetBadge(cf.els[cf.index], cur);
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
  if (cf.opening) return;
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
      const z = d === 0 ? 0 : -w * CF_DEPTH;
      // rotateY(+a) sends a card's right edge back. Right-side cards get -a, so
      // their inner (left) edge goes back and they face the center. Left mirrors.
      const r = d === 0 ? 0 : -s * CF_ANGLE;
      el.style.transform = `translate3d(${x}px, 0, ${z}px) rotateY(${r}deg)`;
      el.classList.toggle("ytd-cf-reflect", abs <= 3);
      el.classList.toggle("ytd-cf-center", d === 0);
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
  if (!cf || cf.opening) return;
  cfStopPreview();
  cf.index = i;
  cfRender();
  cfMaybeLoad();
}

function cfOpen() {
  const cur = cfEntries()[cf.index];
  if (!cur || cur.end || cf.opening) return;
  cf.opening = true;
  cfStopPreview();

  // Zoom the center card to fill the layer while the others fade out.
  const el = cf.els[cf.index];
  el.classList.remove("ytd-cf-reflect");
  const r = el.getBoundingClientRect();
  const rr = cf.root.getBoundingClientRect();
  const scale = Math.min(rr.width / r.width, rr.height / r.height);
  const dx = rr.left + rr.width / 2 - (r.left + r.width / 2);
  const dy = rr.top + rr.height / 2 - (r.top + r.height / 2);
  cf.root.classList.add("ytd-cf-opening");
  el.style.transition = `transform ${CF_OPEN_MS}ms cubic-bezier(0.45, 0, 0.2, 1)`;
  el.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${scale})`;

  // Then click YouTube's own link, so the page changes without a reload.
  setTimeout(() => {
    if (!cf) return;
    if (cur.anchor?.isConnected) cur.anchor.click();
    else location.assign(`/watch?v=${cur.id}`);
  }, CF_OPEN_MS - 60);

  // If the page never changes, put the carousel back.
  setTimeout(() => {
    if (!cf || !cf.opening) return;
    cf.opening = false;
    cf.root.classList.remove("ytd-cf-opening");
    el.style.transition = "";
    cf.sig = "";
    cfRender();
  }, 4000);
}

/* ---------- Hover preview ---------- */

function cfStopPreview() {
  if (!cf) return;
  clearTimeout(cf.hoverTimer);
  clearTimeout(cf.previewTimer);
  cf.hoverTimer = 0;
  cf.previewTimer = 0;
  cf.previewEl?.remove();
  cf.previewEl = null;
}

function cfStartPreview() {
  const cur = cfEntries()[cf.index];
  const el = cf.els[cf.index];
  if (!cur || cur.end || cur.noPreview || !el || cf.opening) return;
  cfStopPreview();

  const f = document.createElement("iframe");
  f.className = "ytd-cf-preview";
  f.allow = "autoplay; encrypted-media";
  f.tabIndex = -1;
  f.src =
    `https://www.youtube.com/embed/${cur.id}?autoplay=1&mute=1&controls=0&modestbranding=1` +
    `&rel=0&playsinline=1&disablekb=1&iv_load_policy=3&fs=0&loop=1&playlist=${cur.id}` +
    `&enablejsapi=1&origin=${encodeURIComponent(location.origin)}`;
  // Ask the player to report its state, so we can tell playing from an error.
  f.addEventListener("load", () =>
    f.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "*")
  );
  cf.previewEl = f;
  cf.previewCard = cur;
  el.append(f);

  // Never started? Drop it and keep the thumbnail.
  cf.previewTimer = setTimeout(() => {
    cur.noPreview = true;
    cfStopPreview();
  }, CF_PREVIEW_WAIT_MS);
}

window.addEventListener("message", (e) => {
  if (!cf || !cf.previewEl || e.source !== cf.previewEl.contentWindow) return;
  let d;
  try {
    d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
  } catch {
    return;
  }
  if (d?.event === "onError") {
    cf.previewCard.noPreview = true; // not embeddable, so do not retry
    cfStopPreview();
  } else if (d?.event === "infoDelivery" && d.info?.playerState === 1) {
    clearTimeout(cf.previewTimer);
    cf.previewEl.classList.add("ytd-cf-live"); // fade the video in over the thumbnail
  }
});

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
  if (!cf || cf.opening) return;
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
  if (!cf || cf.opening) return;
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
  const track = document.createElement("div");
  track.className = "ytd-cf-track"; // holds the cards in one shared 3D space
  stage.append(track);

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

  stage.addEventListener("mousemove", (e) => {
    if (cf.opening) return;
    const card = e.target.closest?.(".ytd-cf-card");
    if (!card || card !== cf.els[cf.index]) return cfStopPreview();
    if (!cf.previewEl && !cf.hoverTimer) {
      cf.hoverTimer = setTimeout(() => {
        cf.hoverTimer = 0;
        cfStartPreview();
      }, CF_HOVER_MS);
    }
  });
  stage.addEventListener("mouseleave", () => cf && cfStopPreview());

  root.append(stage, info);
  root.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      if (cf.opening) return;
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
  document.documentElement.classList.add("ytd-cf-active"); // hides the grid and the glass bar

  cf = {
    root, stage, track, titleEl, chanEl, statsEl, countEl,
    cards: [], byId: new Map(), els: [],
    index: 0, done: false, stall: 0, cw: 0, sig: "",
    detailFor: -1, detailTimer: 0,
    opening: false, hoverTimer: 0, previewTimer: 0, previewEl: null, previewCard: null,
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
  cfStopPreview();
  clearInterval(cf.timer);
  clearTimeout(cf.detailTimer);
  window.removeEventListener("resize", cf.onResize);
  cf.ro?.disconnect();
  const root = cf.root;
  const fade = cf.opening; // we left by opening a video: fade out smoothly
  if (cf.scrolled) window.scrollTo(0, 0);
  cf = null;

  const finish = () => {
    root.remove();
    document.documentElement.classList.remove("ytd-cf-active");
  };
  if (fade) {
    root.style.pointerEvents = "none";
    root.style.transition = "opacity 0.3s";
    root.style.opacity = "0";
    setTimeout(finish, 320);
  } else {
    finish();
  }
}

// Called by content.js on load, on page change, and when a switch changes.
// eslint-disable-next-line no-unused-vars
function syncCoverFlow() {
  if (!document.body) return;
  const run = cfShouldRun();
  if (run && !cf) cfMount();
  else if (!run && cf) cfUnmount();
}
