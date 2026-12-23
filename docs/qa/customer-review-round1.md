# Customer review, round 1 — findings and fix streams

Six customer personas used twtdash (dashboard, website, real extension on a simulated x.com) and reported. Scores out of 10: power user 6, Hindi-first student 6, non-technical creator 7, first-time installer 6, principal designer 7, low-vision keyboard/screen-reader user 3. Fix work started in six streams and was interrupted mid-edit. **The tree may not compile: most errors are i18n keys used in code but missing from `src/i18n/en.ts` and `locales/hi.ts`.** Each stream finishes its own files.

## House rules (every stream)
- **Bar:** best product in its market. Linear / Raycast / Stripe level craft. Calm, honest, fast.
- **Visual direction:** neutral warm greys, one indigo accent (`--accent`), hairline borders, Geist, lucide icons at stroke 1.75. **Never:** gradients, glows, blur, emoji as UI icons or decoration, sparkles, greeting copy, rainbow colours. One filled primary button per viewport.
- **Copy:** plain and specific, for a non-technical Indian user first. Never show raw developer errors.
- **i18n (extension):** every visible string goes through `src/i18n/en.ts` (typed source) with a natural Hindi value in `src/i18n/locales/hi.ts` (conversational, everyday loanwords, "…करें", पोस्ट is feminine). Don't add keys to the 8 beta locales. Changing a key's placeholders breaks the i18n test for locales that have it: add a new key and delete the old one from all locales instead.
- **Accessibility:** axe stays at 0 violations; every control has a name, visible focus and keyboard support.
- **Shared checkout:** several agents edit at once. Edit only your stream's files, plus `en.ts`/`hi.ts` (add keys next to related ones; never reformat them; re-read and retry if an edit fails). If a type error or test failure is in another stream's file, wait and rerun; don't fix it. No commits, pushes or deploys. Never invent facts (company names, emails, prices, testimonials, user counts).
- **Verify** (from `apps/extension`, with your own `QA_SCRATCH=<your scratch folder>` on every `node bench/...` command): `npx tsc --noEmit`, `npx vitest run`, `node bench/e2e/run.mjs [--only=groups]`, `node bench/qa/a11y.mjs --build`, `node bench/qa/hindi.mjs --build`. Take Puppeteer screenshots (helpers in `bench/e2e/lib`, preview `?demo`) in dark and light at 1440, 1024 and 390, and look at them with the Read tool. Website: `npx tsc --noEmit`, `npx eslint .`, `npx next build`, `node tests/site-check.mjs http://localhost:<port>`.
- **Report:** per finding ID fixed / partly / skipped with one line; files changed; test counts; decisions the owner must make.

## Findings by stream

### A. Accessibility, keyboard and library
Files: `views/LibraryView.tsx`, `components/{DetailPanel,BulkBar,CommandPalette,TweetCard,TweetParts,Layouts,TweetText,VirtualMasonry,Dialogs,BookmarkMenu,CollectionGlyph,TagCombobox}.tsx`, `components/ui/overlays.tsx`, `entrypoints/dashboard/App.tsx`, `store/ui.ts`, `lib/{library-ops,undo}.ts`, new `bench/qa/keyboard.mjs`.
- M-01 Opening a post must move focus into the detail panel (real modal: trap, Escape returns focus to the card, h2 + aria-labelledby). j/k inside the panel keeps working.
- M-02 Bulk bar before the results in DOM order, `role="toolbar"`, count in `role="status"`, Shift+E archives the selection.
- M-03 Library key handler must ignore events from buttons, links, inputs, menus (Enter was hijacked).
- M-04 Mobile/zoom drawer is a modal dialog (focus in, Escape, aria-expanded).
- M-05 Dialogs: `max-h-[calc(100dvh-2rem)] overflow-y-auto`, sticky footer.
- M-06 Forced colours: checkbox tick only when checked; selected states survive.
- M-07 Visible highlight for the active palette/menu item; 2px focus ring on cards and the tag input.
- M-08 LazyTip must not remount the button on focus.
- M-10 Restore focus after palette, panel, dialogs, undo; focus h1/main on route change.
- M-11 `lang` and `dir="auto"` on post text.
- M-13 Skip link to `<main id="main">`.
- M-14 One sr-only live region (results count, "5 selected", tag added, note saved, starred, archived) and a translated `document.title` per route.
- M-15 Cards: list semantics, sr-only heading "Author, time", labelled metrics, fixed checkbox name, `<time dateTime>`, aria-pressed on Star.
- M-16 Roving tabindex with real focus for j/k; store flag to turn off single-key shortcuts.
- M-17 Action toasts last 10 s; Ctrl/⌘+Z undo; shortcuts dialog lists it.
- M-20/21/23 Palette has a name; collection dialog uses radiogroups and a visible Name label; `<Kbd>` aria-hidden.
- D-01 Collections: ~24 lucide icons instead of emoji, no colour row (legacy emoji still render).
- P-03/D-08 Palette ranks commands, pages, collections, categories first; "Search for…" last; max 5 posts; commands for layout, density, language, theme.
- P-04 s/r/e act on the selection when there is one. P-05/D-19 single archive shows "Archived · Undo". P-12 Shift+click range, Shift+J/K, Ctrl+A. P-13 keys t/n/m/z/d; help lists every g-chord.
- P-14/A-11 Tag combobox (first suggestion highlighted, Enter picks, "Create #x", counts); rename tag in a dialog; delete tag with Undo.
- P-10/D-11 List aligned to the toolbar grid; compact density (36px rows) wired to `settings.density`.
- D-07 Checkbox replaces the avatar in its slot (no overlap). D-17 neutral verified badge, 6px unread dot at the card edge. D-16 table: fixed leading slot, 40px rows, visible hover. D-18 one verified colour.
- A-13 "Add to collection" label, "4 posts added to X · Undo", collection chip on cards. A-25 tooltips on icon-only buttons. R-13 detail header fits 360px. D-25 filters popover 420px wide. D-28 "Gallery" everywhere; `x` with nothing focused toggles select mode. D-29 no fade replay on filter; star pop 1→1.15→1.
- A-09 Filters popover gets point-and-click pickers (Category, Tag, Collection, Author, Saved date, Has); operator list under "Advanced search"; placeholder "Search posts, people, notes and tags".
- Search already returns `scores.partial`; `lib/scan-search.ts` and `lib/crossscript.ts` belong to the coordinator.

