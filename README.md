# YT Declutter

Chrome extension (Manifest V3). Hides YouTube noise. Asks nothing.

## Load it

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick this folder.
4. Open youtube.com. Click the extension icon to flip switches.

## Files

| File | Job |
| --- | --- |
| `options.js` | The list of switches. Add a row here to add a switch. |
| `declutter.css` | Every YouTube selector. Fix breakage here. |
| `content.js` | Adds classes to `<html>`, turns autoplay off. |
| `rows.js` | Featured hero on Home only, and 16:9 landscape rows on Home, Search, Subscriptions and Channel videos. Search keeps YouTube’s primary ranking, excludes identified suggestion shelves, and labels actual result ranges. Home groups up to 65 unique videos, including five exclusive featured videos and topic categories starting at eight videos when enough matches are available. Arrow keys select cards and remember the selection. Enter opens, Escape stops playback, M toggles sound. Click once to select, again to open. |
| `watch.js` | Watch page: the short chapter list under the title. |
| `ambient.js` | Watch page: glow in the video's colors around the player. Off in full screen. |
| `popup/` | The toggle list. |
| `icons/` | Toolbar and extensions-page icon, in 4 sizes. |

## Add a switch

1. Add a row to `options.js` with a new `cls`.
2. Add a CSS block in `declutter.css` behind `html.<cls>`.

## Known gaps

- Selectors are unverified against the live site. Check each in DevTools.
- No icons yet.
