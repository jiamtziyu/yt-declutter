// Applies saved switches as classes on <html> and turns autoplay off.
// OPTIONS comes from options.js (loaded first by the manifest).

const defaults = Object.fromEntries(OPTIONS.map((o) => [o.key, o.on]));
let settings = { ...defaults };

function applyClasses() {
  const root = document.documentElement;
  for (const o of OPTIONS) {
    if (o.cls) root.classList.toggle(o.cls, !!settings[o.key]);
  }
}

// YouTube builds the autoplay toggle late and rebuilds it on each video.
// Retry a few times, and click only when it is on.
function turnAutoplayOff(tries = 20) {
  if (!settings.autoplay) return;
  const btn = document.querySelector(
    '.ytp-autonav-toggle-button[aria-checked="true"]'
  );
  if (btn) {
    btn.click();
    return;
  }
  if (tries > 0) setTimeout(() => turnAutoplayOff(tries - 1), 500);
}

/* ---------- Wiring ---------- */

function refresh() {
  applyClasses();
  if (typeof syncCoverFlow === "function") syncCoverFlow();
  if (typeof syncWatchPage === "function") syncWatchPage();
  if (typeof syncAmbient === "function") syncAmbient();
  turnAutoplayOff();
}

chrome.storage.sync.get(defaults, (saved) => {
  settings = { ...defaults, ...saved };
  refresh();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  for (const [key, change] of Object.entries(changes)) {
    settings[key] = change.newValue;
  }
  refresh();
});

// YouTube changes pages without a reload. Re-apply after each move.
document.addEventListener("yt-navigate-finish", refresh);
document.addEventListener("DOMContentLoaded", () => {
  if (typeof syncCoverFlow === "function") syncCoverFlow();
});
