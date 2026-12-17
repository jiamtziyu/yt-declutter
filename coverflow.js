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
const CF_PREVIEW_CHECK_MS = 2500; // YouTube's preview must be playing by then, or we use the storyboard
const CF_SB_FRAMES = 24; // storyboard frames shown in the fallback slideshow
const CF_SB_STEP_MS = 320; // time on each storyboard frame
const CF_PLAYER_KEY = "ytdCfPlayer"; // where the last watch-page player position is kept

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

// Motion. The carousel position is a number that glides to the target with a
// spring, and every card is drawn from that number each frame. Cards turn and
// slide continuously as they pass the middle, instead of jumping per step.
const CF_SPRING = 170; // pull toward the target (higher = faster)
const CF_DAMPING = 2 * Math.sqrt(CF_SPRING); // no bounce, no overshoot
const CF_LEAD_S = 0.07; // the spring chases a point that itself eases to the target, so moves start from rest
const CF_WHEEL_PX = 90; // trackpad or wheel distance for one video
const CF_SNAP_MS = 140; // after the wheel stops, settle on the nearest video

let cf = null; // state while mounted, otherwise null

const cfCompact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });

// Turn on "Home: Cover Flow debug log" to see each preview step in the console.
function cfLog(...args) {
  if (settings.cfDebug) console.log("[Cover Flow]", ...args);
}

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

// Storyboard: the preview stills YouTube shows when you drag the progress bar.
// The spec lists sizes; the last one is the sharpest. Each sheet is a grid of frames.
function cfParseStoryboard(spec) {
  const parts = spec.split("|");
  const base = parts.shift();
  const levels = parts
    .map((p, L) => {
      const [w, h, count, cols, rows, , name, sigh] = p.split("#");
      return { L, w: +w, h: +h, count: +count, cols: +cols, rows: +rows, name, sigh };
    })
    .filter((l) => l.count > 0 && l.cols > 0 && l.rows > 0 && l.name);
  const lv = levels[levels.length - 1];
  if (!base || !lv) return null;
  const sheet = (n) =>
    base.replace("$L", lv.L).replace("$N", lv.name.replace("$M", n)) +
    (lv.sigh ? `${base.includes("?") ? "&" : "?"}sigh=${encodeURIComponent(lv.sigh)}` : "");
  return { ...lv, sheet };
}

function cfFetchDetails(card) {
  if (!card || card.end) return Promise.resolve();
  if (!card.detailP) card.detailP = cfLoadDetails(card);
  return card.detailP;
}

async function cfLoadDetails(card) {
  try {
    const html = await fetch(`/watch?v=${card.id}`, { credentials: "same-origin" }).then((r) => r.text());
    const like =
      html.match(/like this video along with ([\d,]+) other people/i)?.[1]?.replace(/,/g, "") ||
      html.match(/"likeCount":"?(\d+)"?/)?.[1];
    const views = html.match(/"viewCount":"(\d+)"/)?.[1];
    const author = html.match(/"author":"((?:[^"\\]|\\.)*)"/)?.[1];
    const title = html.match(/"videoDetails":\{[^}]*?"title":"((?:[^"\\]|\\.)*)"/)?.[1];
    const secs = Number(html.match(/"lengthSeconds":"(\d+)"/)?.[1]);
    const sb = html.match(/"playerStoryboardSpecRenderer":\{"spec":"((?:[^"\\]|\\.)*)"/)?.[1];
    if (sb) card.storyboard = cfParseStoryboard(cfUnescape(sb));
    if (!card.duration && secs) card.duration = cfClock(secs);
    if (like) card.likes = cfCompact.format(Number(like));
    if (views) card.views = `${cfCompact.format(Number(views))} views`;
    if (!card.channel && author) card.channel = cfUnescape(author);
    if (!card.title && title) card.title = cfUnescape(title);
  } catch {
    card.detailP = null; // try again next time we land here
  }
  if (cf) cfRenderInfo();
}

/* ---------- Drawing ---------- */

