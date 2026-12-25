// One list of switches. The content script and the popup both read it.
// `cls` is the class added to <html>; declutter.css acts on it.
// `cls: null` means content.js reads the setting directly.
// eslint-disable-next-line no-unused-vars
const OPTIONS = [
  // Noise
  { key: "home", cls: "ytd-no-home", label: "Hide Home feed", on: false },
  { key: "shorts", cls: "ytd-no-shorts", label: "Hide Shorts", on: true },
  { key: "sidebar", cls: "ytd-no-sidebar", label: "Hide sidebar recommendations", on: true },
  { key: "endcards", cls: "ytd-no-endcards", label: "Hide end-of-video cards", on: true },
  { key: "comments", cls: "ytd-no-comments", label: "Hide comments", on: false },
  { key: "cleanComments", cls: "ytd-clean-comments", label: "Watch: simplify comments", on: true },
  { key: "bell", cls: "ytd-no-bell", label: "Hide notification bell", on: true },
  { key: "create", cls: "ytd-no-create", label: "Hide Create button", on: true },
  { key: "mic", cls: "ytd-no-mic", label: "Hide voice search mic", on: true },
  { key: "mixes", cls: "ytd-no-mixes", label: "Hide mixes", on: true },
  { key: "speedControls", cls: null, label: "Playback speed shortcuts", on: true },
  { key: "autoplay", cls: null, label: "Turn autoplay off", on: true },

  // Calm Home: keeps the Home feed, lowers the volume
  { key: "calmChips", cls: "ytd-calm-chips", label: "Home: hide topic chips bar", on: true },
  { key: "calmAds", cls: "ytd-calm-ads", label: "Home: hide ad tiles", on: true },
  { key: "calmShelves", cls: "ytd-calm-shelves", label: "Home: hide news and post shelves", on: true },
  { key: "calmMeta", cls: "ytd-calm-meta", label: "Home: hide view counts and dates", on: false },
  { key: "calmCols", cls: "ytd-calm-cols", label: "Home: 3 videos per row", on: false },
  { key: "calmThumbs", cls: "ytd-calm-thumbs", label: "Home: gray thumbnails until hover", on: false },

  // Watch page, under the video
  { key: "watchAvatar", cls: "ytd-watch-no-avatar", label: "Watch: hide creator picture", on: true },
  { key: "watchLikes", cls: "ytd-watch-no-likecount", label: "Watch: hide like count", on: true },
  { key: "watchActions", cls: "ytd-watch-no-actions", label: "Watch: hide Share, Ask, Save, More", on: true },
  { key: "watchProducts", cls: "ytd-watch-no-products", label: "Watch: hide in-player product links", on: true },
  { key: "watchBelow", cls: null, label: "Watch: show chapters", on: true },
  { key: "watchSimplify", cls: "ytd-watch-simplify", label: "Watch: simplify below the video", on: null },
  { key: "watchCaptions", cls: null, label: "Watch: turn subtitles on by default", on: true },
  { key: "watchWholeCaptions", cls: null, label: "Watch: show complete subtitle lines when available", on: true },
  { key: "watchCaptionStyle", cls: "ytd-watch-caption-style", label: "Watch: centered subtitles with outline", on: true },
  { key: "watchSmallCaptions", cls: "ytd-watch-small-captions", label: "Watch: smaller subtitles", on: true },
  { key: "ambient", cls: "ytd-ambient-on", label: "Watch: ambient glow around the video", on: true },

  // Netflix-style rows on Home, Search, Subscriptions and a channel's Videos tab
  { key: "rows", cls: null, label: "Netflix-style rows on Home, Search, Subscriptions, Channel videos", on: true },
  { key: "rowsSound", cls: null, label: "Rows: play the preview with sound", on: true },

  // Search results
  { key: "searchLean", cls: "ytd-search-lean", label: "Search: hide chips bar, badges, chapters strip and ⋮ menu", on: true },
];

// Shared slider ranges and defaults for the popup and watch page.
const AMBIENT_SLIDERS = {
  ambientBlur: { label: "Blur", min: 0, max: 60, value: 8, unit: "px" },
  ambientExtension: { label: "Extension", min: 0, max: 64, value: 16, unit: "px" },
  ambientOpacity: { label: "Opacity", min: 0, max: 100, value: 85, unit: "%" },
};
function rangeSliderValue(config, value) {
  const number = Number(value);
  const step = config.step || 1;
  return value != null && Number.isFinite(number)
    ? Math.min(config.max, Math.max(config.min, config.min + Math.round((number - config.min) / step) * step)) : config.value;
}
function ambientSliderValue(key, value) {
  return rangeSliderValue(AMBIENT_SLIDERS[key], value);
}
const AMBIENT_DEFAULTS = Object.fromEntries(Object.entries(AMBIENT_SLIDERS).map(([key, config]) => [key, config.value]));

// Normal video caption position, shared by the popup and player.
const CAPTION_POSITION_SLIDERS = {
  captionPosition: { label: "Distance from bottom", min: 0, max: 40, value: 5, unit: "%" },
};
const CAPTION_POSITION_DEFAULTS = Object.fromEntries(Object.entries(CAPTION_POSITION_SLIDERS).map(([key, config]) => [key, config.value]));
