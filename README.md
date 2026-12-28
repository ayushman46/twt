<img src="packages/shared/assets/logo.svg" width="56" height="56" alt="twtdash logo" />

# Find the post you saved on X.

twtdash is a free browser extension that turns your X bookmarks into a library: sorted by topic, searchable, and kept in your own browser. It is for engineers, founders, researchers, investors, writers and anyone else who saves more on X than they can find again.

- **Stays in your browser:** your saved posts, notes, tags and collections. There is no twtdash account, no analytics and no ads.
- **Leaves your browser:** requests to X for pages, pictures and videos, and a daily check for a new version. Posts go to an AI service only if you turn AI on, and the DOIs of papers go to Crossref and DataCite only if you look up their authors. [What is sent, and when](#what-leaves-your-browser)
- **Install:** on a computer, [download for Chrome, Edge, Brave, Arc or Opera](https://twtdash.vercel.app/downloads/twtdash-chrome.zip), unzip it and load the folder. [All steps](#install)

> **Before you rely on it:** sync has been tested against a simulated x.com, not yet on a live X account, and X is changing its site. twtdash scrolls your own bookmarks page to read it, and X's rules restrict automation. [What that means](#sync-and-your-x-account)

[Website](https://twtdash.vercel.app) · [Install](#install) · [Features](#features) · [Privacy](#what-leaves-your-browser) · [Tests](#what-has-been-tested) · [Limits](#known-limitations) · [License](#license)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/library-dark.webp" />
  <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/library-light.webp" />
  <img alt="The twtdash library: saved posts in a grid, with a search bar on top and a list of categories at the side" src="docs/screenshots/library-light.webp" width="100%" />
</picture>
<p align="center"><sub>The library with its built-in sample posts. The people and posts are made up.</sub></p>

## Install

### Chrome, Edge, Brave, Arc and Opera

You can [try the search on the website](https://twtdash.vercel.app/#try) before you install anything.

1. Download [`twtdash-chrome.zip`](https://twtdash.vercel.app/downloads/twtdash-chrome.zip) and unzip it into a folder you will keep, such as `C:\Users\<you>\twtdash`. The browser runs twtdash from there, so don't move, rename or delete it.
2. Open `chrome://extensions` (or `edge://extensions`, `brave://extensions`, `opera://extensions`) and turn on **Developer mode**. Leave it on: without it the browser switches twtdash off too.
3. Choose **Load unpacked** and select the folder that contains `manifest.json`. It worked if twtdash opens in a new tab.
4. To look around first, choose **Explore sample data**. It needs no X account.
5. To bring in your own posts, log in to x.com in the same browser and choose **Sync bookmarks**. Keep the X tab open and in front while it scrolls. If you stop early, what came in is kept.

The [install guide](https://twtdash.vercel.app/install) shows each step with pictures and has a checksum for the download.

### Back up before you update or remove it

> **Removing the extension deletes your library**, including your notes and tags. Loading an update from a different folder starts an empty library.

**Back up:** in twtdash, open **Settings → Data & export** and download **Full backup**. It is one JSON file with your posts, notes, tags, collections, categories, saved searches, Recall progress, links marked as read and settings. To bring it back, choose **Restore a backup** on the welcome screen.

**Update:** twtdash does not update itself. When a new version is out, it says so once on Home, and in **Settings → About**.

1. Save a full backup.
2. Unzip the new version into the **same folder**, replacing the old files.
3. Open your browser's extensions page and press reload on the twtdash card. Home then shows the new version number. When you update from 1.5.0 or later, twtdash also compares your library and tells you if it is unchanged.

If the library looks empty afterwards, you probably loaded another folder. Don't remove the old twtdash card: your posts are still with it. Put the new files in its folder and reload that card.

Neither updating nor removing twtdash changes your bookmarks on X.

### Firefox 140 or later: for a trial only

Firefox loads twtdash as a temporary add-on and **removes it when Firefox restarts**. You then have to load it again. For daily use, choose one of the browsers above. If you add anything you want to keep, save a full backup before you close Firefox.

1. Download [`twtdash-firefox.zip`](https://twtdash.vercel.app/downloads/twtdash-firefox.zip) and unzip it.
2. Open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on…** and pick `manifest.json`.

## Features

<a href="docs/media/twtdash-demo.mp4"><img src="docs/media/demo-poster.webp" alt="Play the video. The picture shows a saved post, found by typing a sentence." width="100%" /></a>
<p align="center"><sub><a href="docs/media/twtdash-demo.mp4">Play the video</a> (42 seconds, no sound). It uses the sample posts. The posts and people are made up; the paper and its authors are real, looked up in a stand-in for DataCite. The email window is drawn for the video; the text in it is what twtdash copied.</sub></p>

- **Search.** Look through post text, authors, notes, tags and the titles of linked pages as you type, on Home or in the Library. Narrow it down with [operators](#search-operators) such as `from:`, `has:video` and `after:30d`. A whole sentence works too: small words are set aside. It finds other forms of a word, and if nothing matches it tries nearby spellings and a short list of related words, such as annual for yearly. Save a search under a name, and it stays in the sidebar under Smart views. In Chrome, type `tw` and a space in the address bar to search from any tab.
- **Sorting by topic.** Each post goes into one of 18 categories, on your device. Move a post that landed in the wrong place, or add categories and keywords of your own.
- **Notes, tags and collections.** Write down why you saved a post, next to the post. Star, archive or tag many posts at once: what you selected stays selected while you search for more. A large change that is interrupted finishes at the next start. Save a picture from a post.
- **Shelf.** The papers, articles, code, books, videos and other links inside your saved posts, as a reading list. Links shared by the most people you saved come first. Mark them as read, or cite them in BibTeX or RIS. For papers with a DOI, on arXiv or SSRN, and for many in the ACL Anthology, twtdash can look up the authors when you ask; other links are cited without them. BibTeX keys are readable, such as `vaswani2017attention`.
- **Recall.** A few saved posts a day, brought back on a schedule that follows your answers.
- **Copy and export.** Copy posts as a list, in the order you see them, with authors, dates and links, for an email or a document. Or export Markdown, one note per post for Obsidian, CSV for a spreadsheet, or a full JSON backup. Your notes are left out unless you include them; a full backup always has them. You can also copy posts, or save a file, for an AI app of your choice; twtdash itself sends nothing.
- **Import.** Bring in posts from a `.csv`, `.tsv` or `.txt` file with links to posts on X, or paste the links. You see what was found before anything is added, and one undo takes it back. Tags, collections, notes and dates come along if the file has columns for them. The file is read in your browser. A post that comes as a link alone stays one until a sync finds it.
- **Insights and Wrapped.** What you save and who you save it from, and a recap you can download as a picture.
- **Optional AI.** Off by default. Ask a question and get an answer that cites your saved posts, sort with AI, or translate a post. It uses NVIDIA's models through your own free NVIDIA account. Without AI, Ask still finds the matching posts.
- **Languages.** The app is in English and Hindi, with Bengali, Marathi, Telugu, Tamil, Gujarati, Kannada, Malayalam and Punjabi in beta.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/detail-dark.webp" alt="A post open beside the library, with its category, collections, tags and a space for a private note" /><p align="center"><sub><b>A post with your note and tags</b></sub></p></td>
    <td width="50%"><img src="docs/screenshots/command-palette.webp" alt="Search box over the library, listing categories, tags, people and posts that match the word design" /><p align="center"><sub><b>Search from anywhere in twtdash</b></sub></p></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/shelf-light.webp" alt="Shelf: articles and books found in saved posts, grouped by type" /><p align="center"><sub><b>Shelf</b></sub></p></td>
    <td><img src="docs/screenshots/recall-light.webp" alt="Recall: one saved post at a time, with four answers below it" /><p align="center"><sub><b>Recall</b></sub></p></td>
  </tr>
</table>

## Sync and your X account

When you press **Sync bookmarks**, twtdash opens your bookmarks page on X, scrolls it, and reads the posts X loads into that page. It does not ask for your X password or an X API key.

- **It has not been proven on a live account.** The built extension passes its [sync tests](apps/extension/bench/results/x-sim.json) against two simulated copies of x.com, the earlier site and the rebuilt one. That is not the same as the real site.
- **X is changing its site.** This version is built to read both the earlier x.com and the rebuilt one. If X changes its pages again, sync may bring in nothing until twtdash is updated. It says what it found and where it stopped, and does not call a list complete when it can tell that X stopped early. What you already have stays in your browser.
- **X's rules restrict automation, and scrolling the page for you is automation.** They apply to your account, and nobody here can promise how X will treat it. twtdash never posts, likes, follows or deletes anything on X. If X asks it to slow down, it waits and then presses X's own Retry button. If X keeps limiting it or refuses, it stops.
- **It can only save what X loads.** If X stops loading older bookmarks, twtdash can't reach them.

After the first sync, a quick sync stops once it reaches posts you already have. Posts you bookmark on X in this browser are added as you save them; for ones you save on your phone, sync again. If you un-bookmark a post on X in this browser, it also leaves twtdash, unless you gave it a tag, note, star or collection. You can turn that off in Settings.

You can also import your likes, and X Premium bookmark folders become collections.

<details>
<summary>How it works inside</summary>
<br />

```mermaid
flowchart LR
  subgraph tab["x.com tab"]
    direction TB
    main["x-main.content.ts<br/>reads the answers X's page receives"]
    bridge["x-bridge.content<br/>scrolls the page, shows progress"]
    main -- postMessage --> bridge
  end
  bridge -- runtime message --> bg["background.ts<br/>sorts and merges"]
  bg --> db[("IndexedDB<br/>in your browser")]
  db --> ui["Dashboard and popup"]
  ui -. "only if you turn AI on" .-> ai["NVIDIA"]
  ui -. "only if you look up authors" .-> papers["Crossref and DataCite"]
```

twtdash does not change X's requests or send its own to X's API. Scrolling makes X's page load more posts, and twtdash reads the answers. The [parser](apps/extension/src/lib/parse.ts) turns them into saved posts.

</details>

## What leaves your browser

| When | What is sent | To |
|---|---|---|
| You sync | Your bookmarks page is opened and scrolled, so X's page loads more posts | X |
| You look at saved posts | Requests for their pictures, profile photos and videos | X's media servers |
| Once a day while twtdash is open | A request for the latest version number, with nothing from your library. You can turn it off in Settings | twtdash.vercel.app |
| You use voice search | Your voice, while you speak | Your browser's speech service |
| You turn on AI sorting | Each post's ID, text, author, links and link titles, any quoted post and a short description of its media; also the names, descriptions and keywords of your categories | NVIDIA |
| You use Ask with AI on | Your question, up to three earlier questions and answers from the same chat, and up to 12 matching posts with their ID, text, author, link titles, any quoted post, category and saved date | NVIDIA |
| You translate a post | The text of that post | NVIDIA |
| You press **Look up authors** when you cite papers | The DOIs of those papers (for arXiv, ACL Anthology and SSRN papers, made from the paper’s number there), with nothing else from your library | Crossref and DataCite, two public registries of papers |

Like any web request, these show your IP address to the service that receives them. Your notes, tags and collection names are not added to anything sent to AI. twtdash asks before it sends AI the posts you already had. The [privacy policy](https://twtdash.vercel.app/privacy) has the full details.

**Permissions, and why**

| Permission | Why |
|---|---|
| Read and change data on `x.com` and `twitter.com` | To read the posts X loads, scroll your bookmarks page and show the sync panel |
| `storage`, `unlimitedStorage` | To keep a large library on your device |
| `integrate.api.nvidia.com`, optional | Asked only if you turn on AI with your own NVIDIA account |
| Microphone, optional | Asked only when you use voice search |

To report a security problem, read [SECURITY.md](SECURITY.md) first.

## Search operators

| Operator | Example | Finds |
|---|---|---|
| `from:` | `from:mayabuilds` | Posts by an author |
| `cat:` | `cat:ai` | A category |
| `tag:` | `tag:agents` | A tag |
| `in:` | `in:"Read later"` | A collection |
| `has:` | `has:video` | `media` `image` `video` `gif` `link` `poll` `note` `summary` `tags` |
| `is:` | `is:thread` | `thread` `reply` `quote` `long` `article` `starred` `unread` `read` `archived` `liked` |
| `after:` `before:` | `after:30d` | When it was posted: a date, or a time ago |
| `saved:` | `saved:7d` | Saved since then |
| `min_likes:` `min_views:` | `min_likes:1k` | Popular posts |
| `domain:` | `domain:github.com` | A linked site |
| `lang:` | `lang:en` | A language |
| `"…"` `-` `OR` | `"system design" -crypto` | An exact phrase, an exclusion, either word |

Press <kbd>Ctrl</kbd> or <kbd>⌘</kbd> + <kbd>K</kbd> to search from any twtdash screen, and <kbd>?</kbd> for all keyboard shortcuts. <kbd>Alt</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> opens twtdash from any tab.

## What has been tested

All of this ran on made-up posts, not on anyone's real library. The links open the latest recorded results.

| Area | How it was checked |
|---|---|
| Sync | The built extension in Chrome [against a simulated x.com](apps/extension/bench/results/x-sim.json): full and quick sync, interruptions, rate limits, folders, likes and logged-out pages; a [second simulated site](apps/extension/bench/results/x-sim-new.json) for X's rebuilt pages; and [one that misbehaves](apps/extension/bench/results/x-sim-rough.json): late, repeated, empty and changed answers. **Not on a live X account** |
| Library, search, export, Recall, Shelf and the other screens | Unit tests, and [browser tests](apps/extension/bench/results/e2e.json) of the dashboard at desktop, tablet and phone sizes |
| Updating | A library of 20,000 posts with notes, tags and Recall cards, [updated from the version before in Chrome](apps/extension/bench/upgrade.mjs), and every record compared |
| Keyboard use | [Keyboard-only tests](apps/extension/bench/results/keyboard.json) |
| Accessibility | [Automated axe-core checks](apps/extension/bench/results/a11y.json) of 10 screens, light and dark, desktop and phone sizes. Automated checks don't find every problem |
| Sorting | Unit tests and labelled examples. Its accuracy on real libraries has not been measured |
| AI answers, sorting and translation | Requests and errors, using stand-in answers. The quality of real answers has not been measured |

### Speed

Time from an action until the screen shows the result, inside twtdash. **Syncing from X is not included and has not been timed.**

| Action | 10,000 posts | 50,000 posts |
|---|---:|---:|
| Open twtdash: first posts visible | 1.0 s | 1.0 s |
| Open twtdash: whole library loaded | 1.6 s | 3.8 s |
| Search: each key you type | 0.04 s | 0.15 s |
| Star a post | 0.07 s | 0.20 s |
| Jump to the oldest post | 0.08 s | 0.15 s |

Measured in October 2026 on one PC, at full speed, with made-up posts in a production build of the dashboard in headless Chrome. The current version has not been measured again in full. The 10,000-post figures are medians of three runs; the 50,000-post figures are from one run, or two for search. Results vary by about 20% between runs, and a slower computer takes longer. [PERFORMANCE.md](PERFORMANCE.md) has the method, the full results and tests with a slowed-down processor.

## Known limitations

- Sync has not yet been tested on a live X account, and it depends on page data that X can change without notice.
- On Chrome and similar browsers you install and update it by hand. On Firefox it lasts only until a restart.
- It runs in desktop browsers, not on phones and not in Safari. A work computer may block extensions.
- The library lives in one browser profile. It does not sync between computers; use a full backup to move it.
- Search looks for words, not meaning. It finds other forms of a word and forgives small typing mistakes, but a post that uses a different word for the same thing can be missed.
- Voice search does not work in Firefox and needs a connection.
- The eight beta languages were translated by AI and still need review by native speakers.

## For developers

You can read all the source here, but it is not open source: see the [license](#license) before you reuse anything.

```
apps/extension     the extension: WXT, React 19, Tailwind CSS v4, Dexie (Manifest V3)
apps/web           the website and API: Next.js 16
packages/shared    categories, AI prompts, API contract, brand
release/           the built extension
docs/              screenshots and media
```

<details>
<summary>Commands</summary>
<br />

Node 20.9 or later.

```bash
npm run install:all      # install the extension and the website
npm run ext:dev          # Chrome with the extension and hot reload
npm run ext:preview      # the dashboard in a normal tab; add ?demo for sample posts
npm run ext:test         # unit tests
npm run ext:typecheck
npm run ext:zip          # Chrome and Firefox packages
npm run web:dev          # the website on http://localhost:3000
npm run release          # test, package, copy the downloads and build the site
```

Browser tests and benchmarks:

```bash
cd apps/extension
node bench/e2e/run.mjs                 # the dashboard, end to end
node bench/x-sim/run.mjs               # the built extension against a simulated x.com
node bench/qa/a11y.mjs --build         # accessibility
node bench/qa/hindi.mjs                # every main screen in Hindi
node bench/qa/leak.mjs                 # memory use over 1,000 screen visits
node bench/qa/keyboard.mjs             # keyboard only
node bench/run.mjs my-change --runs 3  # speed
node bench/screenshots.mjs             # retake docs/screenshots
```

```bash
cd apps/web
npx next build && npx next start -p 3302   # then, in another terminal:
node tests/site-check.mjs                  # website and API
node tests/lighthouse.mjs                  # Lighthouse
```

After changing a dependency, run `node apps/extension/scripts/third-party-licenses.mjs`.

</details>

## License

twtdash is proprietary software. **All rights reserved.** You may view the source on GitHub and use the official extension, but you may not copy, modify, redistribute, republish or reuse any part of it, its design or its name without written permission. See [LICENSE](LICENSE). The open-source software inside it keeps its own licenses, listed in `THIRD_PARTY_LICENSES.txt` in every build and on the [website](https://twtdash.vercel.app/THIRD_PARTY_LICENSES.txt). To ask about a use, [open an issue](https://github.com/ayushman46/twt/issues).

<p align="center"><sub>twtdash is an independent project and is not affiliated with, endorsed by or sponsored by X Corp. "X" and "Twitter" are trademarks of X Corp.<br />© 2026 ayushman46</sub></p>
