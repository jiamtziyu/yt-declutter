// Ambient glow behind the video, like bias lighting.
// Reads 14 colors along the top and bottom and 16 along each vertical edge,
// then colors the sides of a blurred panel behind the player (see declutter.css).
// Colors drift to their new value with a 0.3-second smoothing time, so scene cuts change
// the light gently.
// Off in full screen. Uses `settings` from content.js; content.js calls syncAmbient().

const AMB_SAMPLE_MS = 100; // how often to read the edge colors
const AMB_RETRY_MS = 5000; // retry transient sampling failures without spinning
const AMB_FADE_S = 0.3; // time for the light to follow a color change
const AMB_HORIZONTAL_SAMPLES = 14; // top and bottom
const AMB_VERTICAL_SAMPLES = 16; // left and right
const AMB_EDGE_FRACTION = 0.02; // sample only the outermost 2% of each dimension
const AMB_SIDES = ["top", "bottom", "left", "right"];

const amb = { el: null, host: null, raf: 0, lastSample: 0, lastFrame: 0, lastBounds: 0, observer: null, resizeObserver: null, lastVideo: null, lastTime: null, ctx: null, target: null, shown: null, retryAt: 0, retryTimer: 0 };

function ambHost() {
  if (location.pathname.startsWith("/shorts/")) return typeof sfActivePlayer === "function" ? sfActivePlayer() : null;
  return document.querySelector("ytd-watch-flexy #movie_player");
}

function ambRemove() {
  cancelAnimationFrame(amb.raf);
  amb.raf = 0;
  amb.observer?.disconnect();
  amb.resizeObserver?.disconnect();
  amb.observer = amb.resizeObserver = null;
  for (const type of AMB_WAKE_EVENTS) document.removeEventListener(type, ambOnEvent, true);
  window.removeEventListener("resize", ambOnScroll);
  window.removeEventListener("scroll", ambOnScroll);
  amb.el?.remove();
  clearTimeout(amb.retryTimer);
  amb.retryTimer = 0;
  amb.retryAt = 0;
  amb.el = amb.host = null;
  document.documentElement.classList.remove("ytd-ambient-ready");
  amb.target = amb.shown = null;
  amb.lastVideo = null;
  amb.lastTime = null;
  amb.lastSample = 0;
  amb.lastFrame = 0;
}

function ambResetSampler() {
  clearTimeout(amb.retryTimer);
  amb.retryTimer = 0;
  amb.retryAt = 0;
  const canvas = document.createElement("canvas");
  canvas.width = AMB_HORIZONTAL_SAMPLES;
  canvas.height = AMB_VERTICAL_SAMPLES;
  amb.ctx = canvas.getContext("2d", { willReadFrequently: true });
}

function ambClearColors() {
  amb.target = amb.shown = null;
  amb.lastTime = null;
  for (const side of AMB_SIDES) amb.el.style.removeProperty(`--amb-${side}`);
  document.documentElement.classList.remove("ytd-ambient-ready");
  amb.el.classList.remove("ytd-amb-ready");
}

// Downsample each narrow edge strip independently.
function ambSample(v) {
  if (!amb.ctx || !v.videoWidth || !v.videoHeight) return null;
  try {
    const w = v.videoWidth;
    const h = v.videoHeight;
    const edgeW = Math.max(1, Math.floor(w * AMB_EDGE_FRACTION));
    const edgeH = Math.max(1, Math.floor(h * AMB_EDGE_FRACTION));
    const strips = {
      top: [0, 0, w, edgeH, AMB_HORIZONTAL_SAMPLES, 1],
      bottom: [0, h - edgeH, w, edgeH, AMB_HORIZONTAL_SAMPLES, 1],
      left: [0, 0, edgeW, h, 1, AMB_VERTICAL_SAMPLES],
      right: [w - edgeW, 0, edgeW, h, 1, AMB_VERTICAL_SAMPLES],
    };
    const out = {};
    for (const side of AMB_SIDES) {
      const [x, y, width, height, destW, destH] = strips[side];
      amb.ctx.drawImage(v, x, y, width, height, 0, 0, destW, destH);
      const data = amb.ctx.getImageData(0, 0, destW, destH).data;
      out[side] = [];
      for (let k = 0; k < destW * destH; k++) {
        const i = k * 4;
        out[side].push([data[i], data[i + 1], data[i + 2]]);
      }
    }
    return out;
  } catch {
    // A tainted canvas remains tainted, even after the next video loads.
    // Start with a fresh canvas and retry after a short cooldown.
    ambClearColors();
    ambResetSampler();
    amb.retryAt = performance.now() + AMB_RETRY_MS;
    amb.retryTimer = setTimeout(ambWake, AMB_RETRY_MS);
    return null;
  }
}

