// Applies saved switches as classes on <html>, turns autoplay off,
// and adds a "Copy transcript" button on watch pages.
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

/* ---------- Copy transcript ---------- */

const PANEL =
  'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-searchable-transcript"]';
let copying = false;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = fn();
    if (v) return v;
    await sleep(150);
  }
  return null;
}

function toast(msg) {
  document.getElementById("ytd-toast")?.remove();
  const el = document.createElement("div");
  el.id = "ytd-toast";
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), 3500);
}

const segments = () => document.querySelectorAll(`${PANEL} ytd-transcript-segment-renderer`);

function findShowTranscriptButton() {
  return (
    document.querySelector("ytd-video-description-transcript-section-renderer button") ||
    [...document.querySelectorAll("ytd-watch-metadata button, #description button")].find(
      (b) => /show transcript/i.test(b.getAttribute("aria-label") || b.textContent || "")
    )
  );
}

async function copyToClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

async function copyTranscript() {
  if (copying) return;
  copying = true;
  const btn = document.getElementById("ytd-copy-transcript");
  if (btn) btn.disabled = true;
  const root = document.documentElement;
  const wasOpen = segments().length > 0;

  try {
    if (!wasOpen) {
      root.classList.add("ytd-scraping");
      let open = findShowTranscriptButton();
      if (!open) {
        // The button sits inside the collapsed description. Expand it, retry.
        document.querySelector("#description-inline-expander #expand, #description #expand")?.click();
        open = await waitFor(findShowTranscriptButton, 2000);
      }
      if (!open) {
        toast("No transcript for this video.");
        return;
      }
      open.click();
      if (!(await waitFor(() => segments().length > 0))) {
        toast("Transcript did not load. Try again.");
        return;
      }
    }

    const withTime = !!settings.transcriptTime;
    const lines = [...segments()]
      .map((s) => {
        const text = s.querySelector(".segment-text")?.textContent.trim() || "";
        const time = s.querySelector(".segment-timestamp")?.textContent.trim() || "";
        return withTime && time ? `${time} ${text}` : text;
      })
      .filter(Boolean);

    await copyToClipboard(lines.join(withTime ? "\n" : " "));
    toast(`Copied transcript (${lines.length} lines).`);

    if (!wasOpen) document.querySelector(`${PANEL} #visibility-button button`)?.click();
  } finally {
    root.classList.remove("ytd-scraping");
    copying = false;
    if (btn) btn.disabled = false;
  }
}

function syncButton() {
  if (!document.body) return;
  let btn = document.getElementById("ytd-copy-transcript");
  const show = settings.copyTranscript && location.pathname === "/watch";
  if (!show) {
    btn?.remove();
    return;
  }
  if (btn) return;
  btn = document.createElement("button");
  btn.id = "ytd-copy-transcript";
  btn.textContent = "Copy transcript";
  btn.addEventListener("click", copyTranscript);
  document.body.append(btn);
}

/* ---------- Wiring ---------- */

function refresh() {
  applyClasses();
  syncButton();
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
  syncButton();
  if (typeof syncCoverFlow === "function") syncCoverFlow();
});