### B. Visual system and chrome
Files: `styles/globals.css`, `components/ui/{primitives,segmented}.tsx`, `components/{Sidebar,DemoBanner,Brand,ColumnChart}.tsx`, `views/{HomeView,InsightsView}.tsx`.
- D-03 `--hover`/`--active` tokens (light `rgb(17 17 17/.045)` and `/.075`; dark `rgb(255 255 255/.05)` and `/.08`) used by ghost buttons, nav, chips, rows.
- M-07/D-21 Solid-accent 2px focus ring with 1px offset; dark primary fill `--accent-fill: #5566e8` with white text.
- M-06 Global forced-colours rules for switches, pressed/selected/current states, buttons, chart bars.
- D-30 `::selection` in indigo; faint only for placeholders/disabled; lucide stroke 1.75 globally.
- D-04 One `<Segmented>` (h-8 container, h-7 items, selected `bg-panel-3 text-fg`, radiogroup with arrows) used everywhere.
- D-10 Type scale 11/12/13/14/16/24; one `PageHeader` at the same x/y on every route. D-15 one `<Stat>`; joined strip.
- D-06 Insights bars `Math.min(44, band*0.62)`, 4px top radius, partial month in accent-soft with outline.
- D-02 One primary button per viewport on Home; Button `lg` radius 8px.
- D-22 Sidebar aligned to x=22, one gear, one-line Pro row, no duplicate search. A-10 "+" for collections always visible, "+ New collection" row, Collections above Categories. R-09 language toggle next to the theme toggle. D-13/P-22 collapsible sidebar / icon rail below 1280.
- D-12/A-24 Hide keycaps under `(pointer: coarse)`. R-12 `:lang(hi)` size bumps. R-11 no mid-word truncation of KPIs. A-20 Rediscover cards `items-start`. D-14 empty states always PageHeader + EmptyState.

### C. Settings, pricing, AI setup, export
Files: `views/SettingsView.tsx`, `lib/{export,zip,pricing,update-check,ai-config,license}.ts`, `packages/shared/src/brand.ts`.
- K-06 In-app Pro price in ₹ for Indian users (same rule as the website head script), ₹/$ toggle, no literal `$` in strings.
- A-02 Tab "AI features"; Pro first and easiest; mode changes only after a key/licence is saved; `#/settings/ai?setup=nvidia` deep link. A-03 three plain steps for the free NVIDIA key; model under "Advanced".
- A-16 Plain-language labels (summaries not gists; "Remove here when I un-bookmark on X"; "Also save posts I like on X"; "Sort again"). No emoji in copy.
- P-19/D-01/D-23 Categories: CategoryGlyph tiles, no colour dots, 44px collapsed rows with expand, reorder buttons. D-13 horizontal tabs below 1280; rows `grid-cols-[1fr_auto]`.
- M-12 Language select must not apply on every arrow key. M-19 segmented controls with arrow keys. R-14 active mobile tab scrolled into view.
- P-16 Backup includes Recall progress and non-secret settings; import says "3 new · 61 updated".
- A-04/05/14 CSV: "Post" column first, readable headers, local dates, Yes/No, comma tags, scoped file names; collection Markdown with title, description, images, clean links; "Exported N posts" toast; "Copy for Notion"; optional Obsidian zip.
- Update check: daily `GET https://twtdash.vercel.app/api/version`, "Update available" row in About.
- Density, single-key-shortcut and sidebar toggles (flags come from streams A and B).

