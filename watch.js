// Watch page: below the video, keep only the chapters.
// declutter.css hides the rest. This file draws a short chapter list from
// YouTube's own (hidden) chapters panel. A click on a chapter clicks
// YouTube's own chapter link, so the player seeks as usual.
// Uses `settings` from content.js. content.js calls syncWatchPage().

const WP_PANEL =
  'ytd-engagement-panel-section-list-renderer[target-id="engagement-panel-macro-markers-description-chapters"]';
const WP_TRIES = 15; // seconds to wait for chapters after a video opens

const wp = { vid: "", tries: 0, timer: 0, box: null, list: [] };

function wpVideoId() {
  return location.pathname === "/watch" ? new URLSearchParams(location.search).get("v") || "" : "";
}

function wpRemove() {
  wp.box?.remove();
  wp.box = null;
  wp.list = [];
}

// Chapters for this video only. The panel can still hold the last video's list.
function wpRead(vid) {
  return [...document.querySelectorAll(`${WP_PANEL} ytd-macro-markers-list-item-renderer`)]
    .map((item) => {
      const a = item.querySelector("a#endpoint, a[href*='t=']");
      const h = item.querySelector("h3.macro-markers, h3, h4");
      return {
        a,
        href: a?.getAttribute("href") || "",
        title: (h?.getAttribute("title") || h?.textContent || "").trim(),
        time: (item.querySelector("#time")?.textContent || "").trim(),
      };
    })
    .filter((c) => c.title && c.href.includes(`v=${vid}`));
}

function wpBuild(chapters) {
  wpRemove();
  const meta = document.querySelector("ytd-watch-flexy ytd-watch-metadata");
  if (!meta || !chapters.length) return;

  const box = document.createElement("section");
  box.id = "ytd-wp-chapters";
  const head = document.createElement("div");
  head.className = "ytd-wp-head";
  head.textContent = "Chapters";
  const ol = document.createElement("ol");
  chapters.forEach((c, i) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    const time = document.createElement("span");
    time.className = "ytd-wp-time";
    time.textContent = c.time;
    const title = document.createElement("span");
    title.className = "ytd-wp-title";
    title.textContent = c.title;
    btn.append(time, title);
    btn.addEventListener("click", () => {
      // YouTube may have rebuilt its list; prefer the live link.
      (wpRead(wp.vid)[i]?.a || c.a)?.click();
    });
    li.append(btn);
    ol.append(li);
  });
  box.append(head, ol);
  meta.after(box);
  wp.box = box;
  wp.list = chapters;
  wpMark();
}

// Highlight the chapter the player is in now.
function wpMark() {
  if (!wp.box) return;
  const now = (document.querySelector(".ytp-chapter-title-content")?.textContent || "").trim();
  wp.box.querySelectorAll("li").forEach((li, i) => li.classList.toggle("ytd-wp-now", wp.list[i]?.title === now));
}

function wpTick() {
  if (!settings.watchBelow || location.pathname !== "/watch" || wpVideoId() !== wp.vid) {
    syncWatchPage();
    return;
  }
  if (wp.box && !wp.box.isConnected) wpRemove();
  if (!wp.box && wp.tries < WP_TRIES) {
    wp.tries++;
    wpBuild(wpRead(wp.vid));
  }
  const video = document.querySelector("ytd-watch-flexy #movie_player video");
  if (!document.hidden && (!video || !video.paused)) wpMark();
  if (!wp.box && wp.tries >= WP_TRIES) {
    clearInterval(wp.timer);
    wp.timer = 0;
  }
}

// Called by content.js on load, on page change, and when a switch changes.
// eslint-disable-next-line no-unused-vars
function syncWatchPage() {
  const on = !!settings.watchBelow && location.pathname === "/watch";
  if (!on) {
    clearInterval(wp.timer);
    wp.timer = 0;
    wp.vid = "";
    wpRemove();
    return;
  }
  const vid = wpVideoId();
  if (vid !== wp.vid) {
    wp.vid = vid;
    wp.tries = 0;
    wpRemove();
  }
  if (!wp.timer) wp.timer = setInterval(wpTick, 1000);
  wpTick();
}


// A paused seek or a return to the tab can change the current chapter.
for (const type of ["seeked", "pause", "visibilitychange"]) {
  document.addEventListener(type, event => {
    if (wp.box && !document.hidden &&
        (type === "visibilitychange" || event.target?.matches?.("#movie_player video"))) wpMark();
  }, true);
}
