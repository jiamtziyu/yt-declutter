// Custom whole-line captions for recorded videos. Native captions remain the
// fallback and the source of truth for whether CC is enabled.
const co = { id: '', request: 0, pending: 0, poll: 0, key: '', cues: [], el: null, player: null, video: null };
// Size captions against the player, including on native-caption fallback.
let coSizedPlayer = null;
let coSizeObserver = null;
function coSizePlayer(player) {
  if (player === coSizedPlayer) return;
  coSizeObserver?.disconnect();
  coSizedPlayer?.style.removeProperty('--ytd-caption-player-width');
  coSizedPlayer = player;
  coSizeObserver = null;
  if (!player) return;
  const update = width => {
    if (player === coSizedPlayer && width > 0)
      player.style.setProperty('--ytd-caption-player-width', `${width}px`);
  };
  update(player.clientWidth);
  coSizeObserver = new ResizeObserver(entries => update(entries[0]?.contentRect.width));
  coSizeObserver.observe(player);
}
function coClear() {
  document.documentElement.classList.remove('ytd-whole-captions-active');
  co.el?.remove(); co.el = co.player = co.video = null; co.cues = []; co.key = '';
}
function coLines(events) {
  const cues = [];
  for (const event of events) {
    if (!event || typeof event.text !== 'string' || !Number.isFinite(event.start) || event.start < 0) continue;
    const text = event.text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const end = event.start + (Number.isFinite(event.duration) && event.duration > 0 ? event.duration : 2000);
    const previous = cues[cues.length - 1];
    if (event.append && previous && event.start <= previous.end + 500 && previous.text.length + text.length < 140 && end - previous.start <= 6000) {
      previous.text += ' ' + text; previous.end = Math.max(previous.end, end);
    } else cues.push({ start: event.start, end, text });
  }
  return cues.sort((a, b) => a.start - b.start);
}
function coPaint() {
  if (!co.el || !co.video) return;
  const ms = co.video.currentTime * 1000;
  let lo = 0, hi = co.cues.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (co.cues[mid].start <= ms) lo = mid + 1; else hi = mid; }
  const cue = co.cues[lo - 1];
  const text = cue && ms < cue.end ? cue.text : '';
  if (co.el.textContent !== text) co.el.textContent = text;
}
function coSync() {
  const id = location.pathname === '/watch' ? new URLSearchParams(location.search).get('v') || '' : '';
  const player = document.querySelector('ytd-watch-flexy #movie_player');
  coSizePlayer(id ? player : null);
  const video = player?.querySelector('video');
  const enabled = settings.watchWholeCaptions && id && player && video &&
    player.querySelector('.ytp-subtitles-button')?.getAttribute('aria-pressed') === 'true';
  if (!enabled) { co.id = id; co.pending = 0; coClear(); return; }
  if (co.id !== id || (co.player && co.player !== player)) { coClear(); co.id = id; co.pending = 0; }
  if (co.video && co.video !== video) { coClear(); co.pending = 0; }
  if (co.el && !co.el.isConnected) coClear();
  if (co.el) coPaint();
  if (!co.pending) {
    co.pending = ++co.request;
    window.postMessage({type:'ytd-caption-request', videoId:id, requestId:co.pending, knownKey:co.key}, location.origin);
    // A missing page-world response must not permanently suppress retries.
    const request = co.pending;
    setTimeout(() => { if (co.pending === request) co.pending = 0; }, 4000);
  }
}
window.addEventListener('message', event => {
  if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'ytd-caption-response') return;
  const {videoId, requestId, result} = event.data;
  if (requestId !== co.pending || videoId !== co.id) return;
  co.pending = 0;
  const player = document.querySelector('ytd-watch-flexy #movie_player');
  if (!settings.watchWholeCaptions || location.pathname !== '/watch' ||
      new URLSearchParams(location.search).get('v') !== videoId ||
      player?.querySelector('.ytp-subtitles-button')?.getAttribute('aria-pressed') !== 'true') { coClear(); return; }
  if (result?.unchanged && result.key === co.key && co.el?.isConnected && co.player === player) { coPaint(); return; }
  if (!result || typeof result.key !== 'string' || !Array.isArray(result.events)) { coClear(); return; }
  const cues = coLines(result.events.slice(0, 20000));
  const video = player.querySelector('video');
  if (!cues.length || !video) { coClear(); return; }
  if (co.key !== result.key || co.player !== player || co.video !== video || !co.el?.isConnected) {
    coClear(); co.id = videoId; co.key = result.key; co.cues = cues; co.player = player; co.video = video;
    co.el = document.createElement('div'); co.el.id = 'ytd-whole-captions';
    player.append(co.el);
  }
  document.documentElement.classList.add('ytd-whole-captions-active');
  coPaint();
});
for (const type of ['timeupdate', 'seeked', 'loadeddata']) document.addEventListener(type, event => {
  if (event.target === co.video) coPaint();
}, true);
document.addEventListener('yt-navigate-start', () => { co.pending = 0; coClear(); });
document.addEventListener('yt-navigate-finish', coSync);
setInterval(coSync, 1000);
