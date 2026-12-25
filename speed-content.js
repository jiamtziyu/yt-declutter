// Playback shortcuts use their own saved preference on desktop and mobile.
let speedControlsEnabled = true;
chrome.storage.sync.get({speedControls: true}, saved => { speedControlsEnabled = !!saved.speedControls; });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync' && changes.speedControls) speedControlsEnabled = changes.speedControls.newValue !== false;
});

// Runs on YouTube only.
// YouTube is a single-page app, so videos change without a page reload.

const SHOW_MS = 1200;
const overlays = new WeakMap(); // player element -> overlay

const OVERLAY_CSS = `
  :host { all: initial; position: absolute; top: 8%; left: 0; right: 0; display: flex; justify-content: center;
          pointer-events: none; z-index: 2147483647; }
  .panel { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 10px 14px; border-radius: 16px;
           background: rgba(0, 0, 0, 0.5); color: #fff; opacity: 0; transition: opacity 160ms ease;
           font-family: -apple-system, system-ui, "Segoe UI", sans-serif; }
  .panel.show { opacity: 1; }
  .rate { font-size: 28px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; }
  .strip { display: flex; gap: 5px; }
  .key { width: 48px; height: 42px; display: flex; flex-direction: column; align-items: center; justify-content: center;
         gap: 2px; border-radius: 8px; background: rgba(255, 255, 255, 0.15); line-height: 1.05; }
  .k { font-size: 15px; font-weight: 700; }
  .l { font-size: 10px; }
  .key.hit { background: #fff; color: #000; }
  .panel.shorts .strip { display: none; }
`;

// Build the overlay once per player. It lives inside the player, so it also shows in fullscreen.
function overlayFor(video) {
  const player = video.closest(".html5-video-player") || video.parentElement;
  if (!player) return null;
  let o = overlays.get(player);
  if (o && o.host.isConnected) return o;

  if (getComputedStyle(player).position === "static") player.style.position = "relative";
  const host = document.createElement("div");
  const root = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = OVERLAY_CSS;
  const panel = document.createElement("div");
  panel.className = "panel";
  const rate = document.createElement("div");
  rate.className = "rate";

  const strip = document.createElement("div");
  strip.className = "strip";
  const keysByAction = {};
  for (const k of STRIP) {
    const key = document.createElement("div");
    key.className = "key";
    const letter = document.createElement("span");
    letter.className = "k";
    letter.textContent = k.k;
    const label = document.createElement("span");
    label.className = "l";
    label.textContent = k.label;
    key.append(letter, label);
    keysByAction[k.action] = key;
    strip.append(key);
  }

  panel.append(rate, strip);
  root.append(style, panel);
  player.append(host);

  o = { host, panel, rate, keysByAction, timer: 0 };
  overlays.set(player, o);
  return o;
}

function showOverlay(video, action, rate) {
  const o = overlayFor(video);
  if (!o) return;
  o.rate.textContent = formatRate(rate);
  // Shorts: speed only. Checked on every press because YouTube changes pages without a reload.
  o.panel.classList.toggle("shorts", location.pathname.startsWith("/shorts/"));
  for (const [name, key] of Object.entries(o.keysByAction)) key.classList.toggle("hit", name === action);
  o.panel.classList.add("show");
  clearTimeout(o.timer);
  o.timer = setTimeout(() => o.panel.classList.remove("show"), SHOW_MS);
}

// The video being watched: a playing one first (Shorts keeps several in the page), else the first.
function activeVideo() {
  const videos = Array.from(document.querySelectorAll("video")).filter(v => !v.closest("ytd-video-preview"));
  return videos.find((v) => !v.paused && !v.ended) || videos[0] || null;
}

document.addEventListener(
  "keydown",
  (e) => {
    if (!speedControlsEnabled || e.isComposing || isTyping(e.target) || e.target?.closest?.("[contenteditable]:not([contenteditable=false]), [role=textbox], [role=combobox]")) return;
    const action = keyAction(e);
    if (!action) return;
    const video = activeVideo();
    if (!video) return;
    video.playbackRate = nextRate(video.playbackRate, action);
    showOverlay(video, action, video.playbackRate);
    e.preventDefault();
    e.stopPropagation();
  },
  true
);

// Every new video starts at 1x. Media events do not bubble, so listen in the capture phase.
document.addEventListener(
  "loadstart",
  (e) => {
    if (speedControlsEnabled && e.target instanceof HTMLVideoElement && !e.target.closest("ytd-video-preview")) e.target.playbackRate = 1;
  },
  true
);