const AMB_WAKE_EVENTS = ["play", "pause", "playing", "seeking", "seeked", "loadeddata", "loadedmetadata", "emptied", "timeupdate", "fullscreenchange", "visibilitychange"];

function ambSetStyle(name, value) {
  if (amb.el.style.getPropertyValue(name) !== value) amb.el.style.setProperty(name, value);
}

function ambOnScroll() {
  amb.lastBounds = 0;
  ambWake();
}

function ambWake() {
  if (amb.el && !amb.raf) {
    amb.lastFrame = 0;
    amb.raf = requestAnimationFrame(ambFrame);
  }
}

function ambOnEvent(event) {
  if (!amb.el) return;
  if (event.type === "fullscreenchange" || event.type === "visibilitychange" ||
      event.target === amb.lastVideo || event.target?.closest?.("ytd-watch-flexy #movie_player, ytd-reel-video-renderer[data-ytd-short-active] video")) {
    if (["loadeddata", "loadedmetadata", "emptied"].includes(event.type)) {
      ambClearColors();
      ambResetSampler();
      amb.lastSample = 0;
    }
    if (["loadeddata", "loadedmetadata", "emptied", "seeked"].includes(event.type)) { amb.lastTime = null; amb.lastBounds = 0; }
    ambWake();
  }
}

// The actual picture can be narrower or shorter than the player. For
// object-fit: contain, account for the remaining space inside the video box.
function ambVisibleBounds(video, hostRect) {
  const r = video?.getBoundingClientRect();
  if (!r || !r.width || !r.height) return hostRect;
  let { left, top, width, height } = r;
  const fit = getComputedStyle(video).objectFit;
  if ((fit === "contain" || fit === "scale-down") && video.videoWidth && video.videoHeight) {
    const scale = Math.min(width / video.videoWidth, height / video.videoHeight, fit === "scale-down" ? 1 : Infinity);
    const w = video.videoWidth * scale, h = video.videoHeight * scale;
    left += (width - w) / 2; top += (height - h) / 2;
    width = w; height = h;
  }
  return { left, top, width, height, right: left + width, bottom: top + height };
}
function ambUpdateGeometry(host, video) {
  const r = ambVisibleBounds(video, host.getBoundingClientRect());
  const scale = Math.max(0.55, Math.min(1, r.width / 800));
  const spread = ambientSliderValue("ambientExtension", settings.ambientExtension) * scale;
  const blur = ambientSliderValue("ambientBlur", settings.ambientBlur) * scale;
  const opacity = ambientSliderValue("ambientOpacity", settings.ambientOpacity) / 100;
  const viewport = document.documentElement.clientWidth;
  const height = document.documentElement.clientHeight;
  const left = Math.max(0, Math.min(viewport, r.left));
  const right = Math.max(0, Math.min(viewport, r.right));
  const top = Math.max(0, Math.min(height, r.top));
  const bottom = Math.max(0, Math.min(height, r.bottom));
  amb.el.classList.toggle("ytd-amb-outside", right <= left || bottom <= top);
  ambSetStyle("--amb-reach", `${blur}px`);
  ambSetStyle("--amb-opacity", String(opacity));
  ambSetStyle("--amb-box-top", `${r.top - spread}px`);
  ambSetStyle("--amb-box-left", `${r.left - spread}px`);
  ambSetStyle("--amb-width", `${r.width + 2 * spread}px`);
  ambSetStyle("--amb-height", `${r.height + 2 * spread}px`);
  // The outer overlay escapes player clipping, and its hole keeps the
  // picture and controls clear even if YouTube changes its stacking order.
  ambSetStyle("--amb-clip", `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${left}px ${top}px, ${left}px ${bottom}px, ${right}px ${bottom}px, ${right}px ${top}px, ${left}px ${top}px, 0 0)`);
}