### D. Sync honesty and data safety
Files: `entrypoints/background.ts`, `entrypoints/x-bridge.content/*`, `entrypoints/popup/*`, `components/SyncControl.tsx`, `lib/{messages,storage,actions,ingest,wipe,sync-status}.ts`, `views/WelcomeView.tsx`, `i18n/overlay-en.ts`, `preview/main.tsx`, `bench/x-sim/*`.
- K-01 An interrupted first import must resume as a full sync and never say "up to date" early ("58 imported · import was interrupted · Resume import").
- K-02 Failed/stopped runs are shown with reason and action; no "Synced today" or "Connected" after a failure. K-03 Hidden X tab = "Paused — keep the X tab in front".
- K-08 Dismiss the "Opening X…" toast, show the result, leave Welcome after the first successful sync. K-09 Sample-data button hidden once posts exist. K-10 reuse the X tab. K-11 "See N new bookmarks" opens the library with no query. K-12 logged-out overlay: "Log in to X" / "Try again".
- K-13 "Delete everything" really deletes everything, with an in-app dialog. A-07 Un-bookmarking on X keeps posts that have notes, tags, a star or collections.
- K-15 X toast without emoji, shown immediately, 5 s, Undo. K-16 overlay fully translated.
- P-17 `send()` turns a missing response into a friendly error; never a raw exception in a toast.
- D-02 Sync is a real split button; D-14 labels "Sync bookmarks" then "Sync", "Full resync", "Explore sample data". D-27 popup icons and "Alt+Shift+S". Welcome: "never asks for your X password"; "Private by design" links to `/privacy#permissions`.

### E. Recall, Wrapped, Shelf, Ask and Hindi
Files: `views/{RecallView,ShelfView,AskView,WrappedView}.tsx`, `components/{ShareCard,VoiceSearchButton,TranslateButton,RecallWidget,ShelfWidget}.tsx`, `lib/{recall,wrapped,wrapped-text,resources,format}.ts`, `hi.ts` values.
- D-05 Recall card never sliced by the sticky bar; bar at a stable y. P-09 "Again" today, "Good" ~3 days then 7/14, real interval on each button; hide a 0 streak; "Got it, don't show again". M-09 note textarea scrolled into view.
- R-05 Wrapped fully in the UI language, one number format, a sports persona, WhatsApp share. R-06 nothing under the bottom nav at 1366×768. D-24 headings in fg only, hour bars, one `fmtHour()`, deterministic top category. A-22 no repeated fact; slide 1 doesn't auto-advance.
- A-17 Shelf wording for everyone, tabs by count, sane titles. D-26 avatars ≥20px, no dead space. A-05 local dates.
- D-20 Ask composer with a top border and spacer. A-02 Ask card: "Try Pro — ₹99/month" (from `lib/pricing.ts`) then "Use a free NVIDIA key".
- R-08 Voice and translate follow the UI language. R-10 Hindi dates and times ("29 अक्टूबर 2026, शाम 5:35", "5 महीने पहले"). Hindi wording fixes: समरी not सार, रिक्वेस्ट not अनुरोध, "अपने बुकमार्क में खोजें", "अभी पढ़नी बाकी हैं", "सैंपल पोस्ट (असली नहीं)".
- D-04/D-14 neutral Segmented and PageHeader + EmptyState on these screens.

### F. Website
Files: `apps/web/**`, root `package.json` release script.
- K-04 Honest CTA ("Download for Chrome" + "Manual install · 2 minutes"), SHA-256 per zip, `/api/version`, `/install#update`. K-07 Pro button never links to itself. K-05 publisher/support/grievance placeholders in `lib/site.ts` (never invented). K-14 "Permissions in plain words" at `/privacy#permissions`. K-17 correct category count and first-run steps. R-07 reassuring, illustrated install guide. R-16 Devanagari loanwords in Hindi. `/hi/privacy`. M-24/M-18 mobile menu focus and scroll padding.
- D-31 The hero must show the real product (real captures, light/dark), a shorter page, 8px radii.

## Needs the owner
Publisher name, support email, DPDP grievance contact; Chrome Web Store listing; checkout URL; student pricing; production deploy.
