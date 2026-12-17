// Ambient glow behind the video, like bias lighting.
// Reads only the four corner colors of the current frame, then lights each
// corner of the player with a soft CSS gradient in that color. Colors drift to
// their new value over about half a second, so scene cuts change the light gently.
// Off in full screen. Uses `settings` from content.js; content.js calls syncAmbient().

const AMB_SAMPLE_MS = 150; // how often to read the corner colors
const AMB_FADE_S = 0.5; // time for the light to follow a color change
const AMB_GRID = 8; // the frame is shrunk to 8 x 8 before reading
const AMB_CORNERS = { tl: [0, 0], tr: [AMB_GRID - 2, 0], bl: [0, AMB_GRID - 2], br: [AMB_GRID - 2, AMB_GRID - 2] };

const amb = { el: null, host: null, raf: 0, lastSample: 0, lastFrame: 0, ctx: null, target: null, shown: null, broken: false };

function ambHost() {
  const mp = document.querySelector("ytd-watch-flexy #movie_player");
  if (!mp) return null;
  // The box the player sits in: default view or theater view.
  return mp.closest("#player-container-outer, #full-bleed-container") || mp.parentElement;
}

function ambRemove() {
  cancelAnimationFrame(amb.raf);
  amb.raf = 0;
  amb.el?.remove();
  amb.host?.classList.remove("ytd-amb-host");
  amb.el = amb.host = null;
  amb.target = amb.shown = null;
}

// Average color of a 2 x 2 block of the shrunken frame, for each corner.
function ambSample(v) {
  if (amb.broken) return null;
  try {
    amb.ctx.drawImage(v, 0, 0, AMB_GRID, AMB_GRID);
    const data = amb.ctx.getImageData(0, 0, AMB_GRID, AMB_GRID).data;
    const out = {};
    for (const [k, [cx, cy]] of Object.entries(AMB_CORNERS)) {
      const sum = [0, 0, 0];
      for (let y = cy; y < cy + 2; y++)
        for (let x = cx; x < cx + 2; x++) {
          const i = (y * AMB_GRID + x) * 4;
          sum[0] += data[i];
          sum[1] += data[i + 1];
          sum[2] += data[i + 2];
        }
      out[k] = sum.map((n) => n / 4);
    }
    return out;
  } catch {
    amb.broken = true; // the browser refused to share this video's pixels
    return null;
  }
}

function ambFrame(now) {
  amb.raf = requestAnimationFrame(ambFrame);
  const dt = Math.min(0.1, (now - (amb.lastFrame || now)) / 1000);
  amb.lastFrame = now;

  const host = ambHost();
  if (!host) return;
  if (host !== amb.host || !amb.el.isConnected) {
    amb.host?.classList.remove("ytd-amb-host");
    amb.host = host;
    host.classList.add("ytd-amb-host"); // makes room for the glow behind the player
    host.prepend(amb.el);
  }

  const full = !!document.fullscreenElement;
  amb.el.classList.toggle("ytd-amb-off", full);
  if (full || document.hidden) return;

  const v = document.querySelector("ytd-watch-flexy #movie_player video");
  if (v && v.readyState >= 2 && now - amb.lastSample >= AMB_SAMPLE_MS) {
    amb.lastSample = now;
    const c = ambSample(v);
    if (c) amb.target = c;
  }
  if (!amb.target) return;
  if (!amb.shown) amb.shown = JSON.parse(JSON.stringify(amb.target));

  // Ease the shown colors toward the target. Stop writing once they match.
  const k = 1 - Math.exp(-dt / AMB_FADE_S);
  let moved = false;
  for (const key of Object.keys(AMB_CORNERS)) {
    const s = amb.shown[key];
    const t = amb.target[key];
    for (let i = 0; i < 3; i++) {
      const d = t[i] - s[i];
      if (Math.abs(d) > 0.5) {
        s[i] += d * k;
        moved = true;
      }
    }
    if (moved || !amb.el.style.getPropertyValue(`--amb-${key}`)) {
      amb.el.style.setProperty(`--amb-${key}`, s.map((n) => Math.round(n)).join(" "));
    }
  }
}

// Called by content.js on load, on page change, and when a switch changes.
// eslint-disable-next-line no-unused-vars
function syncAmbient() {
  const on = !!settings.ambient && location.pathname === "/watch";
  if (!on) return ambRemove();
  if (amb.el) return;
  const el = document.createElement("div");
  el.id = "ytd-ambient";
  amb.el = el;
  const c = document.createElement("canvas");
  c.width = c.height = AMB_GRID;
  amb.ctx = c.getContext("2d", { willReadFrequently: true });
  amb.broken = false;
  amb.raf = requestAnimationFrame(ambFrame);
}
