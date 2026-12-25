// Focused Shorts: one active video, explicit navigation, and no looping.
const SF_REEL = "ytd-reel-video-renderer";
const SF_PLAYER = "#shorts-player, #movie_player, .html5-video-player";
const sf = { reel: null, video: null, timer: 0, id: "", finished: false, blocked: false, lastTime: null, navigationAt: 0, captionRequest: 0, captionStarted: 0, captionSent: 0, captionHandled: false, layoutAt: 0 };

function sfPage() { return location.pathname.startsWith("/shorts/"); }
function sfVisibleArea(el) {
  const r = el?.getBoundingClientRect();
  if (!r) return 0;
  return Math.max(0, Math.min(innerWidth, r.right) - Math.max(0, r.left)) *
    Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top, 56));
}
function sfActiveReel() {
  const active = document.querySelector(`${SF_REEL}[is-active]:not([is-active="false"])`);
  if (active && sfVisibleArea(active)) return active;
  let best = null, area = 0;
  for (const reel of document.querySelectorAll(SF_REEL)) {
    const visible = sfVisibleArea(reel.querySelector(SF_PLAYER) || reel);
    if (visible > area) { best = reel; area = visible; }
  }
  return best;
}
function sfActivePlayer() { return sf.reel?.querySelector(SF_PLAYER) || null; }
function sfCanPlay(video) {
  return sfPage() && video === sf.video && !document.hidden && document.hasFocus() && sfVisibleArea(video) > 0;
}
function sfPausedClass() {
  sf.reel?.toggleAttribute("data-ytd-short-paused", !sf.video || sf.video.paused || sf.finished);
}
function sfFinish(video) {
  sf.finished = true;
  video.loop = false;
  video.pause();
  if (Number.isFinite(video.duration) && video.currentTime < video.duration - 0.1) {
    // If the native player already wrapped to the beginning, restore the end frame.
    try { video.currentTime = Math.max(0, video.duration - 0.03); } catch { /* seek unavailable */ }
  }
  sfPausedClass();
}
function sfTick() {
  if (!sfPage()) { syncShorts(); return; }
  const reel = sfActiveReel();
  const video = reel?.querySelector("video.html5-main-video, video") || null;
  const id = location.pathname;
  if (reel !== sf.reel || video !== sf.video || id !== sf.id) {
    if (sf.video && sf.video !== video) sf.video.pause();
    sf.reel?.removeAttribute("data-ytd-short-paused");
    sf.reel?.removeAttribute("data-ytd-short-active");
    sf.reel = reel; sf.video = video; sf.id = id;
    sf.finished = false; sf.blocked = false; sf.lastTime = null;
    sf.captionStarted = Date.now(); sf.captionSent = 0; sf.captionHandled = false;
    sf.layoutAt = 0;
    reel?.setAttribute("data-ytd-short-active", "");
    if (typeof ambWake === "function") ambWake();
    if (video?.paused && Date.now() - sf.navigationAt < 2000 && sfCanPlay(video)) video.play().catch(() => {});
  }
  if (!video) return;
  sfDefaultCaptions();
  if (Date.now() - sf.layoutAt >= 1000) { sf.layoutAt = Date.now(); sfTidyControls(reel, video); }
  if (video.loop) video.loop = false;
  if (!sfCanPlay(video)) sf.blocked = true;
  if ((sf.blocked || sf.finished) && !video.paused) video.pause();
  sfPausedClass();
}
// YouTube has several Shorts overlay variants. Use semantic names and the
// position of the controls as a fallback when the native element IDs change.
function sfControlLabel(el) {
  return [el.getAttribute("aria-label"), el.getAttribute("title"), el.textContent].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}
