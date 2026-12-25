// Netflix-style rows on Home, Search, Subscriptions and a channel's Videos tab.
// YouTube's own list stays on the page, hidden off-screen, so it keeps loading
// results and keeps its own hover preview. We read its tiles and draw:
// The featured carousel and selected row card share one native preview.
// Uses `settings` from content.js. content.js calls syncRows().

const NF_PER_ROW = 20; // minimum tiles per displayed row when enough videos exist
const NF_HOME_MIN_ROW = 8; // topic categories can start with eight recommendations
const NF_HOME_MAX = 65; // five featured videos and up to three category rows
const NF_TICK_MS = 700; // how often to look for new tiles
const NF_FOCUS_MS = 2000; // rest this long on a tile before requesting playback
const NF_PREVIEW_LIMIT_MS = 30000; // maximum cumulative preview time per selection
const NF_EMBED_CHECK_MS = 12000;
const NF_PREVIEW_CHECK_MS = 8000; // give up on a preview that never plays (the first one can be slow)
const NF_HERO_SHARE = 0.58; // the banner's share of the first screen; the first row gets the rest
const NF_MORE_PX = 700; // load more when the last row is this close to the screen bottom

let nf = null; // state while mounted, otherwise null

/* ---------- Pages ---------- */

// Each page: where YouTube's list is, which tiles count, and how rows are named.
const NF_PAGES = {
  home: {
    match: () => location.pathname === "/",
    source: 'ytd-browse[page-subtype="home"]:not([hidden]) ytd-rich-grid-renderer',
    tiles: "ytd-rich-item-renderer",
    max: NF_HOME_MAX,
  },
  search: {
    match: () => location.pathname === "/results",
    source: "ytd-search:not([hidden]) #primary ytd-section-list-renderer",
    sourceFallback: "ytd-search:not([hidden]) ytd-section-list-renderer",
    tiles: "ytd-video-renderer",
    rowName: () => "Results",
  },
  subs: {
    match: () => location.pathname === "/feed/subscriptions",
    source: 'ytd-browse[page-subtype="subscriptions"]:not([hidden]) ytd-rich-grid-renderer',
    sourceFallback: 'ytd-browse[page-subtype="subscriptions"]:not([hidden]) ytd-section-list-renderer',
    tiles: "ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-video-renderer",
    byDay: true,
  },
  channel: {
    match: () => /^\/(@[^/]+|channel\/[^/]+|c\/[^/]+|user\/[^/]+)\/videos\/?$/.test(location.pathname),
    source: 'ytd-browse[page-subtype="channels"]:not([hidden]) ytd-rich-grid-renderer',
    tiles: "ytd-rich-item-renderer",
    rowName: (i) => (i === 0 ? "Latest uploads" : "Earlier uploads"),
  },
};

function nfPageKind() {
  if (!settings.rows) return null;
  if (location.pathname === "/" && settings.home) return null; // "Hide Home feed" wins
  return Object.keys(NF_PAGES).find((k) => NF_PAGES[k].match()) || null;
}

/* ---------- Reading YouTube's tiles ---------- */

const NF_RE_VIEWS = /^(no|[\d.,]+\s*[KMB]?)\s+views?$/i;
const NF_RE_AGE = /\bago$|^streamed|^premiered|^just now$/i;
const NF_RE_WATCHING = /\bwatching$/i;
const NF_RE_COUNT = /^[\d.,]+\s*(k|m|b|bn)?$/i;
const NF_RE_DUR = /^\d{1,2}:\d{2}(:\d{2})?$/;
const NF_RE_BADGE = /^(•|new|live|mix|sponsored|ad|verified|shorts?|4k|hd|cc|\d+\s*(of|\/)\s*\d+)$/i;

