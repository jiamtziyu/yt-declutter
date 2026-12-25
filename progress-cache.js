// Keep recent watch-page positions long enough to bridge stale feed tiles.
// Per-video keys avoid different tabs overwriting one another's histories.
const PC_PREFIX = "watchProgress:";
const PC_TTL = 24 * 60 * 60 * 1000;
const PC_INTERVAL = 5000;
const pcEntries = new Map();
let pcWatch = null;
let pcExpiryTimer = 0;

function pcValid(entry) {
  return entry && Number.isFinite(entry.percent) && entry.percent >= 0 && entry.percent <= 100 &&
    Number.isFinite(entry.updated) && entry.updated <= Date.now() + 60000 && Date.now() - entry.updated < PC_TTL;
}
function pcProgress(id, fallback) {
  const entry = pcEntries.get(id);
  return pcValid(entry) ? entry.percent : fallback;
}
function pcNotify() {
  clearTimeout(pcExpiryTimer);
  let next = Infinity;
  for (const [id, entry] of pcEntries) {
    if (!pcValid(entry)) pcEntries.delete(id);
    else next = Math.min(next, entry.updated + PC_TTL - Date.now());
  }
  if (Number.isFinite(next)) pcExpiryTimer = setTimeout(pcNotify, Math.max(1, next));
  document.dispatchEvent(new Event("ytd-progress-cache-change"));
}

chrome.storage.local.get(null, stored => {
  if (chrome.runtime.lastError) return;
  const expired = [];
  for (const [key, entry] of Object.entries(stored)) {
    if (!key.startsWith(PC_PREFIX)) continue;
    if (pcValid(entry)) {
      const id = key.slice(PC_PREFIX.length);
      if (!pcEntries.has(id) || pcEntries.get(id).updated < entry.updated) pcEntries.set(id, entry);
    } else if (!pcEntries.has(key.slice(PC_PREFIX.length))) expired.push(key);
  }
  if (expired.length) chrome.storage.local.remove(expired);
  pcNotify();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  let changed = false;
  for (const [key, change] of Object.entries(changes)) {
    if (!key.startsWith(PC_PREFIX)) continue;
    const id = key.slice(PC_PREFIX.length);
    if (pcValid(change.newValue)) pcEntries.set(id, change.newValue);
    else pcEntries.delete(id);
    changed = true;
  }
  if (changed) pcNotify();
});

function pcId() {
  return location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") || "" : "";
}
function pcSave(force = false) {
  if (!pcWatch || !pcWatch.positionKnown || !pcWatch.video.isConnected) return;
  const { video, id } = pcWatch;
  if (document.querySelector("#movie_player.ad-showing") || !Number.isFinite(video.duration) || video.duration <= 0 ||
      !Number.isFinite(video.currentTime) || video.currentTime < 0) return;
  const now = Date.now();
  if (!force && now - pcWatch.saved < PC_INTERVAL) return;
  const entry = { percent: Math.min(100, 100 * video.currentTime / video.duration), updated: now };
  pcWatch.saved = now;
  pcEntries.set(id, entry);
  chrome.storage.local.set({ [PC_PREFIX + id]: entry });
  pcNotify();
}
function pcOnPlayback(event) {
  const video = event.target;
  const id = pcId();
  if (!id || !video.matches?.("ytd-watch-flexy #movie_player video") ||
      document.querySelector("#movie_player.ad-showing")) return;
  if (!pcWatch || pcWatch.id !== id || pcWatch.video !== video) pcWatch = { id, video, positionKnown: false, saved: 0 };
  // A completed seek establishes a position even before the first play.
  // Ignore queued seek events while a new video's metadata is unavailable.
  if (event.type === "playing" || (event.type === "seeked" &&
      video.readyState >= 1 && Number.isFinite(video.duration) && video.duration > 0 &&
      Number.isFinite(video.currentTime) && video.currentTime >= 0)) {
    pcWatch.positionKnown = true;
  }
  if (event.type === "timeupdate" || event.type === "seeked" || event.type === "pause" || event.type === "ended") {
    pcSave(event.type !== "timeupdate");
  }
}
for (const type of ["playing", "timeupdate", "seeked", "pause", "ended"]) {
  document.addEventListener(type, pcOnPlayback, true);
}
document.addEventListener("yt-navigate-start", () => { pcSave(true); pcWatch = null; });
window.addEventListener("pagehide", () => pcSave(true));
document.addEventListener("visibilitychange", () => { if (document.hidden) pcSave(true); });
