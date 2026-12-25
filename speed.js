// Pure rules, shared by content.js and the Node tests.

const MIN_RATE = 0.25;
const MAX_RATE = 4;
const STEP = 0.25;
const FAVOURITE_RATE = 1.5;

const KEYS = { d: "faster", s: "slower", r: "reset", a: "favourite" };

// The key strip shown under the speed: only Dia Speed's own keys.
const STRIP = [
  { k: "A", action: "favourite", label: "1.5x" },
  { k: "S", action: "slower", label: "Slower" },
  { k: "D", action: "faster", label: "Faster" },
  { k: "R", action: "reset", label: "1x" }
];

// 1 -> "1x", 1.5 -> "1.5x", 0.25 -> "0.25x"
function formatRate(rate) {
  return Number(rate.toFixed(2)) + "x";
}

// Maps a keydown event to an action, or null. Ignores any key held with Ctrl, Cmd, Alt or Shift,
// so browser and YouTube shortcuts keep working.
function keyAction(e) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return null;
  return KEYS[String(e.key).toLowerCase()] || null;
}

// True when the user is typing in a field (search box, comment, etc.).
function isTyping(target) {
  if (!target) return false;
  const tag = String(target.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || !!target.isContentEditable;
}

function clamp(rate) {
  return Math.min(MAX_RATE, Math.max(MIN_RATE, rate));
}

// Returns the new playback rate for an action. Results snap to multiples of STEP.
function nextRate(current, action) {
  const snap = (r) => clamp(Math.round(r / STEP) * STEP);
  switch (action) {
    case "faster": return snap(current + STEP);
    case "slower": return snap(current - STEP);
    case "reset": return 1;
    case "favourite": return FAVOURITE_RATE;
    default: return current;
  }
}

if (typeof module !== "undefined") module.exports = { keyAction, isTyping, nextRate, formatRate, STRIP, KEYS, MIN_RATE, MAX_RATE, STEP, FAVOURITE_RATE };