function nfLeafTexts(tile) {
  const out = [];
  const w = document.createTreeWalker(tile, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const t = w.currentNode.nodeValue.replace(/\s+/g, " ").trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

// Class names change often, so read the tile by what the text looks like.
function nfReadTile(tile) {
  const leaves = nfLeafTexts(tile);
  const rest = leaves.filter(
    (t) => !NF_RE_DUR.test(t) && !NF_RE_AGE.test(t) && !NF_RE_BADGE.test(t) && !NF_RE_WATCHING.test(t) && !NF_RE_COUNT.test(t)
  );
  const titleEl = tile.querySelector("#video-title, h3[title], a.yt-lockup-metadata-view-model__title, h3 a, h3");
  let title = (titleEl?.getAttribute("title") || titleEl?.textContent || "").replace(/\s+/g, " ").trim();
  if (!title) title = rest.filter((t) => !NF_RE_VIEWS.test(t)).sort((x, y) => y.length - x.length)[0] || "";
  const desc = (tile.querySelector('[class*="metadata-snippet-text"], #description-text')?.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
  // "70K views", or just "65k" in YouTube's newer layouts.
  const short = leaves.find((t) => NF_RE_COUNT.test(t));
  const views = leaves.find((t) => NF_RE_VIEWS.test(t)) || (short ? `${short} views` : "");
  // The channel name sits just after the title in reading order.
  const after = rest.slice(rest.findIndex((t) => title.startsWith(t) || t === title) + 1);
  const pick = (list) => list.find((t) => t !== title && t !== desc && !NF_RE_VIEWS.test(t) && t.length < 60);
  const channel =
    (tile.querySelector("ytd-channel-name a, #channel-name a")?.textContent || "").trim() || pick(after) || pick(rest) || "";
  const duration = leaves.find((t) => NF_RE_DUR.test(t)) || (leaves.some((t) => /^live$/i.test(t)) ? "LIVE" : "");
  const age = leaves.find((t) => NF_RE_AGE.test(t)) || "";
  const topic = tile.getAttribute("data-topic") || tile.querySelector("[data-topic]")?.getAttribute("data-topic") || "";
  const progressBar = tile.querySelector(
    "ytd-thumbnail-overlay-resume-playback-renderer #progress, [class*='WatchedProgressBarSegment'], [class*='watched-progress-bar-segment']"
  );
  let progress = null;
  if (progressBar) {
    const width = progressBar.style.width;
    if (width.endsWith("%")) progress = parseFloat(width);
    else if (progressBar.hasAttribute("aria-valuenow")) progress = Number(progressBar.getAttribute("aria-valuenow"));
    else {
      const total = progressBar.parentElement?.getBoundingClientRect().width;
      if (total) progress = 100 * progressBar.getBoundingClientRect().width / total;
    }
  }
  const live = duration === "LIVE" || leaves.some((t) => NF_RE_WATCHING.test(t));
  const fresh = leaves.some((t) => /^new$/i.test(t));
  return { title, channel, views, duration, age, desc, topic, progress, live, fresh };
}

// Subscriptions: one row per day, from YouTube's own "3 hours ago" text.
function nfDayRow(age) {
  // YouTube writes both "3 hours ago" and "3 hr ago".
  const m = age.match(/(\d+)\s*(s|sec|second|m|min|minute|h|hr|hour|d|day|w|wk|week|mo|month|y|yr|year)s?\b/i);
  if (!m) return { key: 9, name: "Older" };
  const n = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (/^(s|sec|second|m|min|minute|h|hr|hour)$/.test(unit)) return { key: 0, name: "Today" };
  const day = /^(d|day)$/.test(unit);
  if (day && n === 1) return { key: 1, name: "Yesterday" };
  if (day || (/^(w|wk|week)$/.test(unit) && n === 1)) return { key: 2, name: "This week" };
  return { key: 9, name: "Older" };
}

function nfFindSource() {
  const page = NF_PAGES[nf.kind];
  return document.querySelector(page.source) ||
    (page.sourceFallback ? document.querySelector(page.sourceFallback) : null);
}

// Preserve YouTube's primary search ranking. Do not flatten recommendation
// shelves, related-search sections, or secondary nested result lists into it.
function nfSearchResult(tile, source) {
  if (tile.closest("ytd-search-pyv-renderer, ytd-universal-watch-card-renderer, ytd-search-refinement-card-renderer, ytd-promoted-sparkles-web-renderer")) return false;
  if (tile.closest("ytd-section-list-renderer") !== source) return false;
  const section = tile.closest("ytd-item-section-renderer");
  if (!section) return true;
  const headers = section.querySelectorAll(
    ":scope > #header, :scope > ytd-item-section-header-renderer, :scope > #contents > ytd-item-section-header-renderer, :scope > #contents > yt-section-header-view-model"
  );
  const text = [...headers].map(header => header.textContent).join(" ");
  const marker = ["target-id", "section-identifier", "data-section"].map(name => section.getAttribute(name) || "").join(" ");
  const recommendations = /(?:people\s+(?:also\s+)?(?:watched|search(?:ed)?(?:\s+for)?)|for\s+you|related\s+(?:search(?:es)?|videos|to\s+(?:your\s+)?search)|searches\s+related\s+to|watch\s+again|previously\s+watched|recommended(?:\s+for\s+you)?|you\s+might\s+(?:also\s+)?like|from\s+your\s+subscriptions|suggested\s+videos)/i;
  return !recommendations.test(text) && !/(?:related[-_ ]search|recommended|for[-_ ]you|people[-_ ]also)/i.test(marker);
}

// Mutations within a tile are processed directly. Structural changes to
// wrappers are scanned only within the added subtree or affected section.
function nfCollect() {
  const page = NF_PAGES[nf.kind];
  const src = nfFindSource();
  if (!src) return;
  if (nf.src !== src) {
    nf.sourceObserver?.disconnect();
    nf.src?.removeAttribute("ytd-nf-source");
    nf.src = src;
    nf.pendingTiles = new Set(src.querySelectorAll(page.tiles));
    const state = nf;
    nf.sourceObserver = new MutationObserver(records => {
      if (nf !== state) return;
      for (const record of records) {
        const target = record.target.nodeType === Node.ELEMENT_NODE ? record.target : record.target.parentElement;
        const tile = target?.closest(page.tiles);
        if (tile && src.contains(tile)) {
          // Style is relevant only for the watched-progress indicator.
          if (record.type !== "attributes" || record.attributeName !== "style" ||
              target.matches("#progress, [class*='WatchedProgressBarSegment'], [class*='watched-progress-bar-segment']")) {
            state.pendingTiles.add(tile);
          }
        }
        if (record.type === "childList") {
          for (const node of record.addedNodes) {
            if (node.nodeType !== Node.ELEMENT_NODE) continue;
            if (node.matches(page.tiles)) state.pendingTiles.add(node);
            for (const added of node.querySelectorAll(page.tiles)) state.pendingTiles.add(added);
          }
        }
        // A Search section heading may arrive after its tiles.
        if (state.kind === "search" && !tile && target?.closest("ytd-item-section-renderer")) {
          const section = target.closest("ytd-item-section-renderer");
          for (const entry of section.querySelectorAll(page.tiles)) state.pendingTiles.add(entry);
        }
      }
    });
    nf.sourceObserver.observe(src, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ["href", "title", "data-topic", "aria-valuenow", "style", "hidden"],
    });
  }
  if (!nf.pendingTiles.size) return;
  let changed = false;
  const pending = [...nf.pendingTiles];
  nf.pendingTiles.clear();
  for (const tile of pending) {
    if (!tile.isConnected || !src.contains(tile)) continue;
    // Skip ads, mixes, Shorts and side shelves such as "People also watched".
    if (tile.closest("ytd-shelf-renderer, ytd-reel-shelf-renderer, ytd-rich-shelf-renderer, ytd-horizontal-card-list-renderer")) continue;
    if (tile.querySelector("ytd-ad-slot-renderer, ytd-radio-renderer, ytd-compact-radio-renderer")) continue;
    if (nf.kind === "search" && !nfSearchResult(tile, src)) continue;
    const a = tile.querySelector('a[href^="/watch"]');
    if (!a) continue;
    const url = new URL(a.getAttribute("href"), location.origin);
    const id = url.searchParams.get("v");
    if (!id || url.searchParams.has("start_radio") || url.searchParams.has("list")) continue;

    const known = nf.byId.get(id) || nf.personalById?.get(id);
    const info = nfReadTile(tile);
    changed = true;
    if (known) {
      // Tiles fill in late. Keep the best text we have seen.
      known.tile = tile;
      known.anchor = a;
      for (const k of Object.keys(info)) known[k] = known[k] || info[k];
      if (info.progress !== null) known.progress = info.progress;
      if (info.views) known.views = info.views;
      if (info.age) known.age = info.age;
      known.live = info.live;
      if (!nf.byId.has(id)) nf.byId.set(id, known);
      if (nf.previewIntent === known && !nf.previewing) nfQueuePreview(known);
      continue;
    }
    if (page.max && nf.items.length >= page.max) {
      nf.capped = true;
      continue;
    }
    const item = { id, tile, anchor: a, ...info };
    nf.byId.set(id, item);
    nf.items.push(item);
  }
  if (nf.items.length && !src.hasAttribute("ytd-nf-source")) src.setAttribute("ytd-nf-source", "");
  if (!nf.items.length && src.hasAttribute("ytd-nf-source")) src.removeAttribute("ytd-nf-source");
  if (page.max && nf.items.length >= page.max) nf.capped = true;
  if (changed) nf.renderDirty = true;
}

/* ---------- Drawing ---------- */

function nfEl(tag, cls, text) {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text) el.textContent = text;
  return el;
}

function nfImg(item, lazy = false) {
  const img = new Image();
  img.alt = "";
  img.decoding = "async";
  img.loading = lazy ? "lazy" : "eager";

  const original = item.tile?.querySelector("ytd-thumbnail img, yt-thumbnail-view-model img, a[href^='/watch'] img");
  const nativeUrl = original?.currentSrc || original?.getAttribute("src");
  const nativeThumbnail = nativeUrl && nativeUrl.includes(`/${item.id}/`) ? nativeUrl : null;
  const base = `https://i.ytimg.com/vi/${item.id}/`;
  const candidates = [...new Set([
    item.thumbnailUrl,
    base + "hq720.jpg",
    nativeThumbnail,
    base + "sddefault.jpg",
    base + "hqdefault.jpg",
    base + "mqdefault.jpg",
  ].filter(Boolean))];
  let index = 0;
  function next() {
    if (index >= candidates.length) {
      // Leave the title on our neutral thumbnail background if the video is unavailable.
      img.onload = img.onerror = null;
      img.removeAttribute("src");
      img.style.visibility = "hidden";
      return;
    }
    img.src = candidates[index++];
  }
  img.onload = () => {
    // YouTube can send a decoded 120x90 grey placeholder for missing large images.
    // Such a response is not a usable thumbnail, even if the load event fires.
    if (img.naturalWidth < 300) next();
    else {
      item.thumbnailUrl = img.currentSrc || img.src;
      img.onload = img.onerror = null;
    }
  };
  img.onerror = next;
  next();
  return img;
}

function nfRow(key, name) {
  let row = nf.rows.get(key);
  if (row) return row;
  const el = nfEl("section", "ytd-nf-row");
  el.append(nfEl("h2", "ytd-nf-row-name", name));
  const wrap = nfEl("div", "ytd-nf-wrap");
  const strip = nfEl("div", "ytd-nf-strip");
  const prev = nfEl("button", "ytd-nf-arrow ytd-nf-prev", "‹");
  const next = nfEl("button", "ytd-nf-arrow ytd-nf-next", "›");
  prev.type = next.type = "button";
  prev.setAttribute("aria-label", "Scroll left");
  next.setAttribute("aria-label", "Scroll right");
  prev.addEventListener("click", () => strip.scrollBy({ left: -strip.clientWidth * 0.8, behavior: "smooth" }));
  next.addEventListener("click", () => strip.scrollBy({ left: strip.clientWidth * 0.8, behavior: "smooth" }));
  wrap.append(prev, strip, next);
  const details = nfEl("div", "ytd-nf-details");
  details.append(nfEl("div", "ytd-nf-detail-title"), nfEl("div", "ytd-nf-detail-meta"), nfEl("div", "ytd-nf-detail-desc"));
  el.append(wrap, details);
  // Keep rows in key order (Subscriptions can add "Today" after "Older" has started).
  const after = [...nf.rows.entries()].filter(([k]) => k > key).sort((x, y) => x[0] - y[0])[0];
  if (after) nf.box.insertBefore(el, after[1].el);
  else nf.box.insertBefore(el, nf.endEl);
  row = { key, name, el, strip, details, prev, next, last: null, items: [] };
  strip.addEventListener("scroll", () => nfUpdateRowArrows(row), { passive: true });
  nf.rows.set(key, row);
  return row;
}

function nfUpdateRowArrows(row) {
  row.prev.disabled = row.strip.scrollLeft < 2;
  row.next.disabled = row.strip.scrollLeft + row.strip.clientWidth >= row.strip.scrollWidth - 2;
}

function nfTile(item) {
  const el = nfEl("a", "ytd-nf-tile");
  el.href = `/watch?v=${encodeURIComponent(item.id)}`;
  el.tabIndex = 0;
  const thumb = nfEl("div", "ytd-nf-thumb");
  const img = nfImg(item, true);
  const region = nfEl("div", "ytd-nf-badge-region");
  const badge = nfEl("div", "ytd-nf-badge");
  badge.hidden = true;
  const primary = nfEl("span", "ytd-nf-badge-primary");
  primary.append(nfEl("span", "ytd-nf-badge-full"), nfEl("span", "ytd-nf-badge-short"));
  const topic = nfEl("span", "ytd-nf-badge-topic");
  topic.append(nfEl("span", "ytd-nf-badge-full"), nfEl("span", "ytd-nf-badge-short"));
  badge.append(primary, topic);
  region.append(badge);
  const progress = nfEl("div", "ytd-nf-progress");
  progress.hidden = true;
  progress.setAttribute("aria-hidden", "true");
  progress.append(nfEl("div", "ytd-nf-progress-fill"));
  thumb.append(img, region, progress);
  // Unselected cards display only the title over their thumbnail.
  const text = nfEl("div", "ytd-nf-text");
  text.append(nfEl("div", "ytd-nf-title"));
  el.append(thumb, text);

  el.setAttribute("role", "link");
  el.tabIndex = -1;
  el.addEventListener("focus", () => {
    if (nf.active !== item || nf.zone !== "row") nfSelect(item);
  });
  // Preserve native context menus, middle-click and modifier-click. Only an
  // ordinary left click participates in the select-then-open interaction.
  el.addEventListener("mousedown", e => {
    if (e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) e.preventDefault();
  });
  el.addEventListener("click", e => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (nf.active === item && nf.zone === "row") nfOpen(item);
    else nfSelect(item);
  });
  item.el = el;
  nfFill(item);
  return el;
}

function nfSetText(root, sel, text) {
  const n = root.querySelector(sel);
  if (n && n.textContent !== text) n.textContent = text;
}

// Put the latest text into a tile, and into the banner if it shows this item.
function nfFill(item) {
  if (item.el) {
    nfSetText(item.el, ".ytd-nf-title", item.title || "");
    nfSetBadge(item.el, item);
    const progress = item.el.querySelector(".ytd-nf-progress");
    const watched = typeof pcProgress === "function" ? pcProgress(item.id, item.progress) : item.progress;
    const amount = Number(watched);
    const valid = watched != null && Number.isFinite(amount) && amount > 0;
    progress.hidden = !valid;
    if (valid) progress.firstElementChild.style.width = `${Math.min(100, Math.max(0, amount))}%`;
  }
  if (nf.hero === item) nfFillHero();
  if (nf.active === item && nf.zone === "row") nfFillDetails(item);
  if (item.el && item.el.getAttribute("aria-label") !== (item.title || "Video"))
    item.el.setAttribute("aria-label", item.title || "Video");
}

