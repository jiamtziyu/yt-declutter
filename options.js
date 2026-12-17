// One list of switches. The content script and the popup both read it.
// `cls` is the class added to <html>; declutter.css hides things behind it.
// eslint-disable-next-line no-unused-vars
const OPTIONS = [
  { key: "home", cls: "ytd-no-home", label: "Home feed", on: true },
  { key: "shorts", cls: "ytd-no-shorts", label: "Shorts", on: true },
  { key: "sidebar", cls: "ytd-no-sidebar", label: "Sidebar recommendations", on: true },
  { key: "endcards", cls: "ytd-no-endcards", label: "End-of-video cards", on: true },
  { key: "comments", cls: "ytd-no-comments", label: "Comments", on: true },
  { key: "badge", cls: "ytd-no-badge", label: "Notification count", on: true },
  { key: "mixes", cls: "ytd-no-mixes", label: "Mixes", on: true },
  // No CSS for this one. content.js clicks the autoplay toggle off.
  { key: "autoplay", cls: null, label: "Turn autoplay off", on: true },
];
