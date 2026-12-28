# Install twtdash

## Chrome · Edge · Brave · Arc · Opera

1. Put the folder **`twtdash-extension`** (next to this file) where you will keep it, such as your user folder. Your browser runs twtdash from there: if you move, rename or delete it later, twtdash stops working.
2. Open `chrome://extensions` (Edge: `edge://extensions`, Brave: `brave://extensions`, Opera: `opera://extensions`) and turn on **Developer mode** (top-right corner; in Edge, the left sidebar). Leave it on: without it the browser switches twtdash off too.
3. Press **Load unpacked** and select that folder. It worked if twtdash opens in a new tab.
4. Press **Explore sample data** to look around. It needs no X account.
5. For your own posts, log in to **x.com** in this browser and press **Sync bookmarks**.
   Keep the X tab that opens visible while it scrolls; the more you have, the longer it takes. You can stop any time and keep what came in.

Sync copies your bookmarks from X. It has only been tried on a test copy of X, not with a real X account. If it stops early, you keep the posts it has copied, and you can run it again.

X's rules restrict automation, and sync scrolls your own bookmarks page. What X does about that is up to X, so decide with that in mind.

To keep twtdash one click away, click the puzzle icon in the toolbar and pin it. **Alt + Shift + S** opens it from any tab.

## Firefox (140+)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…** and pick any file inside `twtdash-firefox.zip` after unzipping it (e.g. `manifest.json`).
   (Firefox removes temporary add-ons when it restarts. Save a full backup in Settings first; load it again the same way.)

## Files

| File | What it is |
|---|---|
| `twtdash-extension/` | Ready-to-load Chrome/Edge/Brave build |
| `twtdash-chrome.zip` | Same build, zipped |
| `twtdash-firefox.zip` | Firefox build |

Third-party licenses are in `THIRD_PARTY_LICENSES.txt` inside each build.

## Privacy

Your library is stored locally in your browser. Pictures and videos load from X, and twtdash checks once a day for a new version (you can turn this off in Settings). Posts are sent to an AI service only if you turn AI on. If you look up the authors of papers, their DOIs go to Crossref and DataCite. Voice search uses your browser's speech service.
The full policy: https://twtdash.vercel.app/privacy