// Only use a topic when it is associated with the video itself. Home's chip
// bar lists filters, not membership. Keep the fallback local and predictable.
const NF_TOPICS = [
  ["Technology & AI", /\b(ai|llm|chatgpt|coding|software|tech|technology|iphone|android|computer|robot|programming|openai|developer)\b/i],
  ["Business & Finance", /\b(stock|stocks|investing|finance|business|economy|money|trading|startup|market|bitcoin)\b/i],
  ["Gaming", /\b(gaming|gameplay|minecraft|roblox|playstation|xbox|game review)\b/i],
  ["Learning & Science", /\b(learn|learning|science|history|math|physics|tutorial|explained|education|lesson|course)\b/i],
  ["Entertainment & Culture", /\b(movie|film|music|song|comedy|celebrity|trailer|interview|culture|concert)\b/i],
  ["Lifestyle & Travel", /\b(travel|food|fitness|workout|cooking|recipe|vlog|health|fashion|home tour)\b/i],
];
function nfAgeHours(age = "") {
  if (/^just now$/i.test(age)) return 0;
  const m = age.match(/(\d+)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h|days?|d|weeks?|wks?|w|months?|mos?|mo|years?|yrs?|y)\b/i);
  if (!m) return null;
  const unit = m[2].toLowerCase();
  let multiplier;
  if (/^(s|sec|second)/.test(unit)) multiplier = 1 / 3600;
  else if (/^(m|min|minute)$/.test(unit.replace(/s$/, ""))) multiplier = 1 / 60;
  else if (/^(h|hr|hour)/.test(unit)) multiplier = 1;
  else if (/^(d|day)/.test(unit)) multiplier = 24;
  else if (/^(w|wk|week)/.test(unit)) multiplier = 168;
  else if (/^(mo|month)/.test(unit)) multiplier = 730;
  else multiplier = 8760;
  return Number(m[1]) * multiplier;
}

function nfViewCount(views = "") {
  if (/^no views?$/i.test(views)) return 0;
  const m = views.replace(/,/g, "").match(/^([\d.]+)\s*([kmb])?\s*(?:views?)?$/i);
  if (!m) return null;
  const multiplier = { k: 1000, m: 1e6, b: 1e9 }[m[2]?.toLowerCase()] || 1;
  return Number(m[1]) * multiplier;
}

function nfDurationSeconds(duration = "") {
  if (!NF_RE_DUR.test(duration)) return null;
  return duration.split(":").reduce((n, part) => n * 60 + Number(part), 0);
}

// Status and recent-upload badges take precedence over popularity.
function nfIsContinueWatching(progress) {
  return typeof progress === "number" && Number.isFinite(progress) && progress >= 5 && progress < 90;
}

function nfPriorityBadge(item) {
  if (item.live || item.duration === "LIVE") return ["Live", "Currently live"];
  const watched = typeof pcProgress === "function" ? pcProgress(item.id, item.progress) : item.progress;
  if (nfIsContinueWatching(watched)) return ["Continue Watching", "Partially watched"];
  const age = nfAgeHours(item.age);
  const views = nfViewCount(item.views);
  if (nf?.kind !== "subs" && (item.fresh || (age !== null && age <= 24))) return ["Just Added", "Uploaded within the past day"];
  // This is an estimate of average views per day, not an official rank.
  if (age !== null && age <= 168 && views !== null && views / Math.max(1, age / 24) >= 20000) {
    return ["Rising Fast", "Estimated average of at least 20,000 views per day since upload"];
  }
  return null;
}

function nfPopularNowIds(items) {
  const eligible = items.filter(item => {
    const age = nfAgeHours(item.age);
    const views = nfViewCount(item.views);
    return age !== null && age <= 30 * 24 && views !== null && views >= 500000 && !nfPriorityBadge(item);
  });
  eligible.sort((a, b) => nfViewCount(b.views) - nfViewCount(a.views) || nfAgeHours(a.age) - nfAgeHours(b.age));
  return new Set(eligible.slice(0, 6).map(item => item.id));
}

function nfDiscoveryBadge(item) {
  const priority = nfPriorityBadge(item);
  if (nf?.kind === "home" && item.row?.key === -3 && priority?.[0] === "Continue Watching") return ["", ""];
  if (nf?.kind === "home" && nfRowIncludesTopic(item.row, "Recently uploaded") && priority?.[0] === "Just Added") return ["", ""];
  return priority || (nf?.popularNowIds?.has(item.id)
    ? ["Popular Now", "Among the six most-viewed qualifying cards: 500,000+ views within 30 days"]
    : ["", ""]);
}

function nfBadgeTopic(item) {
  const labels = {
    "Technology & AI": "Technology",
    "Business & Finance": "Business",
    "Gaming": "Gaming",
    "Learning & Science": "Science",
    "Entertainment & Culture": "Entertainment",
    "Lifestyle & Travel": "Lifestyle",
  };
  const nativeTopic = item.topic?.trim();
  if (nativeTopic && nativeTopic.toLowerCase() !== "all") return labels[nativeTopic] || nativeTopic;
  const words = [item.title, item.channel, item.desc].join(" ");
  const match = NF_TOPICS.find(([, pattern]) => pattern.test(words));
  return match ? labels[match[0]] : "";
}

function nfCompactTopic(topic) {
  const short = {
    Technology: "Tech", Entertainment: "Media", Business: "Biz",
    Lifestyle: "Life", Science: "Science", Gaming: "Gaming",
  };
  return short[topic] || (topic.length <= 8 ? topic : "");
}

function nfRowIncludesTopic(row, topic) {
  if (!row?.name || !topic) return false;
  const normalize = text => text.toLowerCase().replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
  const category = normalize(topic);
  return !!category && (` ${normalize(row.name)} `).includes(` ${category} `);
}

function nfSetBadge(root, item) {
  const badge = root.querySelector(".ytd-nf-badge");
  if (!badge) return;
  const [label, reason] = nfDiscoveryBadge(item);
  const category = label ? nfBadgeTopic(item) : "";
  const topic = nfRowIncludesTopic(item.row, category) ? "" : category;
  const compactTopic = nfCompactTopic(topic);
  if (badge.hidden !== !label) badge.hidden = !label;
  if (badge.dataset.longPrimary !== String(label === "Continue Watching")) badge.dataset.longPrimary = String(label === "Continue Watching");
  nfSetText(badge, ".ytd-nf-badge-primary .ytd-nf-badge-full", label);
  nfSetText(badge, ".ytd-nf-badge-primary .ytd-nf-badge-short", label === "Continue Watching" ? "Continue" : label === "Popular Now" ? "Popular" : label === "Rising Fast" ? "Rising" : label === "Just Added" ? "New" : label);
  nfSetText(badge, ".ytd-nf-badge-topic .ytd-nf-badge-full", topic);
  nfSetText(badge, ".ytd-nf-badge-topic .ytd-nf-badge-short", compactTopic);
  const topicEl = badge.querySelector(".ytd-nf-badge-topic");
  if (topicEl.hidden !== !topic) topicEl.hidden = !topic;
  if (topicEl.dataset.noCompact !== String(!compactTopic)) topicEl.dataset.noCompact = String(!compactTopic);
  const title = [reason, topic].filter(Boolean).join(" · ");
  if (badge.title !== title) badge.title = title;
}

function nfAppend(row, items) {
  for (const item of items) {
    item.row = row;
    row.items.push(item);
    row.strip.append(nfTile(item));
  }
  nfUpdateRowArrows(row);
}

function nfRenameRow(row, name) {
  row.name = name;
  nfSetText(row.el, ".ytd-nf-row-name", name);
}

// Read the initial data from the signed-in page without navigating away.
function nfInitialData(html) {
  const match = /(?:var\s+ytInitialData|window\["ytInitialData"\]|ytInitialData)\s*=\s*/.exec(html);
  if (!match) return null;
  const start = html.indexOf("{", match.index + match[0].length);
  if (start < 0) return null;
  let depth = 0, quoted = false, escaped = false;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "{") depth++;
    else if (c === "}" && --depth === 0) return JSON.parse(html.slice(start, i + 1));
  }
  return null;
}

function nfDataText(value) {
  return value?.simpleText || value?.content || value?.runs?.map(run => run.text || "").join("") || "";
}

function nfPersonalItems(data) {
  const items = new Map();
  const visit = node => {
    if (!node || typeof node !== "object" || items.size >= 80) return;
    for (const key of ["videoRenderer", "gridVideoRenderer", "playlistVideoRenderer", "lockupViewModel"]) {
      const video = node[key];
      if (!video || video.isPlayable === false || video.navigationEndpoint?.reelWatchEndpoint) continue;
      const id = video.videoId || (video.contentType === "LOCKUP_CONTENT_TYPE_VIDEO" ? video.contentId : "");
      const meta = video.metadata?.lockupMetadataViewModel;
      const title = nfDataText(video.title || meta?.title);
      if (!id || !/^[\w-]{11}$/.test(id) || !title || items.has(id)) continue;
      const details = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
      const texts = details.flatMap(row => (row.metadataParts || []).map(part => nfDataText(part.text)));
      const overlay = (video.thumbnailOverlays || []).find(entry => entry.thumbnailOverlayResumePlaybackRenderer)?.thumbnailOverlayResumePlaybackRenderer;
      // The newer lockup renderer stores the same percentage on its thumbnail.
      let watched = overlay?.percentDurationWatched;
      if (watched == null && video.contentImage) {
        const findProgress = value => {
          if (!value || typeof value !== "object") return undefined;
          const bar = value.thumbnailOverlayProgressBarViewModel || value.thumbnailProgressBarViewModel;
          if (bar) return bar.startPercent ?? bar.percentDurationWatched;
          for (const child of Object.values(value)) {
            const found = findProgress(child);
            if (found != null) return found;
          }
        };
        watched = findProgress(video.contentImage);
      }
      const progress = watched == null ? NaN : Number(watched);
      items.set(id, { id, title, channel: nfDataText(video.ownerText || video.shortBylineText) || texts[0] || "",
        views: nfDataText(video.viewCountText || video.shortViewCountText) || texts.find(t => NF_RE_VIEWS.test(t)) || "",
        age: nfDataText(video.publishedTimeText) || texts.find(t => NF_RE_AGE.test(t)) || "",
        duration: nfDataText(video.lengthText), desc: "", topic: "", live: false,
        progress: Number.isFinite(progress) ? progress : null });
    }
    for (const value of Object.values(node)) visit(value);
  };
  const tabs = data?.contents?.twoColumnBrowseResultsRenderer?.tabs;
  const selected = tabs?.find(tab => tab.tabRenderer?.selected)?.tabRenderer?.content;
  visit(selected || data?.contents);
  return [...items.values()];
}

