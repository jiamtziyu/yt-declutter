// Runs in YouTube's page world to read the currently selected caption track.
// Track URLs are supplied by the player; no credentials or caption URLs are
// sent outside YouTube. Failures leave the native captions in place.
(() => {
  const cache = new Map();
  let pending = null;
  const failures = new Map();
  async function read(videoId) {
    const player = document.querySelector('ytd-watch-flexy #movie_player');
    const response = player?.getPlayerResponse?.();
    if (!response || response.videoDetails?.videoId !== videoId || response.videoDetails?.isLiveContent) return null;
    const selected = player.getOption?.('captions', 'track');
    if (!selected?.languageCode) return null;
    const tracks = response.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
    const track = tracks.find(t => t.languageCode === selected.languageCode && (t.kind || '') === (selected.kind || ''));
    // Translated tracks need a separate URL and must not be silently replaced
    // by the original language.
    if (!track?.baseUrl || selected.translationLanguage) return null;
    const url = new URL(track.baseUrl, location.origin);
    if (url.protocol !== 'https:' || !/(^|\.)youtube\.com$/.test(url.hostname) || url.pathname !== '/api/timedtext') return null;
    url.searchParams.set('fmt', 'json3');
    const key = `${videoId}:${url.href}`;
    if (cache.has(key)) return cache.get(key);
    if ((failures.get(key) || 0) > Date.now()) return null;
    if (pending?.key === key) return pending.promise;
    const promise = (async () => {
      try {
        const result = await fetch(url.href, { credentials: 'same-origin' });
        if (!result.ok) return null;
        const data = await result.json();
        if (!Array.isArray(data.events)) return null;
        const events = data.events.slice(0, 20000).map(e => ({
          start: Number(e.tStartMs), duration: Number(e.dDurationMs), append: e.aAppend === 1,
          text: Array.isArray(e.segs) ? e.segs.map(s => typeof s.utf8 === 'string' ? s.utf8 : '').join('') : ''
        })).filter(e => Number.isFinite(e.start) && e.start >= 0 && e.text.trim());
        if (!events.length) return null;
        const value = { key, events };
        cache.clear(); cache.set(key, value);
        return value;
      } catch (_) { return null; }
    })();
    pending = {key, promise};
    const result = await promise;
    if (pending?.promise === promise) pending = null;
    if (!result) { failures.clear(); failures.set(key, Date.now() + 30000); }
    return result;
  }
  // Shorts use a separate player, which may only expose captions via its menu.
  function shortsCaptionsOff(videoId) {
    if (location.pathname !== `/shorts/${videoId}`) return false;
    const reel = document.querySelector('ytd-reel-video-renderer[data-ytd-short-active]');
    const player = reel?.querySelector('.html5-video-player, #movie_player');
    if (player?.getPlayerResponse?.()?.videoDetails?.videoId !== videoId) return false;
    const video = player.querySelector('video');
    if (!video || video.readyState < 2) return false;
    const button = player.querySelector('.ytp-subtitles-button');
    const pressed = button?.getAttribute('aria-pressed');
    if (button && !button.disabled && button.getAttribute('aria-disabled') !== 'true' && (pressed === 'true' || pressed === 'false')) {
      if (pressed === 'true') button.click();
      return true;
    }
    const enabled = player.isSubtitlesOn?.();
    if (enabled === false) return true;
    if (enabled === true && typeof player.toggleSubtitles === 'function') {
      player.toggleSubtitles();
      return true;
    }
    const track = player.getOption?.('captions', 'track');
    if (enabled !== true && track && typeof track === 'object' && !track.languageCode) return true;
    if (track?.languageCode && typeof player.setOption === 'function') {
      player.setOption('captions', 'track', {});
      if (player.isSubtitlesOn?.() === true && typeof player.unloadModule === 'function') player.unloadModule('captions');
      return true;
    }
    return false;
  }
  window.addEventListener('message', event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'ytd-shorts-cc-off') return;
    const {videoId, requestId} = event.data;
    if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId) || typeof requestId !== 'number') return;
    let handled = false;
    try { handled = shortsCaptionsOff(videoId); } catch { /* retry when player is ready */ }
    window.postMessage({type:'ytd-shorts-cc-off-result', videoId, requestId, handled}, location.origin);
  });
  window.addEventListener('message', async event => {
    if (event.source !== window || event.origin !== location.origin || event.data?.type !== 'ytd-caption-request') return;
    const {videoId, requestId} = event.data;
    if (typeof videoId !== 'string' || !/^[\w-]{11}$/.test(videoId) || typeof requestId !== 'number') return;
    const result = await read(videoId).catch(() => null);
    const payload = result && event.data.knownKey === result.key ? { key: result.key, unchanged: true } : result;
    window.postMessage({type:'ytd-caption-response', videoId, requestId, result: payload}, location.origin);
  });
})();
