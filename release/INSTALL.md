# twtdash — install in 60 seconds

## Chrome · Edge · Brave · Arc · Opera

1. Open `chrome://extensions` (Edge: `edge://extensions`, Brave: `brave://extensions`).
2. Turn on **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the folder **`twtdash-extension`** (next to this file).
4. Click the puzzle icon in the toolbar → pin **twtdash**.
5. Make sure you're logged in to **x.com** in this browser, then click the twtdash icon → **Sync bookmarks**.
   Keep the X tab that opens visible while it scrolls; the more you have, the longer it takes. You can stop any time and keep what came in.

X's rules restrict automation, and sync scrolls your own bookmarks page. What X does about that is up to X, so decide with that in mind.

Your dashboard opens automatically after install. Shortcut: **Alt + Shift + S** opens it from anywhere.
Want to look around first? Click **Explore with sample data** on the welcome screen.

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

Your library is stored locally in your browser. Pictures and videos load from X, and twtdash checks once a day for a new version (you can turn this off in Settings). Posts are sent to an AI service only if you turn AI on. Voice search uses your browser's speech service.
The full policy: https://twtdash.vercel.app/privacy