async function nfLoadPersonal(state) {
  state.personalLoading = true;
  state.personalById = new Map();
  const controller = new AbortController();
  state.personalAbort = controller;
  const timeout = setTimeout(() => controller.abort(), 6000);
  const sources = [[-3, "Continue Watching", "/feed/history"], [-1, "Latest from Subscriptions", "/feed/subscriptions"]];
  try {
    state.personalLists = await Promise.all(sources.map(async ([key, name, path]) => {
      try {
        const response = await fetch(path, { credentials: "same-origin", signal: controller.signal });
        if (!response.ok) return { key, name, items: [] };
        return { key, name, items: nfPersonalItems(nfInitialData(await response.text())) };
      } catch { return { key, name, items: [] }; }
    }));
  } finally {
    clearTimeout(timeout);
    if (nf === state) { state.personalLoading = false; state.renderDirty = true; }
  }
}

function nfRenderPersonal(featured) {
  if (nf.personalRendered) return;
  nf.personalRendered = true;
  const used = new Set(featured.map(item => item.id));
  nf.personalById ||= new Map();
  const lists = nf.personalLists || [];
  const history = lists.find(list => list.key === -3);
  const historyItems = history?.items || [];
  // Also recognise partial progress on Home itself if History is unavailable.
  const knownHistory = new Set(historyItems.map(item => item.id));
  const nativeHistory = nf.items.filter(item => !knownHistory.has(item.id));
  const continueItems = [...historyItems, ...nativeHistory];
  if (typeof pcEntries !== "undefined") {
    continueItems.sort((a, b) => {
      const recent = item => { const entry = pcEntries.get(item.id); return pcValid(entry) ? entry.updated : 0; };
      return recent(b) - recent(a);
    });
  }
  for (const list of [{ key: -3, name: "Continue Watching", items: continueItems }, ...lists.filter(list => list.key !== -3)]) {
    const items = [];
    for (const entry of list.items) {
      if (used.has(entry.id)) continue;
      const native = nf.byId.get(entry.id);
      const item = native || entry;
      if (entry.progress != null && (list.key === -3 || item.progress == null)) item.progress = entry.progress;
      const progress = typeof pcProgress === "function" ? pcProgress(item.id, item.progress) : item.progress;
      if (list.key === -3 && !nfIsContinueWatching(progress)) continue;
      used.add(item.id);
      nf.personalById.set(item.id, item);
      nf.byId.set(item.id, item);
      items.push(item);
      if (items.length >= NF_PER_ROW) break;
    }
    if (items.length) nfAppend(nfRow(list.key, list.name), items);
  }
}

function nfRenderPending(featured) {
  const page = NF_PAGES[nf.kind];
  let pending = nf.items.slice(featured.length).filter(item => !item.el);
  if (!pending.length && (nf.kind !== "home" || nf.personalRendered)) return;
  const elapsed = Date.now() - nf.lastItemsAt;
  const complete = nf.capped || elapsed >= 4200;

  if (nf.kind === "home") {
    // Gather a batch before creating rows. Existing rows stay mounted so
    // focus, playback and remembered positions survive subsequent loads.
    if (!complete || nf.personalLoading) return;
    nfRenderPersonal(featured);
    pending = pending.filter(item => !item.el);
    if (!pending.length) return;
    const topicFor = item => {
      const native = item.topic?.trim();
      if (native && native.toLowerCase() !== "all") return native;
      const words = [item.title, item.channel, item.desc].join(" ");
      return NF_TOPICS.find(([, pattern]) => pattern.test(words))?.[0] || "";
    };
    const minimum = nf.kind === "home" ? NF_HOME_MIN_ROW : NF_PER_ROW;
    const existingRows = [...nf.rows.values()].filter(row => row.key >= 0);
    const unmatched = [];
    for (const item of pending) {
      const topic = topicFor(item);
      const row = topic && existingRows.find(candidate => candidate.topics?.has(topic));
      if (row) nfAppend(row, [item]);
      else unmatched.push(item);
    }
    if (!unmatched.length) return;

    const buckets = new Map();
    for (const item of unmatched) {
      const topic = topicFor(item);
      if (!buckets.has(topic)) buckets.set(topic, []);
      buckets.get(topic).push(item);
    }
    const groups = [];
    for (const [topic, items] of buckets) {
      if (topic && items.length >= minimum) {
        groups.push({ topics: [topic], items });
        buckets.delete(topic);
      }
    }
    const related = [
      ["Technology & AI", "Learning & Science"],
      ["Business & Finance", "Technology & AI"],
      ["Entertainment & Culture", "Gaming"],
      ["Lifestyle & Travel", "Entertainment & Culture"],
    ];
    for (const pair of related) {
      const topics = pair.filter(topic => buckets.has(topic));
      if (topics.length < 2) continue;
      const items = topics.flatMap(topic => buckets.get(topic));
      if (items.length < minimum) continue;
      groups.push({ topics, items });
      for (const topic of topics) buckets.delete(topic);
    }
    let remaining = [...buckets.values()].flat();
    const behaviorGroups = [
      ["Recently uploaded", item => { const age = nfAgeHours(item.age); return age !== null && age <= 168; }],
      ["Quick watches", item => { const duration = nfDurationSeconds(item.duration); return duration !== null && duration < 600; }],
      ["Deep dives", item => { const duration = nfDurationSeconds(item.duration); return duration !== null && duration >= 1800; }],
    ];
    for (const [name, matches] of behaviorGroups) {
      const matchesInFeed = remaining.filter(matches);
      if (matchesInFeed.length < minimum) continue;
      const existing = existingRows.find(row => row.name === name);
      if (existing) nfAppend(existing, matchesInFeed);
      else groups.push({ name, topics: [], items: matchesInFeed });
      const assigned = new Set(matchesInFeed);
      remaining = remaining.filter(item => !assigned.has(item));
    }
    const remainingTopics = [...new Set(remaining.map(topicFor).filter(Boolean))];
    if (remaining.length >= minimum || (!groups.length && !existingRows.length)) {
      groups.push({ topics: remainingTopics, items: remaining, mixed: remainingTopics.length !== 1 || buckets.has("") });
    } else if (remaining.length) {
      // Merge the short tail into a related row where possible and label it
      // honestly when the remaining topics differ.
      const row = existingRows.find(candidate => remainingTopics.some(topic => candidate.topics?.has(topic)));
      if (row) {
        nfAppend(row, remaining);
        for (const topic of remainingTopics) row.topics.add(topic);
        if (!row.name.endsWith(" & more")) nfRenameRow(row, row.name + " & more");
      } else if (groups.length) {
        groups.push({ name: "Other interests", topics: remainingTopics, items: remaining, mixed: true });
      } else {
        const last = existingRows[existingRows.length - 1];
        nfAppend(last, remaining);
        if (!last.name.endsWith(" & more")) nfRenameRow(last, last.name + " & more");
      }
    }
    for (const group of groups) {
      if (!group.items.length) continue;
      group.items.sort((a, b) => nf.items.indexOf(a) - nf.items.indexOf(b));
      let name = group.name || (group.topics.length === 1 ? group.topics[0]
        : group.topics.length === 2 ? group.topics.join(" & ") : "Other interests");
      if (group.mixed && name !== "Other interests") name += " & more";
      const row = nfRow(nf.rows.size, name);
      row.topics = new Set(group.topics);
      nfAppend(row, group.items);
    }
    return;
  }

  if (nf.kind === "subs") {
    for (const item of pending) {
      const { key, name } = nfDayRow(item.age);
      nfAppend(nfRow(key, name), [item]);
    }
    return;
  }

  const rows = [...nf.rows.values()];
  if (nf.kind !== "subs" && pending.length < NF_PER_ROW && !complete && rows.length &&
      !rows.some(row => row.items.length < NF_PER_ROW)) return;
  // A genuinely short source may initially have fewer than ten results.
  // Fill that existing row before opening another as more results arrive.
  const short = rows.find(row => row.items.length < NF_PER_ROW);
  if (short) {
    const count = Math.min(pending.length, NF_PER_ROW - short.items.length);
    nfAppend(short, pending.slice(0, count));
    pending = pending.slice(count);
    if (!pending.length) return;
  }
  if (nf.kind !== "subs" && pending.length < NF_PER_ROW && rows.length && !complete) return;
  if (pending.length < NF_PER_ROW && rows.length) {
    const row = rows[rows.length - 1];
    nfAppend(row, pending);
    return;
  }

  for (let i = 0; i < pending.length; i += NF_PER_ROW) {
    const tail = pending.length - i;
    const count = tail < NF_PER_ROW * 2 ? tail : NF_PER_ROW;
    const row = nfRow(nf.rows.size, page.rowName(nf.rows.size));
    nfAppend(row, pending.slice(i, i + count));
    if (count === tail) break;
  }
}