function ambFrame(now) {
  amb.raf = 0;
  const dt = Math.min(0.1, (now - (amb.lastFrame || now)) / 1000);
  amb.lastFrame = now;

  const host = ambHost();
  if (!host || !document.body) {
    amb.el.classList.add("ytd-amb-outside");
    return;
  }
  if (host !== amb.host || !amb.el.isConnected) {
    amb.host = host;
    document.body.append(amb.el);
    amb.resizeObserver?.disconnect();
    amb.resizeObserver?.observe(host);
    amb.lastBounds = 0;
  }

  const full = !!document.fullscreenElement;
  amb.el.classList.toggle("ytd-amb-off", full);
  if (full || document.hidden) return;
  const v = host.querySelector("video.html5-main-video, video");
  if (v !== amb.lastVideo) {
    amb.lastVideo = v;
    ambClearColors();
    ambResetSampler();
    amb.lastSample = 0;
    amb.lastBounds = 0;
    amb.resizeObserver?.disconnect();
    amb.resizeObserver?.observe(host);
    if (v) amb.resizeObserver?.observe(v);
  }
  if (!amb.lastBounds || now - amb.lastBounds >= 150) {
    ambUpdateGeometry(host, v);
    amb.lastBounds = now;
  }
  if (v && v.readyState >= 2 && now >= amb.retryAt && (amb.lastTime === null || now - amb.lastSample >= AMB_SAMPLE_MS) &&
      (!v.paused || amb.lastTime !== v.currentTime)) {
    amb.lastSample = now;
    const c = ambSample(v);
    if (c) {
      amb.target = c;
      amb.lastTime = v.currentTime;
      amb.el.classList.add("ytd-amb-ready");
      document.documentElement.classList.add("ytd-ambient-ready");
    }
  }
  if (!amb.target) {
    if (v && !v.paused && !document.hidden && !full && now >= amb.retryAt) ambWake();
    return;
  }
  if (!amb.shown) amb.shown = JSON.parse(JSON.stringify(amb.target));

  // Ease each shown color toward its target. Write a side only when it moved.
  const k = 1 - Math.exp(-dt / AMB_FADE_S);
  let stillMoving = false;
  for (const side of AMB_SIDES) {
    let moved = !amb.el.style.getPropertyValue(`--amb-${side}`);
    amb.shown[side].forEach((s, n) => {
      const t = amb.target[side][n];
      for (let i = 0; i < 3; i++) {
        const d = t[i] - s[i];
        if (Math.abs(d) > 0.5) {
          s[i] += d * k;
          moved = true;
          stillMoving = true;
        }
      }
    });
    if (!moved) continue;
    // A gradient with one stop per cell, centred in its cell.
    const stops = amb.shown[side]
      .map((c, n) => `rgb(${c.map(Math.round).join(" ")}) ${(((n + 0.5) / amb.shown[side].length) * 100).toFixed(1)}%`)
      .join(", ");
    ambSetStyle(`--amb-${side}`, stops);
  }
  if (stillMoving || (v && !v.paused && !v.ended)) amb.raf = requestAnimationFrame(ambFrame);
}

// Called by content.js on load, on page change, and when a switch changes.
// eslint-disable-next-line no-unused-vars
function syncAmbient() {
  const on = !!settings.ambient && (location.pathname === "/watch" || location.pathname.startsWith("/shorts/"));
  if (!on) return ambRemove();
  if (amb.el) { amb.lastBounds = 0; ambWake(); return; }
  const el = document.createElement("div");
  el.id = "ytd-ambient";
  amb.el = el;
  ambResetSampler();
  for (const type of AMB_WAKE_EVENTS) document.addEventListener(type, ambOnEvent, true);
  window.addEventListener("resize", ambOnScroll, { passive: true });
  window.addEventListener("scroll", ambOnScroll, { passive: true });
  amb.resizeObserver = new ResizeObserver(() => {
    amb.lastBounds = 0;
    ambWake();
  });
  amb.observer = new MutationObserver(() => {
    if (!amb.host?.isConnected || !amb.lastVideo?.isConnected || !amb.el?.isConnected) ambWake();
  });
  const page = document.documentElement;
  if (page) amb.observer.observe(page, { childList: true, subtree: true });
  ambWake();
}
