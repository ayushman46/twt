/**
 * The pictures of the product that the website uses, and what makes one good
 * enough to publish. Used by capture-product.mjs and tests/unit/site.test.mjs.
 */

/**
 * The screens the site shows. `clip: "main"` keeps only the content column
 * (no sidebar) in the wide capture, so the UI stays readable in a half-width slot.
 * `wall` marks screens that are a wall of cards, which need a gap between them.
 */
const SCREENS = [
  { name: "library", hash: "#/library/all", wall: true },
  { name: "recall", hash: "#/recall", clip: "main" },
  { name: "shelf", hash: "#/shelf", clip: "main" },
];

/** Every screen in English and again with the interface in Hindi ("<name>-hi"), plus the India section's image. */
export const SHOTS = [
  ...SCREENS,
  ...SCREENS.map((s) => ({ ...s, name: `${s.name}-hi`, lang: "hi" })),
  // Hindi interface, searching for posts written in Hindi (the `lang:` operator).
  { name: "india-hi", hash: `#/library/all?q=${encodeURIComponent("lang:hi")}`, lang: "hi", clip: "main", wall: true },
];

export const FORMATS = {
  wide: { width: 1280, height: 800 },
  narrow: { width: 430, height: 640 },
};
export const THEMES = ["dark", "light"];

/** The files of one shot. */
export const filesOf = (name) =>
  Object.keys(FORMATS).flatMap((format) => THEMES.flatMap((theme) => [1, 2].map((scale) => `${name}-${format}-${theme}-${scale}x.webp`)));

/** Exactly the files public/media/product should hold: nothing missing, nothing left over. */
export const imageFiles = () => SHOTS.flatMap((s) => filesOf(s.name)).sort();

/* -------------------------------------------------------------------------- */
/* Is the screen ready to be photographed?                                     */
/* -------------------------------------------------------------------------- */

/** Smallest gap between two cards in a column of a card wall (the app uses 12px). */
const MIN_GAP = 8;

/** Runs in the page: where everything is. Self-contained, because puppeteer sends its source to the browser. */
export function readLayout() {
  const rect = (el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  };
  const inWindow = (r) => r.right > r.left && r.bottom > r.top && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
  const label = (el) => (el.textContent ?? "").trim().replace(/\s+/g, " ").slice(0, 40);

  const main = document.querySelector("main");
  if (!main) return { main: null, tiles: [], covered: [], overhang: [], pictures: [], loading: 0 };

  // Cards, shelf items, the Recall post: the outermost of each.
  const selector = "[data-vkey], [role=listitem], article";
  const tiles = [...main.querySelectorAll(selector)].filter((el) => !el.parentElement?.closest(selector) && inWindow(el.getBoundingClientRect()));

  const covered = [];
  for (const el of tiles) {
    const r = el.getBoundingClientRect();
    const x = (r.left + r.right) / 2;
    const y = (Math.max(r.top, 0) + Math.min(r.bottom, innerHeight)) / 2;
    const top = document.elementFromPoint(x, y);
    // The phone's own bar at the bottom and the page bar may lie over the wall; a dialog, a toast or another card may not.
    if (top && !el.contains(top) && !top.contains(el) && !top.closest("nav, header")) covered.push(label(el));
  }

  const edge = main.getBoundingClientRect().right;
  const overhang = [];
  for (const el of main.querySelectorAll("h1, h2, h3, p, a, button, input, img")) {
    const r = el.getBoundingClientRect();
    if (!inWindow(r) || r.right <= edge + 1) continue;
    let scrolls = false;
    for (let p = el.parentElement; p && p !== main; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") scrolls = true;
    if (!scrolls) overhang.push(label(el) || el.tagName.toLowerCase());
  }

  return {
    main: rect(main),
    tiles: tiles.map((el) => ({ ...rect(el), label: label(el) })),
    covered,
    overhang,
    pictures: [...document.images].filter((img) => inWindow(img.getBoundingClientRect()) && !(img.complete && img.naturalWidth > 0)).map((img) => img.currentSrc.slice(0, 80)),
    loading: main.querySelectorAll(".skeleton, [aria-busy=true]").length,
  };
}

/** Runs in the page, right before the picture: notes in window.__moved if the window or a card changes size or place. */
export function watchLayout() {
  window.__moved = "";
  window.addEventListener("resize", () => (window.__moved ||= "the window was resized"));
  new MutationObserver(() => (window.__moved ||= "cards were laid out again")).observe(document.querySelector("main"), {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["style"],
  });
}

/** What is wrong with a screen, in words; empty when it can be photographed. */
export function layoutProblems(layout, { wall = false } = {}) {
  if (!layout.main) return ["there is no <main>"];
  const problems = [];
  const { main, tiles } = layout;
  if (layout.loading) problems.push(`${layout.loading} parts are still loading`);
  if (!tiles.length) problems.push("blank: no card or item is on screen");
  for (const t of tiles) {
    if (t.right > main.right + 1 || t.left < main.left - 1) problems.push(`clipped: "${t.label}" runs past the edge of the page`);
  }
  for (const text of layout.overhang) problems.push(`clipped: "${text}" runs past the edge of the page`);
  for (const text of layout.covered) problems.push(`covered: something lies over "${text}"`);
  for (let i = 0; i < tiles.length; i++) {
    for (let j = i + 1; j < tiles.length; j++) {
      const a = tiles[i];
      const b = tiles[j];
      if (Math.min(a.right, b.right) - Math.max(a.left, b.left) <= 1) continue;
      const gap = Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom);
      if (gap < -1) problems.push(`overlap: "${a.label}" and "${b.label}"`);
      else if (wall && gap < MIN_GAP) problems.push(`no gap between "${a.label}" and "${b.label}"`);
    }
  }
  for (const src of layout.pictures) problems.push(`picture not loaded: ${src}`);
  return problems;
}