function nfLabelSearchRows() {
  if (nf.kind !== "search") return;
  let offset = 0;
  for (const row of nf.rows.values()) {
    const start = offset + 1;
    offset += row.items.length;
    nfRenameRow(row, start === offset ? `Result ${start}` : `Results ${start}–${offset}`);
  }
}

function nfRender() {
  if (nf.items.length !== nf.lastRenderCount) {
    nf.lastRenderCount = nf.items.length;
    nf.lastItemsAt = Date.now();
  }
  const featured = nfFeatured();
  nf.popularNowIds = nfPopularNowIds(nf.items.slice(featured.length));
  for (const item of new Set([...nf.items, ...(nf.personalById?.values() || [])])) nfFill(item);
  if (featured.length) {
    nfUpdateDots();
    for (const item of featured) nfFetchDesc(item);
    if (!nf.hero) {
      nfSetHero(featured[0]);
      if (!nfEditable(document.activeElement)) nfSelectHero(0, false);
    }
  }
  nfRenderPending(featured);
  nfLabelSearchRows();
  if (!nf.heroEl && !nf.initialSelectionDone && !nfEditable(document.activeElement)) {
    const first = nf.rows.values().next().value?.items[0];
    if (first) nfSelect(first);
  }
  const loading = nf.kind === "home" && !nf.capped && nf.items.length > 0 &&
    nf.items.slice(featured.length).some(item => !item.el);
  nf.endEl.textContent = nf.capped ? "That's today's feed." : loading ? "Loading recommendations…" : "";
}

/* ---------- The banner ---------- */

function nfMakeHero() {
  const hero = nfEl("div", "ytd-nf-hero");
  const media = nfEl("a", "ytd-nf-hero-media");
  media.tabIndex = -1;
  media.setAttribute("aria-label", "Featured video");
  const info = nfEl("div", "ytd-nf-hero-info");
  info.append(
    nfEl("div", "ytd-nf-hero-title"),
    nfEl("div", "ytd-nf-hero-chan"),
    nfEl("div", "ytd-nf-hero-meta"),
    nfEl("div", "ytd-nf-hero-desc")
  );
  const play = nfEl("button", "ytd-nf-hero-play", "▶  Play");
  play.type = "button";
  info.append(play);
  const controls = nfEl("div", "ytd-nf-hero-controls");
  const dots = nfEl("div", "ytd-nf-dots");
  controls.append(dots);
  hero.tabIndex = -1;
  hero.setAttribute("aria-label", "Featured video");
  hero.append(media, info, controls);
  play.addEventListener("click", () => nf.hero && nfOpen(nf.hero));
  hero.addEventListener("click", (e) => {
    if (e.target.closest("button") || !nf.hero || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    if (e.target.closest(".ytd-nf-hero-media")) e.preventDefault();
    nfSelectHero(nf.heroIndex, false);
  });
  return hero;
}

function nfSetHero(item) {
  if (!nf || nf.hero === item) return;
  nf.hero = item;
  const media = nf.heroEl.querySelector(".ytd-nf-hero-media");
  const image = nfImg(item);
  media.href = `/watch?v=${encodeURIComponent(item.id)}`;
  media.setAttribute("aria-label", item.title || "Featured video");
  media.replaceChildren(image);
  image.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: nfReducedMotion() ? 0 : 350 });
  nfUpdateDots();
  nfFillHero();
  nfFetchDesc(item);
}

function nfFillHero() {
  const it = nf.hero;
  const h = nf.heroEl;
  nfSetText(h, ".ytd-nf-hero-title", it.title || "");
  nfSetText(h, ".ytd-nf-hero-chan", it.channel || "");
  nfSetText(h, ".ytd-nf-hero-meta", [it.duration, it.age, it.views].filter(Boolean).join(" · "));
  nfSetText(h, ".ytd-nf-hero-desc", it.desc || "");
}

// Cache descriptions across YouTube's in-page navigation.
const nfDescriptions = new Map();
const NF_DESCRIPTION_CACHE_MAX = 100;

// Search tiles carry a description line; other pages need it from the watch page.
async function nfFetchDesc(item) {
  if (!item.desc && nfDescriptions.has(item.id)) item.desc = nfDescriptions.get(item.id);
  if (item.desc && nf) nfFill(item);
  if (item.desc || item.descTried || Date.now() < (item.descRetryAt || 0)) return;
  item.descTried = true;
  try {
    const response = await fetch(`/watch?v=${encodeURIComponent(item.id)}`, {
      credentials: "same-origin",
      signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw new Error("Description unavailable");
    const html = await response.text();
    const raw = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/)?.[1];
    if (raw) item.desc = JSON.parse(`"${raw}"`).split("\n").find((l) => l.trim()) || "";
    if (!item.desc) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      item.desc = doc.querySelector('meta[name="description"]')?.content || "";
    }
    if (item.desc) {
      nfDescriptions.delete(item.id);
      nfDescriptions.set(item.id, item.desc);
      if (nfDescriptions.size > NF_DESCRIPTION_CACHE_MAX) nfDescriptions.delete(nfDescriptions.keys().next().value);
    }
    if (nf?.byId.get(item.id) === item || nf?.items.includes(item)) nfFill(item);
  } catch {
    item.descTried = false;
    item.descRetryAt = Date.now() + 15000;
  }
}

// Progress along a unit squircle: x^4 + y^4 = 1. The diagonal x-y advances
// uniformly from -1 to 1, and x^4 gives symmetric, monotonic easing with
// zero velocity at both ends. CSS receives samples of this same curve.
function nfSquircleEase(progress) {
  if (progress <= 0) return 0;
  if (progress >= 1) return 1;
  const diagonal = 2 * progress - 1;
  let low = Math.max(0, diagonal);
  let high = Math.min(1, 1 + diagonal);
  for (let i = 0; i < 20; i++) {
    const x = (low + high) / 2;
    const y = x - diagonal;
    if (x ** 4 + y ** 4 < 1) low = x;
    else high = x;
  }
  return ((low + high) / 2) ** 4;
}

function nfSquircleTiming() {
  const samples = Array.from({ length: 65 }, (_, i) =>
    nfSquircleEase(i / 64).toFixed(6));
  return `linear(${samples.join(", ")})`;
}