function cfMakeEl(entry, i) {
  const el = document.createElement("div");
  el.className = "ytd-cf-card";
  const face = document.createElement("div");
  face.className = "ytd-cf-face";
  el.append(face);
  if (entry.end) {
    face.classList.add("ytd-cf-end");
    face.textContent = "That's today's feed.";
  } else {
    const thumb = () => {
      const img = new Image();
      img.alt = "";
      img.draggable = false;
      img.decoding = "async";
      img.src = `https://i.ytimg.com/vi/${entry.id}/hq720.jpg`;
      img.onerror = () => {
        img.onerror = null;
        img.src = `https://i.ytimg.com/vi/${entry.id}/mqdefault.jpg`;
      };
      return img;
    };
    face.append(thumb());
    const badge = document.createElement("div");
    badge.className = "ytd-cf-badge"; // length and age pill, shown on the center card
    face.append(badge);
    // A flipped copy under the card. It is part of the card's own layer, so it
    // costs nothing while the card moves (box-reflect was redrawn every frame).
    const mirror = document.createElement("div");
    mirror.className = "ytd-cf-mirror";
    mirror.append(thumb());
    el.append(mirror);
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
    cfDraw();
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

// Place every card from the current (fractional) position. Only transforms
// change here, so the browser can animate on the GPU without new layout.
function cfDraw() {
  if (!cf || cf.opening || !cf.cw) return;
  const w = cf.cw;
  const pos = cf.pos;
  for (let i = 0; i < cf.els.length; i++) {
    const el = cf.els[i];
    const d = i - pos;
    const abs = Math.abs(d);
    const far = abs > CF_VISIBLE + 0.5;
    if (el._far !== far) {
      el._far = far;
      el.style.display = far ? "none" : "";
    }
    if (far) continue;
    const s = Math.sign(d);
    const t = Math.min(abs, 1); // 0 at the middle, 1 once fully on the side
    // Squircle-style path: no sharp corners. Each value eases in and out, so a
    // card's speed never jumps, at the middle or where it joins the side stack.
    const ease = t * t * (3 - 2 * t); // 0 to 1, flat at both ends
    const x = s * w * (abs <= 1 ? cfSlide(t) : CF_FIRST_GAP + (abs - 1) * CF_STEP);
    const z = -w * CF_DEPTH * ease;
    // rotateY(+a) sends a card's right edge back. Right-side cards get -a, so
    // their inner (left) edge goes back and they face the center. Left mirrors.
    const r = -s * CF_ANGLE * ease;
    el.style.transform = `translate3d(${x.toFixed(2)}px, 0, ${z.toFixed(2)}px) rotateY(${r.toFixed(2)}deg)`;
  }
}

// Sideways travel from the middle (t=0) to the first side slot (t=1).
// A Hermite curve: it leaves the middle at CF_SLIDE_START speed and arrives at
// exactly the speed of the side stack (CF_STEP), so there is no kink at t=1.
const CF_SLIDE_START = 1.2;
function cfSlide(t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return (t3 - 2 * t2 + t) * CF_SLIDE_START + (-2 * t3 + 3 * t2) * CF_FIRST_GAP + (t3 - t2) * CF_STEP;
}

// Make sure every entry has a card, then refresh the text.
function cfRender() {
  if (cf.opening) return;
  const entries = cfEntries();
  let added = false;
  while (cf.els.length < entries.length) {
    cf.els.push(cfMakeEl(entries[cf.els.length], cf.els.length));
    added = true;
  }
  if (added) cfDraw();
  cfRenderInfo();
}

/* ---------- Moving ---------- */

function cfFrame(now) {
  if (!cf) return;
  const dt = Math.min(0.033, (now - (cf.lastFrame || now)) / 1000) || 0.016;
  cf.lastFrame = now;
  // Two stages: aim eases toward the target, the spring follows aim. The speed
  // then rises gently from zero instead of jumping on the first frame.
  cf.aim += (cf.target - cf.aim) * (1 - Math.exp(-dt / CF_LEAD_S));
  const pull = CF_SPRING * (cf.aim - cf.pos) - CF_DAMPING * cf.vel;
  cf.vel += pull * dt;
  cf.pos += cf.vel * dt;
  if (Math.abs(cf.target - cf.pos) < 0.0005 && Math.abs(cf.target - cf.aim) < 0.0005 && Math.abs(cf.vel) < 0.002) {
    cf.pos = cf.aim = cf.target;
    cf.vel = 0;
    cf.raf = 0;
    cf.lastFrame = 0;
    cfDraw();
    cfArmPreview(); // the mouse may be resting on the new center video
    return;
  }
  cfDraw();
  cf.raf = requestAnimationFrame(cfFrame);
}

function cfAnimate() {
  if (!cf.raf) cf.raf = requestAnimationFrame(cfFrame);
}

// The video in the middle changed: update text, likes, preview and loading.
function cfSetIndex(i) {
  if (i === cf.index) return;
  cfStopPreview();
  cf.els[cf.index]?.classList.remove("ytd-cf-center");
  cf.index = i;
  cf.els[i]?.classList.add("ytd-cf-center");
  cfRenderInfo();
  clearTimeout(cf.detailTimer);
  const cur = cfEntries()[i];
  cf.detailTimer = setTimeout(() => cfFetchDetails(cur), CF_DWELL_MS);
  cfMaybeLoad();
}

function cfSetTarget(t) {
  const last = cfEntries().length - 1;
  cf.target = Math.max(0, Math.min(t, last));
  cfSetIndex(Math.round(cf.target));
  cfAnimate();
}

function cfGo(i) {
  if (!cf || cf.opening) return;
  clearTimeout(cf.snapTimer);
  cfSetTarget(i);
}

function cfOpen() {
  const cur = cfEntries()[cf.index];
  if (!cur || cur.end || cf.opening) return;
  cfStopPreview();
  // Settle on the video first, so we zoom from a still card.
  cancelAnimationFrame(cf.raf);
  cf.raf = 0;
  cf.pos = cf.aim = cf.target = cf.index;
  cf.vel = 0;
  cfDraw();
  cf.opening = true;

  // Zoom the center card onto where the video will play, while the others fade.
  const el = cf.els[cf.index];
  const r = el.getBoundingClientRect();
  const to = cfPlayerRect();
  const sx = to.w / r.width;
  const sy = to.h / r.height;
  const dx = to.x + to.w / 2 - (r.left + r.width / 2);
  const dy = to.y + to.h / 2 - (r.top + r.height / 2);
  cfLog("zoom to", to.source, Math.round(to.x), Math.round(to.y), Math.round(to.w), Math.round(to.h));
  cf.root.classList.add("ytd-cf-opening");
  el.style.transition = `transform ${CF_OPEN_MS}ms cubic-bezier(0.45, 0, 0.2, 1)`;
  el.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`;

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
    cfDraw();
  }, 4000);
}

/* ---------- Where the video will play ---------- */
// On each watch page we note where the player sits. The zoom aims there.
// Before the first video, or after a window resize, we estimate it instead.

function cfRememberPlayer() {
  if (location.pathname !== "/watch" || window.scrollY > 0 || document.fullscreenElement) return;
  const p = document.querySelector("ytd-watch-flexy #movie_player");
  const r = p?.getBoundingClientRect();
  if (!r || r.width < 200) return;
  try {
    localStorage.setItem(
      CF_PLAYER_KEY,
      JSON.stringify({ x: r.left, y: r.top, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight })
    );
  } catch {}
}

function cfPlayerRect() {
  let box = null;
  let source = "estimate";
  try {
    const saved = JSON.parse(localStorage.getItem(CF_PLAYER_KEY) || "null");
    if (saved && Math.abs(saved.vw - innerWidth) <= 40 && Math.abs(saved.vh - innerHeight) <= 40) {
      box = saved;
      source = "last video";
    }
  } catch {}
  if (!box) {
    // Watch page without the sidebar: player under the top bar, 24 px margins.
    const top = 56 + 24;
    const w = Math.min(innerWidth - 48, ((innerHeight - top - 140) * 16) / 9);
    box = { x: (innerWidth - w) / 2, y: top, w, h: (w * 9) / 16 };
  }
  // The picture is 16:9, centred in the player box.
  const w = Math.min(box.w, (box.h * 16) / 9);
  const h = (w * 9) / 16;
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h, source };
}

/* ---------- Hover preview ---------- */
// First choice: YouTube's own muted preview. We hover the hidden tile for the
// center video by script, then move YouTube's preview box onto our card with
// CSS (see .ytd-cf-previewing in declutter.css). If it is not playing within
// CF_PREVIEW_CHECK_MS, we show the video's storyboard as a slideshow instead.

const CF_ENTER = ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"];
const CF_LEAVE = ["pointerout", "pointerleave", "mouseout", "mouseleave"];

function cfFire(el, types) {
  const r = el.getBoundingClientRect();
  const opts = { bubbles: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  for (const t of types) el.dispatchEvent(new (t.startsWith("pointer") ? PointerEvent : MouseEvent)(t, opts));
}

function cfThumbFor(card) {
  const tile = card?.anchor?.closest("ytd-rich-item-renderer");
  return tile?.querySelector("ytd-thumbnail, yt-thumbnail-view-model, a[href^='/watch']") || null;
}

function cfStopPreview() {
  if (!cf) return;
  clearTimeout(cf.hoverTimer);
  cf.hoverTimer = 0;
  clearInterval(cf.checkTimer);
  clearInterval(cf.sbTimer);
  cf.previewing = null;
  if (cf.previewThumb) {
    cfFire(cf.previewThumb, CF_LEAVE);
    cf.previewThumb = null;
  }
  document.documentElement.classList.remove("ytd-cf-previewing");
  cf.track.querySelectorAll(".ytd-cf-sb").forEach((n) => n.remove());
}

// Start the hover timer if the mouse rests on a still center card.
function cfArmPreview() {
  if (!cf || !cf.hovering || cf.opening || cf.raf || cf.previewing || cf.hoverTimer) return;
  cf.hoverTimer = setTimeout(() => {
    cf.hoverTimer = 0;
    cfStartPreview();
  }, CF_HOVER_MS);
}

function cfStartPreview() {
  const cur = cfEntries()[cf.index];
  const el = cf.els[cf.index];
  if (!cur || cur.end || !el || cf.opening) return;
  if (cf.raf) return cfLog("preview waits: cards still moving"); // cfFrame re-arms on settle
  const under = document.elementFromPoint(cf.mouseX, cf.mouseY)?.closest?.(".ytd-cf-card");
  if (under !== el) return cfLog("preview skipped: mouse is not on the center card");
  cfStopPreview();
  cf.previewing = cur.id;

  const thumb = cf.noNative ? null : cfThumbFor(cur);
  if (!thumb) {
    cfLog(cf.noNative ? "YouTube preview failed before; using storyboard" : "no YouTube tile found; using storyboard");
    cfStartStoryboard(cur, el);
    return;
  }

  const r = el.querySelector(".ytd-cf-face").getBoundingClientRect();
  const root = document.documentElement;
  root.style.setProperty("--cf-pv-x", `${r.left}px`);
  root.style.setProperty("--cf-pv-y", `${r.top}px`);
  root.style.setProperty("--cf-pv-w", `${r.width}px`);
  root.style.setProperty("--cf-pv-h", `${r.height}px`);
  root.classList.add("ytd-cf-previewing");
  cf.previewThumb = thumb;
  cfFire(thumb, CF_ENTER);
  cfLog("hover sent to YouTube tile", thumb.tagName.toLowerCase());

  const t0 = Date.now();
  cf.checkTimer = setInterval(() => {
    if (!cf || cf.previewing !== cur.id) return;
    const pv = document.querySelector("ytd-video-preview");
    const v = pv?.querySelector("video");
    const pr = pv?.getBoundingClientRect();
    const playing = v && !v.paused && v.currentTime > 0 && pr && pr.width > 50;
    if (playing) {
      clearInterval(cf.checkTimer);
      cfLog("YouTube preview playing");
      return;
    }
    if (Date.now() - t0 < CF_PREVIEW_CHECK_MS) return;
    clearInterval(cf.checkTimer);
    cfLog("YouTube preview did not play", {
      previewBox: !!pv, video: !!v, paused: v?.paused, time: v?.currentTime, width: pr?.width,
    });
    cf.noNative = true; // skip straight to the storyboard from now on
    cfFire(thumb, CF_LEAVE);
    cf.previewThumb = null;
    root.classList.remove("ytd-cf-previewing");
    cfStartStoryboard(cur, el);
  }, 200);
}

async function cfStartStoryboard(cur, el) {
  await cfFetchDetails(cur);
  if (!cf || cf.previewing !== cur.id) return;
  const sb = cur.storyboard;
  if (!sb) return cfLog("no storyboard for this video");
  const face = el.querySelector(".ytd-cf-face");
  const per = sb.cols * sb.rows;
  const frames = Array.from({ length: Math.min(CF_SB_FRAMES, sb.count) }, (_, i) =>
    Math.floor(((i + 0.5) * sb.count) / Math.min(CF_SB_FRAMES, sb.count))
  );
  // Preload the sheets so frames do not flash.
  const sheets = [...new Set(frames.map((f) => Math.floor(f / per)))];
  await Promise.all(
    sheets.map(
      (n) =>
        new Promise((res) => {
          const img = new Image();
          img.onload = img.onerror = res;
          img.src = sb.sheet(n);
        })
    )
  );
  if (!cf || cf.previewing !== cur.id) return;

  const box = document.createElement("div");
  box.className = "ytd-cf-sb";
  const cell = document.createElement("div");
  cell.style.width = `${sb.w}px`;
  cell.style.height = `${sb.h}px`;
  // Fill the card and crop the overflow, like object-fit: cover.
  const fw = face.clientWidth;
  const fh = face.clientHeight;
  const sc = Math.max(fw / sb.w, fh / sb.h);
  cell.style.transform = `translate(${(fw - sb.w * sc) / 2}px, ${(fh - sb.h * sc) / 2}px) scale(${sc})`;
  box.append(cell);
  face.append(box);
  cfLog("storyboard playing", frames.length, "frames");

  let k = 0;
  const show = () => {
    const f = frames[k++ % frames.length];
    const n = Math.floor(f / per);
    const c = f % per;
    cell.style.backgroundImage = `url("${sb.sheet(n)}")`;
    cell.style.backgroundPosition = `${-(c % sb.cols) * sb.w}px ${-Math.floor(c / sb.cols) * sb.h}px`;
  };
  show();
  cf.sbTimer = setInterval(show, CF_SB_STEP_MS);
}

/* ---------- Loading and input ---------- */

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
  if (cf.detailFor !== cf.index) {
    // First load: fetch likes for the opening video too.
    cf.detailFor = cf.index;
    const cur = cfEntries()[cf.index];
    if (cur) cf.detailTimer = setTimeout(() => cfFetchDetails(cur), CF_DWELL_MS);
  }
  cfMaybeLoad();
}

function cfKey(e) {
  if (!cf || cf.opening) return;
  const t = e.target;
  if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
  if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
    e.preventDefault();
    cfGo(Math.round(cf.target) + (e.key === "ArrowRight" ? 1 : -1));
  } else if (e.key === "Enter") {
    e.preventDefault();
    cfOpen();
  }
}
document.addEventListener("keydown", cfKey);

function cfWheel(e) {
  e.preventDefault();
  if (!cf || cf.opening) return;
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  const px = e.deltaMode === 1 ? delta * 40 : delta; // line-based wheels report lines
  // Follow the trackpad continuously, then settle on the nearest video.
  cfSetTarget(cf.target + px / CF_WHEEL_PX);
  clearTimeout(cf.snapTimer);
  cf.snapTimer = setTimeout(() => cf && cfSetTarget(Math.round(cf.target)), CF_SNAP_MS);
}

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
    if (!cf || cf.opening) return;
    cf.mouseX = e.clientX;
    cf.mouseY = e.clientY;
    const card = e.target.closest?.(".ytd-cf-card");
    cf.hovering = !!card && card === cf.els[cf.index];
    if (!cf.hovering) return cfStopPreview();
    cfArmPreview();
  });
  stage.addEventListener("mouseleave", () => {
    if (!cf) return;
    cf.hovering = false;
    cfStopPreview();
  });

  root.append(stage, info);
  root.addEventListener("wheel", cfWheel, { passive: false });
  document.body.append(root);
  document.documentElement.classList.add("ytd-cf-active"); // hides the grid and the glass bar

  cf = {
    root, stage, track, titleEl, chanEl, statsEl, countEl,
    cards: [], byId: new Map(), els: [],
    index: 0, pos: 0, aim: 0, target: 0, vel: 0, raf: 0, lastFrame: 0, snapTimer: 0,
    done: false, stall: 0, cw: 0,
    detailFor: -1, detailTimer: 0,
    opening: false, hoverTimer: 0, previewThumb: null, previewing: null,
    hovering: false, mouseX: 0, mouseY: 0, checkTimer: 0, sbTimer: 0, noNative: false,
    lastLoad: 0, scrolled: false,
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
  cf.els[0]?.classList.add("ytd-cf-center");
}

function cfUnmount() {
  cfStopPreview();
  clearInterval(cf.timer);
  clearTimeout(cf.detailTimer);
  clearTimeout(cf.snapTimer);
  cancelAnimationFrame(cf.raf);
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
  if (location.pathname === "/watch") {
    // The player settles after the page change; note it twice to be safe.
    setTimeout(cfRememberPlayer, 1500);
    setTimeout(cfRememberPlayer, 4000);
  }
  const run = cfShouldRun();
  if (run && !cf) cfMount();
  else if (!run && cf) cfUnmount();
}
