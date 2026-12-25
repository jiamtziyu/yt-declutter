// Applies saved switches as classes on <html> and turns autoplay off.
// OPTIONS comes from options.js (loaded first by the manifest).

const defaults = { ...Object.fromEntries(OPTIONS.map((o) => [o.key, o.on])), captionSize: 100, ...AMBIENT_DEFAULTS, ...CAPTION_POSITION_DEFAULTS };
let settings = { ...defaults };

function applyClasses() {
  const root = document.documentElement;
  const captionSize = Number(settings.captionSize);
  const scale = Number.isFinite(captionSize) ? Math.max(50, Math.min(200, captionSize)) / 100 : 1;
  root.style.setProperty("--ytd-caption-scale", String(scale));
  const position = rangeSliderValue(CAPTION_POSITION_SLIDERS.captionPosition, settings.captionPosition);
  root.style.setProperty("--ytd-caption-bottom", `${position}%`);
  root.classList.toggle("ytd-caption-resized", scale !== 1);
  for (const o of OPTIONS) {
    if (o.cls) root.classList.toggle(o.cls, !!(o.key === "watchSimplify" ? (settings.watchSimplify ?? settings.watchBelow) : settings[o.key]));
  }
}

// YouTube builds the autoplay toggle late and rebuilds it on each video.
// Retry a few times, and click only when it is on.
let autoplayTimer = 0;
function turnAutoplayOff(tries = 20) {
  clearTimeout(autoplayTimer);
  autoplayTimer = 0;
  if (!settings.autoplay || location.pathname !== "/watch") return;
  const btn = document.querySelector(
    '.ytp-autonav-toggle-button[aria-checked="true"]'
  );
  if (btn) {
    btn.click();
    return;
  }
  if (tries > 0) autoplayTimer = setTimeout(() => turnAutoplayOff(tries - 1), 500);
}

// Enable captions once per video, leaving later manual changes alone. The
// player and its CC button can appear after YouTube's navigation event.
let captionTimer = 0;
let captionVideo = "";
let captionHandled = false;
function syncWatchCaptions() {
  clearTimeout(captionTimer);
  captionTimer = 0;
  const id = location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") || "" : "";
  if (id !== captionVideo) { captionVideo = id; captionHandled = false; }
  if (!settings.watchCaptions) { captionHandled = false; return; }
  if (!id || captionHandled) return;
  function tryCaptions(remaining) {
    if (!settings.watchCaptions || location.pathname !== "/watch" ||
        new URLSearchParams(location.search).get("v") !== id) return;
    const button = document.querySelector("ytd-watch-flexy #movie_player .ytp-subtitles-button");
    const state = button?.getAttribute("aria-pressed");
    if (button && !button.disabled && button.getAttribute("aria-disabled") !== "true" &&
        (state === "true" || state === "false")) {
      if (state === "false") button.click();
      captionHandled = true;
      return;
    }
    if (remaining > 0) captionTimer = setTimeout(() => tryCaptions(remaining - 1), 500);
  }
  captionTimer = setTimeout(() => tryCaptions(30), 500);
}

/* ---------- Wiring ---------- */

function refresh() {
  applyClasses();
  if (typeof syncRows === "function") syncRows();
  if (typeof syncWatchPage === "function") syncWatchPage();
  if (typeof syncShorts === "function") syncShorts();
  if (typeof syncAmbient === "function") syncAmbient();
  turnAutoplayOff();
  syncWatchCaptions();
}

chrome.storage.sync.get({ ...defaults, commentsLayoutV1: false }, (saved) => {
  // The old default hid comments. Enable the requested layout once for existing
  // installs, then respect any later choice to hide comments again.
  if (!saved.commentsLayoutV1) {
    saved.comments = false;
    chrome.storage.sync.set({ comments: false, commentsLayoutV1: true });
  }
  settings = { ...defaults, ...saved };
  refresh();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  for (const [key, change] of Object.entries(changes)) {
    settings[key] = change.newValue;
  }
  if (changes.rowsSound && typeof nfApplySoundSetting === "function") nfApplySoundSetting();
  refresh();
});

// YouTube changes pages without a reload. Re-apply after each move.
document.addEventListener("yt-navigate-finish", refresh);
document.addEventListener("DOMContentLoaded", () => {
  if (typeof syncRows === "function") syncRows();
});
