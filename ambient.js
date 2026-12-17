// Ambient glow behind the video, like bias lighting that takes the video's colors.
// A tiny canvas copies the current frame a few times a second. CSS blurs it and
// places it behind the player, so only the soft edges show around the video.
// Off in full screen. Uses `settings` from content.js; content.js calls syncAmbient().

const AMB_FPS = 12; // frames copied per second
const AMB_W = 48; // canvas size: tiny on purpose, the blur hides the pixels
const AMB_H = 27;
const AMB_BLEND = 0.3; // mix each new frame into the last, so scene cuts fade in

const amb = { canvas: null, ctx: null, raf: 0, last: 0, host: null };

function ambHost() {
  const mp = document.querySelector("ytd-watch-flexy #movie_player");
  if (!mp) return null;
  // The box the player sits in: default view or theater view.
  return mp.closest("#player-container-outer, #full-bleed-container") || mp.parentElement;
}

function ambRemove() {
  cancelAnimationFrame(amb.raf);
  amb.raf = 0;
  amb.canvas?.remove();
  amb.host?.classList.remove("ytd-amb-host");
  amb.canvas = amb.ctx = amb.host = null;
}

function ambFrame(now) {
  amb.raf = requestAnimationFrame(ambFrame);
  if (now - amb.last < 1000 / AMB_FPS) return;
  amb.last = now;

  const host = ambHost();
  if (!host) return;
  if (host !== amb.host || !amb.canvas.isConnected) {
    amb.host?.classList.remove("ytd-amb-host");
    amb.host = host;
    host.classList.add("ytd-amb-host"); // makes room for the glow behind the player
    host.prepend(amb.canvas);
  }

  const full = !!document.fullscreenElement;
  amb.canvas.classList.toggle("ytd-amb-off", full);
  const v = document.querySelector("ytd-watch-flexy #movie_player video");
  if (full || !v || v.readyState < 2 || document.hidden) return;
  if (v.paused && amb.canvas.dataset.t === String(v.currentTime)) return; // still frame, already drawn
  amb.canvas.dataset.t = String(v.currentTime);
  // Drawing a video from another site still shows on screen; we never read pixels back.
  amb.ctx.globalAlpha = AMB_BLEND;
  amb.ctx.drawImage(v, 0, 0, AMB_W, AMB_H);
}

// Called by content.js on load, on page change, and when a switch changes.
// eslint-disable-next-line no-unused-vars
function syncAmbient() {
  const on = !!settings.ambient && location.pathname === "/watch";
  if (!on) return ambRemove();
  if (amb.canvas) return;
  const c = document.createElement("canvas");
  c.id = "ytd-ambient";
  c.width = AMB_W;
  c.height = AMB_H;
  amb.canvas = c;
  amb.ctx = c.getContext("2d");
  amb.raf = requestAnimationFrame(ambFrame);
}
