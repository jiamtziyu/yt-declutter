# YT Declutter

Chrome extension (Manifest V3). Hides YouTube noise. Asks nothing.

Try it first on a pretend video page: https://tyler-jiam.pages.dev/yt-declutter/

## Install it

You need Google Chrome on a computer. It takes about 2 minutes.

1. On this GitHub page, click the green **Code** button.
2. Click **Download ZIP**.
3. Unzip the file. Keep the folder somewhere permanent, because Chrome runs the extension from it.
4. In Chrome, type `chrome://extensions` in the address bar and press Enter.
5. Turn on **Developer mode** (top right).
6. Click **Load unpacked**.
7. Select the unzipped folder, the one that contains `manifest.json`.
8. Refresh any open YouTube tab.

## Use it

1. Click the puzzle icon in Chrome's toolbar.
2. Click **YT Declutter**.
3. Flip the switches.

## Update it

1. Download the ZIP again.
2. Replace the files in your folder.
3. Open `chrome://extensions` and click the reload arrow on **YT Declutter**.

## Remove it

1. Open `chrome://extensions`.
2. Click **Remove** on **YT Declutter**.

## If a switch stops working

YouTube changes its page often, so a switch can stop hiding its item.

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