/* -------------------------------------------------------------------------- */
/* Is the picture itself any good?                                             */
/* -------------------------------------------------------------------------- */

/** Share of the picture's height that may be one flat band. Good captures stay under 0.25; an empty page is about 0.85. */
export const MAX_EMPTY = 0.4;

/** The tallest band of rows with nothing drawn on them, as a share of the height. `pixels`: one grey byte per pixel. */
export function emptyShare(pixels, width, height) {
  let run = 0;
  let longest = 0;
  for (let y = 0; y < height; y++) {
    let low = 255;
    let high = 0;
    // The outermost pixels are the sheet's own edge.
    for (let x = 8; x < width - 8; x++) {
      const v = pixels[y * width + x];
      if (v < low) low = v;
      if (v > high) high = v;
    }
    run = high - low < 14 ? run + 1 : 0;
    if (run > longest) longest = run;
  }
  return longest / height;
}

/**
 * True when the page's right margin is there in a picture of the content column, taken at 2x: nothing is drawn
 * in the strip between 10 and 24px from the edge. The bars at the top (120px) may use it, so they don't count.
 */
export function hasRightMargin(pixels, width, height) {
  let inked = 0;
  for (let y = 240; y < height; y++) {
    let low = 255;
    let high = 0;
    for (let x = width - 48; x < width - 20; x++) {
      const v = pixels[y * width + x];
      if (v < low) low = v;
      if (v > high) high = v;
    }
    const middle = pixels[y * width + width - 34];
    // A card's own tone is flat: compare it with the page's margin on the left as well.
    if (high - low >= 14 || Math.abs(middle - pixels[y * width + 34]) >= 3) inked++;
  }
  return inked < height * 0.01;
}

/** Least share of the film's still that must show something sharp. A blurred background with one word on it has about 0.05. */
export const MIN_DETAIL = 0.3;

/** Share of 16px squares with a sharp edge in them (text, cards, pictures), which a blurred frame hasn't. */
export function sharpShare(pixels, width, height) {
  let sharp = 0;
  let squares = 0;
  for (let top = 0; top + 16 <= height; top += 16) {
    for (let left = 0; left + 16 < width; left += 16) {
      squares++;
      let edge = 0;
      for (let y = top; y < top + 16; y++) {
        for (let x = left; x < left + 16; x++) edge = Math.max(edge, Math.abs(pixels[y * width + x] - pixels[y * width + x + 1]));
      }
      if (edge >= 24) sharp++;
    }
  }
  return sharp / squares;
}