function nfReducedMotion() {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function nfFeatured() {
  return nf.kind === "home" ? nf.items.slice(0, 5) : [];
}

function nfUpdateDots() {
  const dots = nf.heroEl.querySelector(".ytd-nf-dots");
  const featured = nfFeatured();
  if (dots.children.length !== featured.length) {
    dots.replaceChildren(...featured.map((_, i) => {
      const dot = nfEl("button", "ytd-nf-dot");
      dot.type = "button";
      dot.setAttribute("aria-label", "Featured video " + (i + 1));
      dot.addEventListener("click", () => nfSelectHero(i));
      return dot;
    }));
  }
  [...dots.children].forEach((dot, i) => dot.setAttribute("aria-pressed", String(i === nf.heroIndex)));
}

// The menu sets the default and clears a temporary keyboard override.
function nfApplySoundSetting() {
  if (!nf) return;
  nf.sound = null;
  nfUpdatePreviewSound();
}

function nfToggleSound() {
  nf.sound = !(nf.sound ?? settings.rowsSound);
  nfUpdatePreviewSound();
}

function nfFillDetails(item) {
  const details = item.row.details;
  nfSetText(details, ".ytd-nf-detail-title", item.title || "");
  const narrow = nf.box.classList.contains("ytd-nf-narrow");
  const meta = narrow ? [item.duration, item.age, item.views, item.channel] : [item.channel, item.views, item.age, item.duration];
  nfSetText(details, ".ytd-nf-detail-meta", meta.filter(Boolean).join(" · "));
  nfSetText(details, ".ytd-nf-detail-desc", item.desc || "");
}

function nfCollapse() {
  nfClearPreviewIntent();
  cancelAnimationFrame(nf.alignFrame);
  nf.alignVertical = null;
  nfStopPreview();
  nf.active?.el?.classList.remove("ytd-nf-current");
  nf.active?.row?.el.classList.remove("ytd-nf-row-active");
  nf.heroEl?.classList.remove("ytd-nf-hero-active");
  nf.active = null;
}

function nfClearPreviewIntent() {
  if (!nf) return;
  clearTimeout(nf.focusTimer);
  nf.focusTimer = 0;
  nf.previewIntent = null;
  nf.resumeAt = null;
  nf.previewPlayedMs = 0;
  nf.preferEmbed = false;
  nf.previewUnavailable = false;
}

function nfQueuePreview(item, delay = NF_FOCUS_MS) {
  if (!nf || nf.active !== item || nf.previewIntent !== item ||
      nf.previewing || nf.focusTimer || nf.previewUnavailable || !nfPreviewGeometry(item)) return;
  const state = nf;
  nf.focusTimer = setTimeout(() => {
    if (nf !== state) return;
    nf.focusTimer = 0;
    if (nf.active === item && nf.previewIntent === item && nfPreviewGeometry(item)) nfStartPreview(item);
  }, delay);
}

function nfSchedule(item) {
  nfClearPreviewIntent();
  nf.previewIntent = item;
  nf.resumeAt = nfSavedPreviewTime(item);
  nfQueuePreview(item);
}

function nfSelectHero(index, scroll = true) {
  if (!nf.heroEl) return;
  const item = nfFeatured()[index];
  if (!item) return;
  if (nf.zone === "hero" && nf.active === item) return;
  nfCollapse();
  nf.zone = "hero";
  nf.heroIndex = index;
  nf.active = item;
  nfSetHero(item);
  nfUpdateDots();
  nf.heroEl.classList.add("ytd-nf-hero-active");
  nf.heroEl.focus({ preventScroll: true });
  if (scroll) nfAlign(item, nf.heroEl);
  nfSchedule(item);
}

// A previous row can still have a partially expanded details panel. Subtract
// that height before scrolling, so the destination is its final position.
function nfVerticalTarget(element) {
  const margin = parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
  let top = element.getBoundingClientRect().top + scrollY - margin;
  if (element.classList.contains("ytd-nf-row")) {
    for (const row of nf.box.querySelectorAll(".ytd-nf-row")) {
      if (row === element) break;
      const details = row.querySelector(".ytd-nf-details");
      if (!details) continue;
      top -= details.getBoundingClientRect().height;
      top -= parseFloat(getComputedStyle(details).marginTop) || 0;
    }
  }
  return Math.max(0, top);
}

function nfHorizontalTarget(item) {
  const strip = item.row.strip;
  const index = item.row.items.indexOf(item);
  const height = item.el.querySelector(".ytd-nf-thumb").getBoundingClientRect().height;
  const style = getComputedStyle(strip);
  const gap = parseFloat(style.columnGap) || 0;
  const paddingLeft = parseFloat(style.paddingLeft) || 0;
  const paddingRight = parseFloat(style.paddingRight) || 0;
  const landscape = Math.min(height * 16 / 9, strip.clientWidth - paddingLeft - paddingRight - 8);
  const left = paddingLeft + index * (landscape + gap);
  const right = left + landscape;
  const count = item.row.items.length;
  const contentWidth = paddingLeft + paddingRight + count * landscape + (count - 1) * gap;
  const maxScroll = Math.max(0, contentWidth - strip.clientWidth);
  let target = Math.min(strip.scrollLeft, maxScroll);
  if (left < target + paddingLeft) target = left - paddingLeft;
  else if (right > target + strip.clientWidth - paddingRight) {
    target = right - strip.clientWidth + paddingRight;
  }
  return Math.max(0, Math.min(maxScroll, target));
}

// Animate both axes toward their final, fixed destinations. A later keypress
// cancels the frame and starts again from the current viewport position.
function nfAlign(item, verticalElement) {
  const state = nf;
  const zone = nf.zone;
  const strip = zone === "row" ? item.row.strip : null;
  const fromX = strip?.scrollLeft || 0;
  const toX = strip ? nfHorizontalTarget(item) : 0;
  const fromY = scrollY;
  const toY = verticalElement ? nfVerticalTarget(verticalElement) : fromY;
  const start = performance.now();
  const duration = nfReducedMotion() ? 0 : 400;
  nf.alignVertical = verticalElement;

  function frame(now) {
    if (nf !== state || nf.active !== item || nf.zone !== zone) return;
    const progress = duration ? Math.min(1, (now - start) / duration) : 1;
    const eased = nfSquircleEase(progress);
    if (strip) {
      strip.scrollLeft = fromX + (toX - fromX) * eased;
      nfUpdateRowArrows(item.row);
    }
    if (nf.previewing) nfPlacePreview();
    if (verticalElement) {
      window.scrollTo({ top: fromY + (toY - fromY) * eased, behavior: "instant" });
    }
    if (progress < 1) nf.alignFrame = requestAnimationFrame(frame);
    else nf.alignVertical = null;
  }
  if (duration) nf.alignFrame = requestAnimationFrame(frame);
  else frame(start);
}

function nfSelect(item) {
  if (!item || (nf.active === item && nf.zone === "row")) return;
  const changedRow = nf.zone !== "row" || nf.active?.row !== item.row;
  const alignVertically = changedRow || nf.alignVertical === item.row.el;
  nfCollapse();
  nf.zone = "row";
  nf.initialSelectionDone = true;
  nf.active = item;
  item.row.last = item;
  nf.lastRow = item.row;
  item.el.classList.add("ytd-nf-current");
  item.row.el.classList.add("ytd-nf-row-active");
  nfFillDetails(item);
  nfFetchDesc(item);
  item.el.focus({ preventScroll: true });
  nfAlign(item, alignVertically ? item.row.el : null);
  nfSchedule(item);
}

function nfEditable(el) {
  return !!el?.closest("input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=combobox]");
}

function nfKey(e) {
  if (!nf || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || e.isComposing || nfEditable(e.target)) return;
  const inside = nf.box.contains(e.target);
  if (!inside && e.target !== document.body && e.target !== document.documentElement) return;
  const key = e.key;
  const rows = [...nf.rows.values()].sort((a, b) => a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
  if (key === "Escape" && nf.active) nfCollapse();
  else if (key === "Enter" && nf.active && e.target.tagName !== "BUTTON") nfOpen(nf.active);
  else if (key.toLowerCase() === "m") nfToggleSound();
  else if (["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(key)) {
    const forward = key === "ArrowRight" || key === "ArrowDown";
    const delta = forward ? 1 : -1;
    if (!nf.heroEl && !nf.active && !nf.lastRow) {
      if (rows.length) nfSelect(rows[0].items[0]);
    } else if (nf.zone !== "row") {
      if (key === "ArrowDown" && rows.length) nfSelect(rows[0].last || rows[0].items[0]);
      else if (key === "ArrowLeft" || key === "ArrowRight") {
        nfSelectHero(Math.max(0, Math.min(nfFeatured().length - 1, nf.heroIndex + delta)));
      } else if (!nf.active) nfSelectHero(nf.heroIndex);
    } else {
      const row = nf.active?.row || nf.lastRow;
      if (key === "ArrowUp" || key === "ArrowDown") {
        const next = rows[rows.indexOf(row) + delta];
        if (next) nfSelect(next.last || next.items[0]);
        else if (!forward && nf.heroEl) nfSelectHero(nf.heroIndex);
      } else {
        const index = row.items.indexOf(row.last);
        nfSelect(row.items[Math.max(0, Math.min(row.items.length - 1, index + delta))]);
      }
    }
  } else return;
  e.preventDefault();
  e.stopImmediatePropagation();
}

// Fit cards to both the available feed width and the viewport height.
function nfFitScreen() {
  if (nf.kind === "home" || nf.kind === "search") {
    const masthead = document.querySelector("ytd-masthead");
    if (masthead && scrollY < 2) {
      const top = nf.box.getBoundingClientRect().top;
      const offset = nf.topOffset || 0;
      const toolbar = masthead.querySelector("#container") || masthead;
      const toolbarBottom = Math.min(56, toolbar.getBoundingClientRect().bottom);
      const gap = top + offset - toolbarBottom;
      nf.topOffset = Math.max(0, Math.min(160, gap - 4));
      nf.box.style.marginTop = `-${nf.topOffset}px`;
    }
  }
  const width = nf.box.clientWidth;
  if (!width) return;
  const top = nf.box.getBoundingClientRect().top + scrollY;
  const available = Math.max(180, innerHeight - Math.max(56, top) - 12);
  const narrow = width < 700;
  const compact = width < 1000 || available < 700;
  const short = available < 520;
  nf.box.classList.toggle("ytd-nf-narrow", narrow);
  nf.box.classList.toggle("ytd-nf-compact", compact);
  nf.box.classList.toggle("ytd-nf-short", short);
  const idealCard = Math.min(320, Math.max(100, innerHeight * (short ? 0.28 : 0.31)));
  const card = Math.floor(Math.min(idealCard, width * 0.125));
  nf.box.style.setProperty("--nf-card-h", `${card}px`);
  nf.box.style.setProperty("--nf-card-inset", `${Math.max(8, Math.min(16, Math.round(card * 0.065)))}px`);
  nf.box.style.setProperty("--nf-screen", `${available}px`);

  if (nf.heroEl) {
    const room = Math.max(180, available - card - 56);
    let preferred = Math.max(available * NF_HERO_SHARE, width / 2.8);
    if (narrow) preferred = Math.min(preferred, Math.max(220, width / 1.45));
    const info = nf.heroEl.querySelector(".ytd-nf-hero-info");
    const inset = parseFloat(getComputedStyle(info).bottom) || 16;
    const needed = info.offsetHeight + inset * 2 + (narrow ? 16 : 4);
    // On extremely short windows text takes priority over a fully visible
    // first poster row, rather than being clipped by the banner.
    const height = Math.ceil(Math.max(180, needed, Math.min(preferred, room)));
    nf.box.style.setProperty("--nf-hero-h", `${height}px`);
  }
  for (const row of nf.rows.values()) nfUpdateRowArrows(row);
}

/* ---------- Preview ---------- */

const NF_ENTER = ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"];
const NF_LEAVE = ["pointerout", "pointerleave", "mouseout", "mouseleave"];

function nfFire(el, types) {
  const r = el.getBoundingClientRect();
  const opts = { bubbles: true, composed: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  for (const t of types) el.dispatchEvent(new (t.startsWith("pointer") ? PointerEvent : MouseEvent)(t, opts));
}

// A preview can only play while its selected card intersects the viewport
// and, for rows, the horizontal strip. Treat a hidden tab as out of view.
function nfPreviewGeometry(item) {
  if (!nf || nf.active !== item || document.hidden || !document.hasFocus()) return null;
  const hero = nf.zone === "hero";
  const element = hero ? nf.heroEl.querySelector(".ytd-nf-hero-media")
    : item.el?.querySelector(".ytd-nf-thumb");
  if (!element?.isConnected) return null;
  const r = element.getBoundingClientRect();
  const bounds = hero ? r : element.closest(".ytd-nf-strip").getBoundingClientRect();
  const top = Math.max(r.top, 56);
  const bottom = Math.min(r.bottom, innerHeight);
  const left = Math.max(r.left, bounds.left, 0);
  const right = Math.min(r.right, bounds.right, innerWidth);
  if (right - left < 1 || bottom - top < 1) return null;
  return { hero, r, top, bottom, left, right };
}

function nfNativeVideo(item) {
  const preview = document.querySelector("ytd-video-preview");
  const href = preview?.querySelector(".ytdVideoPreviewMediaContainerLink")?.getAttribute("href");
  const id = href && new URL(href, location.origin).searchParams.get("v");
  return id === item.id ? preview?.querySelector("video") : null;
}

// Stop the native hover preview but retain our selection and the last usable
// playback position. Leaving the viewport is different from a completed preview.
function nfSuspendPreview() {
  if (!nf?.previewIntent) return;
  clearTimeout(nf.focusTimer);
  nf.focusTimer = 0;
  if (nf.previewing) {
    const video = nfCurrentPreviewVideo(nf.previewing);
    if (nf.previewing.started && video && !video.ended && Number.isFinite(video.currentTime)) {
      nf.resumeAt = video.currentTime;
    }
    if (nf.previewing.startedAt != null) nf.previewPlayedMs += Date.now() - nf.previewing.startedAt;
    nfStopPreview();
    if (nf.previewPlayedMs >= NF_PREVIEW_LIMIT_MS) nfClearPreviewIntent();
  }
  nf.previewUnavailable = false;
}

function nfSyncPreviewVisibility() {
  if (!nf?.previewIntent || nf.active !== nf.previewIntent) return;
  if (!nfPreviewGeometry(nf.previewIntent)) {
    nfSuspendPreview();
    return;
  }
  if (nf.previewing) nfPlacePreview();
  else nfQueuePreview(nf.previewIntent);
}

// Native previews are fixed to the viewport, even during horizontal scrolling.
function nfPlacePreview() {
  if (!nf?.previewing) return;
  const geometry = nfPreviewGeometry(nf.previewing.item);
  if (!geometry) {
    nfSuspendPreview();
    return;
  }
  const { r, top, bottom, left, right } = geometry;
  const root = document.documentElement;
  const values = {
    "--nf-pv-x": `${r.left}px`,
    "--nf-pv-y": `${r.top}px`,
    "--nf-pv-w": `${r.width}px`,
    "--nf-pv-h": `${r.height}px`,
    "--nf-pv-clip": `inset(${top - r.top}px ${r.right - right}px ${r.bottom - bottom}px ${left - r.left}px)`,
  };
  if (nf.previewing.frame) {
    const width = Math.max(r.width, r.height * 16 / 9, 200 * 16 / 9);
    const height = width * 9 / 16;
    nf.previewing.frame.style.width = `${width}px`;
    nf.previewing.frame.style.height = `${height}px`;
  }
  for (const [name, value] of Object.entries(values)) {
    if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
  }
}

function nfSavedPreviewTime(item, duration = nfDurationSeconds(item.duration)) {
  if (item.row?.key !== -3 || !Number.isFinite(duration) || duration <= 0) return null;
  const percent = typeof pcProgress === "function" ? pcProgress(item.id, item.progress) : item.progress;
  return nfIsContinueWatching(percent) ? duration * percent / 100 : null;
}

// The fallback uses a same-origin YouTube embed. Its page is controlled only
// through the media element; no remote player library is loaded into the extension.
function nfEmbeddedDocument(preview) {
  try {
    const doc = preview.frame.contentDocument;
    if (!doc || doc.location.origin !== location.origin ||
        doc.location.pathname !== `/embed/${preview.item.id}`) return null;
    return doc;
  } catch { return null; }
}

function nfCurrentPreviewVideo(preview) {
  if (!preview) return null;
  if (!preview.frame) return nfNativeVideo(preview.item);
  const doc = nfEmbeddedDocument(preview);
  if (doc?.querySelector("#movie_player.ad-showing")) return null;
  return doc?.querySelector("#movie_player video.html5-main-video, #movie_player video") || null;
}

function nfUpdatePreviewSound() {
  const preview = nf?.previewing;
  const video = nfCurrentPreviewVideo(preview);
  if (video) video.muted = !preview.started || (preview.frame && preview.video !== video) || !(nf.sound ?? settings.rowsSound) || !navigator.userActivation?.hasBeenActive;
}

function nfStartEmbeddedPreview(item) {
  if (!nf || nf.active !== item || nf.previewIntent !== item || nf.previewing || !nfPreviewGeometry(item)) return;
  if (!/^[\w-]{11}$/.test(item.id)) { nf.previewUnavailable = true; return; }
  const state = nf;
  const host = nfEl("div", "ytd-nf-embed-preview");
  const frame = nfEl("iframe");
  frame.title = "Video preview";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("allow", "autoplay; encrypted-media");
  const url = new URL(`/embed/${item.id}`, location.origin);
  url.search = new URLSearchParams({ autoplay: "0", controls: "0", playsinline: "1", rel: "0", mute: "1", cc_load_policy: "0" });
  if (nf.resumeAt > 0) url.searchParams.set("start", String(Math.floor(nf.resumeAt)));
  const preview = { item, host, frame, started: false, positionPrepared: false };
  nf.previewing = preview;
  nf.preferEmbed = true;
  host.append(frame);
  frame.src = url.href;
  document.body.append(host);
  const root = document.documentElement;
  root.classList.toggle("ytd-nf-preview-hero", nf.zone === "hero");
  nfPlacePreview();
  if (nf.previewing !== preview) return;
  const requestedAt = Date.now();
  let previousTime = -1;
  let candidate = null;
  let clicked = false;
  let guarded = null;
  nf.checkTimer = setInterval(() => {
    if (nf !== state || nf.previewing !== preview) return;
    if (!nfPreviewGeometry(item)) { nfSuspendPreview(); return; }
    const doc = nfEmbeddedDocument(preview);
    const video = nfCurrentPreviewVideo(preview);
    // Ensure newly created media starts silently and never make ads audible.
    if (doc && doc !== guarded) {
      guarded = doc;
      doc.addEventListener("play", event => {
        if (nf !== state || nf.previewing !== preview) return;
        if (event.target.tagName === "VIDEO" && (!preview.started || preview.video !== event.target || nfCurrentPreviewVideo(preview) !== event.target)) event.target.muted = true;
      }, true);
    }
    if (doc?.querySelector("#movie_player.ad-showing")) {
      for (const media of doc.querySelectorAll("video")) media.muted = true;
    }
    if (video) {
      for (const track of video.textTracks) if (track.mode === "showing") track.mode = "disabled";
      for (const captions of doc.querySelectorAll(".ytp-caption-window-container, .caption-window")) captions.style.setProperty("visibility", "hidden", "important");
      if (!preview.started) {
        video.muted = true;
        if (!clicked && video.paused) {
          const play = doc.querySelector(".ytp-large-play-button, .ytp-play-button");
          if (play) { clicked = true; play.click(); }
        }
        if (video.paused && video.readyState >= 2 && !video.ended) video.play().catch(() => {});
        if (!preview.positionPrepared && video.readyState >= 1 && Number.isFinite(video.duration) && video.duration > 0) {
          preview.positionPrepared = true;
          const target = nf.resumeAt ?? nfSavedPreviewTime(item, video.duration);
          if (target != null && Math.abs(video.currentTime - target) > 2 && target < video.duration) {
            try { video.currentTime = target; } catch { /* unavailable seek range */ }
          }
          nf.resumeAt = null;
          previousTime = video.currentTime;
        } else if (candidate === video && preview.positionPrepared && video.readyState >= 2 && video.videoWidth > 0 &&
            !video.paused && video.currentTime > previousTime + 0.02) {
          preview.started = true;
          preview.video = video;
          preview.startedAt = Date.now();
          host.classList.add("ytd-nf-embed-ready");
          root.classList.add("ytd-nf-preview-ready");
          nfUpdatePreviewSound();
        }
        candidate = video;
        previousTime = video.currentTime;
      }
    }
    if (preview.started && (!video || preview.video !== video || video.ended || video.paused ||
        nf.previewPlayedMs + Date.now() - preview.startedAt >= NF_PREVIEW_LIMIT_MS)) {
      nfStopPreview();
      nfClearPreviewIntent();
    } else if (!preview.started && Date.now() - requestedAt > NF_EMBED_CHECK_MS) {
      nfStopPreview();
      nf.previewUnavailable = true;
    }
  }, 150);
}

function nfStartPreview(item) {
  if (!nf || nf.active !== item || nf.previewIntent !== item || nf.previewing || !nfPreviewGeometry(item)) return;
  const thumb = item.tile?.isConnected && item.tile.querySelector("ytd-thumbnail, yt-thumbnail-view-model, a[href^='/watch']");
  if (!thumb || nf.preferEmbed) {
    nfStartEmbeddedPreview(item);
    return;
  }
  const state = nf;
  const nativePreview = { item, thumb, started: false };
  nf.previewing = nativePreview;
  nfPlacePreview();
  if (!nf.previewing) return;
  const root = document.documentElement;
  root.classList.add("ytd-nf-previewing");
  root.classList.toggle("ytd-nf-preview-hero", nf.zone === "hero");
  nfFire(thumb, NF_ENTER);

  // Native video is visible only after it actually starts. Keep its position
  // synced to scrolling and changing geometry for the duration of playback.
  const t0 = Date.now();
  let started = false;
  let candidate = null;
  let previousTime = -1;
  let mutedFallback = false;
  let resumePending = nf.resumeAt;
  nf.checkTimer = setInterval(() => {
    if (nf !== state || nf.previewing !== nativePreview) return;
    if (!nfPreviewGeometry(item)) {
      nfSuspendPreview();
      return;
    }
    const v = nfNativeVideo(item);
    if (v) {
      for (const track of v.textTracks) {
        if (track.mode === "showing") track.mode = "disabled";
      }
      if (!started) {
        // Never allow sound until the player is positively identified and has
        // actually advanced for this selection.
        v.muted = true;
        if (v.paused && v.readyState >= 2 && !v.ended) {
          v.play().catch(() => {
            if (nf === state && nf.previewing === nativePreview) {
              mutedFallback = true;
              v.muted = true;
              if (nfPreviewGeometry(item)) v.play().catch(() => {});
            }
          });
        }
        if (candidate === v && v.readyState >= 2 && v.videoWidth > 0 &&
            !v.paused && v.currentTime > previousTime + 0.02) {
          if (resumePending !== null) {
            // Wait for the restarted video to advance before seeking.
            const time = resumePending;
            resumePending = null;
            nf.resumeAt = null;
            for (let i = 0; i < v.seekable.length; i++) {
              if (time >= v.seekable.start(i) && time < v.seekable.end(i)) {
                try {
                  v.currentTime = time;
                  previousTime = v.currentTime;
                  return;
                } catch { /* native range changed; use normal playback */ }
              }
            }
          }
          started = true;
          nf.previewing.started = true;
          nf.previewing.startedAt = Date.now();
          root.classList.add("ytd-nf-preview-ready");
          const audible = !mutedFallback && (nf.sound ?? settings.rowsSound) && navigator.userActivation?.hasBeenActive;
          v.muted = !audible;
        }
        candidate = v;
        previousTime = v.currentTime;
      }
    }
    if (started && (!v || v.ended || v.paused ||
        nf.previewPlayedMs + Date.now() - nf.previewing.startedAt >= NF_PREVIEW_LIMIT_MS)) {
      nfStopPreview();
      nfClearPreviewIntent();
    } else if (!started && Date.now() - t0 > NF_PREVIEW_CHECK_MS) {
      nfStopPreview();
      nf.preferEmbed = true;
      nfStartEmbeddedPreview(item);
    }
  }, 150);
  // Width can still be transitioning if playback starts quickly.
  nfPlacePreview();
}

function nfStopPreview() {
  if (!nf) return;
  clearInterval(nf.checkTimer);
  cancelAnimationFrame(nf.previewFrame);
  if (nf.previewing?.frame) {
    const preview = nf.previewing;
    const video = nfCurrentPreviewVideo(preview);
    if (video) { video.muted = true; video.pause(); }
    preview.host.remove();
    nf.previewing = null;
  } else if (nf.previewing) {
    const video = document.querySelector("ytd-video-preview video");
    if (video) {
      video.muted = true;
      video.pause();
    }
    nfFire(nf.previewing.thumb, NF_LEAVE);
    nf.previewing = null;
  }
  document.documentElement.classList.remove("ytd-nf-previewing", "ytd-nf-preview-ready", "ytd-nf-preview-hero");
}

// YouTube can finish an older asynchronous preview after selection changed.
// Suppress sound immediately, before the next polling interval.
function nfGuardNativePlay(event) {
  const video = event.target;
  if (!(video instanceof HTMLVideoElement) || !video.closest("ytd-video-preview")) return;
  const current = nf?.previewing;
  if (!current || current.frame || nf.active !== current.item || nfNativeVideo(current.item) !== video) {
    video.muted = true;
    video.pause();
  } else if (!current.started) video.muted = true;
}

function nfOnWindowBlur() {
  if (nf?.previewIntent) nfSuspendPreview();
}

function nfOnWindowFocus() {
  if (!nf?.previewIntent) return;
  nf.previewUnavailable = false;
  nfSyncPreviewVisibility();
}

function nfRetryPreviewAfterInteraction(event) {
  if (!event.isTrusted || !nf?.previewIntent || !nf.previewUnavailable) return;
  nf.previewUnavailable = false;
  nfSyncPreviewVisibility();
}

function nfOnScroll() {
  if (!nf) return;
  nfMaybeLoad();
  nfSyncPreviewVisibility();
}

function nfOnResize() {
  if (!nf) return;
  const vertical = nf.alignVertical;
  cancelAnimationFrame(nf.alignFrame);
  nfFitScreen();
  if (nf.active?.row && nf.zone === "row") {
    nfAlign(nf.active, vertical);
    nfFillDetails(nf.active);
  } else if (nf.active && vertical) nfAlign(nf.active, vertical);
  nfSyncPreviewVisibility();
}

function nfOpen(item) {
  nfCollapse();
  // Click YouTube's own link, so the page changes without a reload.
  if (item.anchor?.isConnected) item.anchor.click();
  else location.assign(`/watch?v=${item.id}`);
}

/* ---------- Loading more ---------- */

// YouTube loads more when its "load more" marker comes into view. Its list is
// off-screen, so when our last row nears the bottom of the screen we pin that
// marker inside the screen for a moment (invisibly; see .ytd-nf-more in CSS).
function nfMaybeLoad() {
  const page = NF_PAGES[nf.kind];
  if (page.max && nf.items.length >= page.max) return document.documentElement.classList.remove("ytd-nf-more");
  const near = nf.kind === "home" || (nf.kind === "subs" && !nf.rows.size) || nf.box.getBoundingClientRect().bottom < innerHeight + NF_MORE_PX;
  document.documentElement.classList.toggle("ytd-nf-more", near);
}

function nfTick() {
  if (!nf) return;
  if (!nf.box.isConnected) nfPlaceBox();
  nfCollect();
  const groupingDue = nf.items.length !== nf.lastRenderCount ||
    (nf.kind === "home" && nf.items.some(item => !nfFeatured().includes(item) && !item.el) &&
      Date.now() - nf.lastItemsAt >= 4200);
  if (nf.renderDirty || groupingDue) {
    nf.renderDirty = false;
    const oldRows = nf.rows.size;
    const hadHero = !!nf.hero;
    nfRender();
    if (oldRows !== nf.rows.size || hadHero !== !!nf.hero) nfFitScreen();
  }
  nfMaybeLoad();
}

/* ---------- Mount and unmount ---------- */

// Our rows sit just before YouTube's (hidden) list.
function nfPlaceBox() {
  const src = nfFindSource();
  if (src && src.previousElementSibling !== nf.box) src.before(nf.box);
}

function nfRefreshCachedProgress() {
  if (!nf) return;
  for (const item of new Set([...nf.items, ...(nf.personalById?.values() || [])])) nfFill(item);
}

function nfMount(kind) {
  const box = nfEl("div");
  box.id = "ytd-nf";
  box.style.setProperty("--nf-squircle-ease", nfSquircleTiming());
  box.dataset.page = kind;
  const endEl = nfEl("div", "ytd-nf-end");
  const heroEl = kind === "home" ? nfMakeHero() : null;
  if (heroEl) box.append(heroEl);
  box.append(endEl);
  nf = {
    kind, key: location.pathname + location.search, box, heroEl, endEl,
    items: [], byId: new Map(), rows: new Map(), src: null, capped: false,
    renderDirty: true, pendingTiles: new Set(), previewUnavailable: false,
    hero: null, heroIndex: 0, zone: heroEl ? "hero" : "row", initialSelectionDone: false, lastItemsAt: 0, lastRenderCount: 0, focusTimer: 0, previewIntent: null, resumeAt: null, previewing: null, checkTimer: 0,
    timer: setInterval(nfTick, NF_TICK_MS),
  };
  document.documentElement.classList.add("ytd-nf-active");
  window.addEventListener("keydown", nfKey, true);
  box.addEventListener("scroll", nfSyncPreviewVisibility, true);
  box.addEventListener("focusout", (e) => {
    if (e.relatedTarget && !box.contains(e.relatedTarget)) nfCollapse();
  });
  window.addEventListener("blur", nfOnWindowBlur);
  window.addEventListener("focus", nfOnWindowFocus);
  document.addEventListener("pointerdown", nfRetryPreviewAfterInteraction, true);
  document.addEventListener("keydown", nfRetryPreviewAfterInteraction, true);
  window.addEventListener("scroll", nfOnScroll, { passive: true });
  window.addEventListener("resize", nfOnResize, { passive: true });
  document.addEventListener("visibilitychange", nfSyncPreviewVisibility);
  document.addEventListener("ytd-progress-cache-change", nfRefreshCachedProgress);
  document.addEventListener("play", nfGuardNativePlay, true);
  document.addEventListener("playing", nfGuardNativePlay, true);
  const state = nf;
  let lastWidth = -1;
  nf.resizeObserver = new ResizeObserver(entries => {
    if (nf !== state) return;
    const width = entries[0]?.contentRect.width;
    if (width === lastWidth) return;
    lastWidth = width;
    nfOnResize();
  });
  nf.resizeObserver.observe(box);
  if (heroEl) {
    nf.heroObserver = new ResizeObserver(() => {
      if (nf === state) nfFitScreen();
    });
    nf.heroObserver.observe(heroEl.querySelector(".ytd-nf-hero-info"));
  }
  nfFitScreen();
  if (kind === "home") nfLoadPersonal(nf);
  nfTick();
}

function nfUnmount() {
  nfCollapse();
  nf.resizeObserver?.disconnect();
  nf.heroObserver?.disconnect();
  nf.sourceObserver?.disconnect();
  nf.personalAbort?.abort();
  clearInterval(nf.timer);
  clearTimeout(nf.focusTimer);
  window.removeEventListener("keydown", nfKey, true);
  window.removeEventListener("blur", nfOnWindowBlur);
  window.removeEventListener("focus", nfOnWindowFocus);
  document.removeEventListener("pointerdown", nfRetryPreviewAfterInteraction, true);
  document.removeEventListener("keydown", nfRetryPreviewAfterInteraction, true);
  window.removeEventListener("scroll", nfOnScroll);
  window.removeEventListener("resize", nfOnResize);
  document.removeEventListener("visibilitychange", nfSyncPreviewVisibility);
  document.removeEventListener("ytd-progress-cache-change", nfRefreshCachedProgress);
  document.removeEventListener("play", nfGuardNativePlay, true);
  document.removeEventListener("playing", nfGuardNativePlay, true);
  nf.src?.removeAttribute("ytd-nf-source");
  nf.box.remove();
  nf = null;
  document.documentElement.classList.remove("ytd-nf-active", "ytd-nf-more", "ytd-nf-previewing");
}

// Called by content.js on load, on page change, and when a switch changes.
// eslint-disable-next-line no-unused-vars
function syncRows() {
  if (!document.body) return;
  const kind = nfPageKind();
  const key = location.pathname + location.search;
  if (nf && (nf.kind !== kind || nf.key !== key)) nfUnmount();
  if (kind && !nf) nfMount(kind);
}