function sfTidyControls(reel, video) {
  const picture = video.getBoundingClientRect();
  if (!picture.width || !picture.height) return;
  const selector = "button, a[href], [role=button], yt-button-view-model, yt-button-shape, ytd-button-renderer";
  const controls = [...reel.querySelectorAll(selector)];
  const buttons = controls.filter(el => el.matches("button, a[href], [role=button]"));
  const wrappers = "yt-reel-action-button-view-model, ytd-reel-action-button-renderer, yt-button-view-model, yt-button-shape, ytd-button-renderer";
  for (const button of buttons) {
    if (sfInteractive(button)) continue;
    const r = button.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const wrapper = button.closest(wrappers) || button;
    const label = sfControlLabel(button) + " " + sfControlLabel(wrapper);
    const right = r.left >= picture.right - 12;
    const top = r.top < picture.top + Math.min(120, picture.height * 0.16);
    const topRight = top && r.left >= picture.left + picture.width * 0.60 && r.right <= picture.right + 12;
    const bottom = r.top > picture.top + picture.height * 0.55 && r.left < picture.right;
    const essential = /\b(?:like|comment|save)\b/i.test(label) && !/\b(?:dislike|unlike|share|remix)\b/i.test(label);
    const secondary = /\b(?:share|remix|dislike|subscribe|unsubscribe|more (?:actions|options)|ask|AI|sound page|audio page|original sound)\b/i.test(label);
    const search = /(?:^|\s)search\s*["“]/i.test(label) || button.matches('a[href^="/results?"]');
    const related = bottom && (button.matches('a[href^="/watch?"]') || /\b(?:related video|watch full video|watch original)\b/i.test(label));
    if ((right && secondary) || search || related || (topRight && !/\b(?:play|pause|mute|unmute|volume|caption|subtitle)\b/i.test(label))) {
      wrapper.setAttribute("data-ytd-short-hide", "");
    } else if (right && essential) {
      wrapper.setAttribute("data-ytd-short-action", "");
      button.setAttribute("data-ytd-short-action-button", "");
      // Some variants put the count in a sibling rather than in the button.
      const parent = wrapper.parentElement;
      if (parent && parent.querySelectorAll("button, [role=button]").length === 1) {
        for (const child of parent.children) {
          if (child === wrapper || child.contains(button) || child.querySelector("button, svg")) continue;
          if (/^(?:[\d,.]+[KMB]?|Like|Comments?|Save)$/i.test(child.textContent.trim())) child.setAttribute("data-ytd-short-hide", "");
        }
      }
    } else if (top && r.left < picture.left + picture.width * 0.6 && /\b(?:play|pause|mute|unmute|volume)\b/i.test(label)) {
      wrapper.setAttribute("data-ytd-short-play-control", "");
    }
  }
  // Visible text-only search/related pills and counts can be siblings of the buttons.
  for (const el of reel.querySelectorAll("yt-formatted-string, yt-attributed-string, span, div, a")) {
    if (el.children.length || sfInteractive(el)) continue;
    const text = el.textContent.trim();
    if (!text) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const right = r.left >= picture.right - 12;
    if (right && /^(?:[\d,.]+[KMB]?|Save|Share|Remix|Like|Comments?)$/i.test(text)) el.setAttribute("data-ytd-short-hide", "");
    if (/^Search\s*["“]/i.test(text)) (el.closest("button, a, [role=button], yt-button-view-model, yt-button-shape") || el).setAttribute("data-ytd-short-hide", "");
  }
  // Creator/music thumbnails live outside the actual video picture.
  for (const image of reel.querySelectorAll("img")) {
    if (sfInteractive(image)) continue;
    const r = image.getBoundingClientRect();
    if (r.width > 0 && r.width <= 96 && r.height <= 96 && r.left >= picture.right - 6) {
      (image.closest("button, a, [role=button], yt-avatar-shape") || image).setAttribute("data-ytd-short-hide", "");
    }
  }
}

// Turn off the native CC track for the active Short.
function sfDefaultCaptions() {
  if (sf.captionHandled || Date.now() - sf.captionStarted > 15000 || Date.now() - sf.captionSent < 500) return;
  const videoId = sf.id.split("/")[2];
  if (!/^[\w-]{11}$/.test(videoId || "")) return;
  sf.captionSent = Date.now();
  window.postMessage({ type: "ytd-shorts-cc-off", videoId, requestId: ++sf.captionRequest }, location.origin);
}
window.addEventListener("message", event => {
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== "ytd-shorts-cc-off-result") return;
  if (sfPage() && event.data.videoId === sf.id.split("/")[2] && event.data.requestId === sf.captionRequest && event.data.handled) sf.captionHandled = true;
});
function sfMedia(event) {
  if (!sfPage() || !event.target?.closest?.(SF_REEL)) return;
  const video = event.target;
  if (video.tagName !== "VIDEO") return;
  if (video !== sf.video || sf.id !== location.pathname) sfTick();
  if (video !== sf.video) {
    if (event.type === "play" || event.type === "playing") video.pause();
    return;
  }
  if (video.loop) video.loop = false;
  if (event.type === "ended") {
    event.stopImmediatePropagation();
    sfFinish(video);
  } else if (event.type === "timeupdate" && !sf.finished && Number.isFinite(video.duration) && video.duration > 0) {
    const time = video.currentTime;
    if (time >= video.duration - 0.05 || (sf.lastTime >= video.duration - 0.7 && time < 0.25 && !video.seeking)) {
      event.stopImmediatePropagation();
      sfFinish(video);
    }
    sf.lastTime = time;
  } else if (event.type === "play" || event.type === "playing") {
    if (!sfCanPlay(video) || sf.blocked || sf.finished) {
      event.stopImmediatePropagation();
      video.pause();
    }
  }
  sfPausedClass();
}
function sfPauseAway(event) {
  if (!sfPage() || !sf.video) return;
  if (event?.type === "blur" || !sfCanPlay(sf.video)) { sf.blocked = true; sf.video.pause(); sfPausedClass(); }
}
function sfInteractive(target) {
  return target?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=dialog], ytd-guide-renderer, ytd-engagement-panel-section-list-renderer, ytd-comments, #comments, ytd-popup-container");
}
function sfAllowReplay() {
  if (!sf.video || !sfCanPlay(sf.video)) return;
  if (sf.finished) {
    sf.finished = false;
    sf.lastTime = null;
    try { sf.video.currentTime = 0; } catch { /* seek unavailable */ }
  }
  sf.blocked = false;
}
function sfPointer(event) {
  if (!sfPage() || !event.isTrusted || sfInteractive(event.target)) return;
  if (event.target?.closest?.(SF_PLAYER + ", #play-pause-button, #play-button")) sfAllowReplay();
}
function sfNavigate(direction) {
  const now = Date.now();
  if (now - sf.navigationAt < 350) return;
  sf.navigationAt = now;
  const name = direction > 0 ? "down" : "up";
  const container = document.querySelector(`#navigation-button-${name}, #${name}-button, ytd-shorts button[aria-label="${direction > 0 ? 'Next video' : 'Previous video'}"]`);
  const button = container?.matches("button") ? container : container?.querySelector("button");
  if (button && !button.disabled && button.getAttribute("aria-disabled") !== "true") { button.click(); return; }
  const reels = [...document.querySelectorAll(SF_REEL)];
  reels[reels.indexOf(sf.reel) + direction]?.scrollIntoView({ block: "center", behavior: "smooth" });
}
function sfKey(event) {
  if (!sfPage() || sfInteractive(event.target) || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
    event.preventDefault(); event.stopImmediatePropagation();
    if (!event.repeat) sfNavigate(event.key === "ArrowDown" ? 1 : -1);
  } else if (event.key.toLowerCase() === "c") {
    event.preventDefault(); event.stopImmediatePropagation();
  } else if (event.key === " " || event.key.toLowerCase() === "k") {
    if (event.isTrusted) sfAllowReplay();
  }
}
function sfBlockScroll(event) {
  if (!sfPage() || sfInteractive(event.target) || event.ctrlKey) return;
  // The native navigation buttons remain available to sfNavigate(), but wheel
  // and touch swipes cannot advance the feed accidentally.
  if (event.cancelable) event.preventDefault();
  event.stopImmediatePropagation();
}
function syncShorts() {
  const on = sfPage();
  document.documentElement.classList.toggle("ytd-focus-shorts", on);
  if (!on) {
    if (sf.timer) clearInterval(sf.timer);
    sf.timer = 0;
    sf.reel?.removeAttribute("data-ytd-short-paused");
    sf.reel?.removeAttribute("data-ytd-short-active");
    sf.video?.pause(); sf.reel = sf.video = null; sf.id = "";
    return;
  }
  if (!sf.timer) sf.timer = setInterval(sfTick, 300);
  sfTick();
}
for (const type of ["play", "playing", "pause", "ended", "timeupdate", "loadedmetadata"]) document.addEventListener(type, sfMedia, true);
window.addEventListener("keydown", sfKey, true);
window.addEventListener("wheel", sfBlockScroll, { capture: true, passive: false });
window.addEventListener("touchmove", sfBlockScroll, { capture: true, passive: false });
document.addEventListener("pointerdown", sfPointer, true);
window.addEventListener("blur", sfPauseAway);
window.addEventListener("scroll", sfPauseAway, true);
document.addEventListener("visibilitychange", sfPauseAway);
