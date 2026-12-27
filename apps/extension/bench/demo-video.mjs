#!/usr/bin/env node
/**
 * Make the silent product video used in the README.
 *   node bench/demo-video.mjs [--skip-build] [--out=DIR] [--keep=DIR]
 *
 * Uses the production preview build with the sample library. The app is really operated in headless Chrome:
 * every state on screen is a screenshot taken after a real click or key, at three times the size. A second page
 * then draws the frames one by one with a camera, a pointer and a caption, so timing never depends on the machine.
 * Nothing here reaches the network: requests that leave the local server are refused, and "Look up authors" is
 * answered by a stand-in for DataCite that holds the paper's real title, year and eight authors. The email window is drawn here and belongs to no program;
 * the text in it is what "Copy as list" put on the clipboard.
 *
 *   docs/media/twtdash-demo.mp4    (H.264, no sound, faststart)
 *   docs/media/demo-poster.webp    (one frame with a play button)
 * --out writes both somewhere else; --keep also keeps the screenshots. Needs ffmpeg on PATH.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';
import sharp from 'sharp';
import { arg, CHROME, PREVIEW_DIST, sleep } from './e2e/lib/env.mjs';
import { buildPreview, serveStatic } from './e2e/lib/server.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const media = resolve(String(arg('out', resolve(here, '../../../docs/media'))));
const W = 1440, STRIP = 104, FPS = 30; // the picture: the app, and a strip below it for the caption
const APP = { w: 1200, h: 720 }, H = (W * APP.h) / APP.w + STRIP;
const NOW = Date.UTC(2026, 11, 27, 4, 30); // every run shows the same dates

// As DataCite answers for 10.48550/arXiv.1706.03762, shortened (see src/lib/__tests__/paper-lookup.test.ts), with all eight authors.
const AUTHORS = [['Ashish', 'Vaswani'], ['Noam', 'Shazeer'], ['Niki', 'Parmar'], ['Jakob', 'Uszkoreit'], ['Llion', 'Jones'], ['Aidan N.', 'Gomez'], ['Lukasz', 'Kaiser'], ['Illia', 'Polosukhin']];
const ATTENTION = { data: { id: '10.48550/arxiv.1706.03762', attributes: { doi: '10.48550/arxiv.1706.03762', titles: [{ title: 'Attention Is All You Need' }], container: {}, publisher: 'arXiv', publicationYear: 2017, types: { resourceTypeGeneral: 'Preprint' }, creators: AUTHORS.map(([givenName, familyName]) => ({ name: `${familyName}, ${givenName}`, nameType: 'Personal', givenName, familyName })) } } };

mkdirSync(media, { recursive: true });
buildPreview({ skip: process.argv.includes('--skip-build') });
const work = mkdtempSync(join(tmpdir(), 'twtdash-demo-'));
const stills = arg('keep') ? resolve(String(arg('keep'))) : join(work, 'stills');
mkdirSync(stills, { recursive: true });
const app = await serveStatic(PREVIEW_DIST, 5350);
const files = await serveStatic(stills, 5360);
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, userDataDir: join(work, 'profile'), args: ['--no-first-run', '--hide-scrollbars', '--lang=en-US'] });

/* ---------- 1. Operate the app and write down what happens when ---------- */
const film = { shots: [], cams: [], hands: [], presses: [], typing: [], captions: [], sheet: null, mail: null, dark: Infinity, end: 0, poster: 0 };
const WHOLE = { x: APP.w / 2, y: APP.h / 2, zoom: 1 };
let t = 0;

async function operate() {
  const page = await browser.newPage();
  await page.setViewport({ width: APP.w, height: APP.h, deviceScaleFactor: 3 });
  await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }, { name: 'prefers-reduced-motion', value: 'reduce' }]);
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = new URL(req.url());
    if (u.origin === new URL(app.url).origin || /^(data|blob):$/.test(u.protocol)) return void req.continue();
    if (u.hostname === 'api.datacite.org' && u.pathname.toLowerCase().endsWith('1706.03762')) return void req.respond({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(ATTENTION) });
    return void req.abort();
  });
  page.on('pageerror', (e) => { throw e; });
  await page.evaluateOnNewDocument((now) => {
    const Real = Date, start = Real.now();
    window.Date = class extends Real {
      constructor(...a) { if (a.length) super(...a); else super(window.Date.now()); }
      static now() { return now + (Real.now() - start); }
    };
    window.__copied = '';
    navigator.clipboard.writeText = async (x) => void (window.__copied = x);
    navigator.clipboard.write = async ([item]) => void (window.__rich = await (await item.getType('text/html')).text());
  }, NOW);
  await page.goto(`${app.url}?demo&theme=light&sync=synced#/home`, { waitUntil: 'networkidle2', timeout: 120_000 });
  await page.waitForSelector('main input[type="search"]');
  await page.addStyleTag({ content: '*{caret-animation:manual!important}' }); // the text cursor never blinks off in a still
  await page.evaluate(() => document.fonts.ready);
  await sleep(1500);

  let n = 0;
  /** What the app shows now appears at time t, over `fade` seconds. */
  const shot = async (fade = 0, settle = 350) => {
    await sleep(settle);
    const file = `${String(n++).padStart(3, '0')}.png`;
    await page.screenshot({ path: join(stills, file) });
    film.shots.push({ t, file, fade });
  };
  const hold = (s) => void (t += s);
  const cam = (to, dur = 1.1) => void film.cams.push({ t, dur, ...to });
  const caption = (text) => void film.captions.push({ t, text });
  /** The first visible element that matches, scrolled to nowhere: what is not on screen cannot be filmed. */
  const box = async (sel, re) => {
    const r = await page.evaluate((s, src) => {
      const e = [...document.querySelectorAll(s)].find((x) => x.getBoundingClientRect().width > 0 && (!src || new RegExp(src, 'i').test(`${x.textContent} ${x.getAttribute('aria-label') ?? ''}`)));
      if (!e) return null;
      const b = e.getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    }, sel, re?.source);
    if (!r) throw new Error(`demo: nothing matches ${sel} ${re ?? ''}`);
    return r;
  };
  const on = (r, zoom, dx = 0, dy = 0) => ({ x: r.x + r.w / 2 + dx, y: r.y + r.h / 2 + dy, zoom });
  /** Pointer to a place in the box (0..1), arriving after `dur`; the hover state of the app comes with it. */
  const point = async (r, dur = 0.8, fx = 0.5, fy = 0.5) => {
    const x = r.x + r.w * fx, y = r.y + r.h * fy;
    film.hands.push({ t, dur, x, y });
    await page.mouse.move(x, y);
    hold(dur);
    await shot(0.1, 150);
  };
  const press = async (fade = 0.2, settle = 500) => {
    film.presses.push(t);
    await page.mouse.down();
    await page.mouse.up();
    hold(0.1);
    await shot(fade, settle);
  };
  /** One still per letter. The pointer is away while someone types, as in most systems. */
  const type = async (text, step = 0.055) => {
    const from = t;
    for (const [i, ch] of [...text].entries()) {
      await page.keyboard.type(ch);
      hold(step * (ch === ' ' ? 1.5 : 0.8 + 0.1 * ((i * 7) % 5)));
      await shot(0, 40);
    }
    film.typing.push([from, t + 0.3]);
  };

  // Search with a half-remembered sentence
  film.hands.push({ t: 0, dur: 0, x: 820, y: 470 });
  film.cams.push({ t: 0, dur: 0, ...WHOLE });
  caption('Search with a whole sentence');
  await shot();
  hold(0.7);
  const field = await box('main input[type="search"]');
  cam({ x: 445, y: 232, zoom: 1.55 }, 1.2);
  await point(field, 1.0, 0.45);
  await press(0.12);
  hold(0.25);
  await type('what was that post about walking after dinner');
  film.hands.push({ t: t - 0.3, dur: 0, x: 640, y: 470 }); // moved while it is away, so it does not come back on top of the post
  await page.mouse.move(640, 470);
  hold(0.45);
  await page.keyboard.press('Enter');
  await page.waitForSelector('main [data-id]');
  await page.evaluate(() => document.activeElement?.blur());
  const card = await box('main [data-id]');
  await shot(0.2, 700);
  cam(on(card, 2.15, 40, 0), 1.1);
  hold(1.4);
  film.poster = t;
  hold(1.2);

  // Notes and tags
  caption('Add a note and tags');
  await point(card, 0.6, 0.42, 0.2);
  await press(0.25, 700);
  const pane = await box('textarea');
  cam({ x: APP.w, y: pane.y - 40, zoom: 1.95 }, 1.1);
  hold(0.3);
  await point(pane, 0.9, 0.35, 0.4);
  await press(0.12);
  await type('Start in January');
  hold(0.5);
  await point(await box('input[placeholder^="Add tag"], aside button, [role="dialog"] button, label', /add tags?/), 0.6, 0.3);
  await press(0.12);
  await type('habits', 0.075);
  hold(0.2);
  await page.keyboard.press('Enter');
  await page.evaluate(() => document.activeElement?.blur());
  await shot(0.12);
  hold(1.2);
  cam(WHOLE, 1.0);
  hold(0.8);
  await page.keyboard.press('Escape');
  await shot(0.2);

  // Shelf
  caption('Shelf: the links in your posts, as a reading list');
  await point(await box('button, a', /^\s*Shelf\s*$/), 0.8);
  await press(0.25, 900);
  hold(1.0);
  const kinds = 'main nav[aria-label="Show one kind of link"] a';
  await point(await box(kinds, /^\s*Research/), 0.8);
  await press(0.2, 700);
  const paper = await box('main [data-link="arxiv:1706.03762"]');
  cam(on(paper, 2.1, -65, 0), 1.0);
  hold(0.3);
  await point(await box('main [data-link] button', /Shared by 2 people/), 0.9, 0.6, 0.9);
  hold(1.3);

  // Cite with authors
  caption('Cite a paper, with its authors');
  cam({ x: 700, y: 300, zoom: 1.2 }, 0.9);
  await point(await box('main button', /^\s*Select\b/), 0.8);
  await press(0.12);
  await point(paper, 0.7, 0.3, 0.2);
  await press(0.12);
  const bar = await box('[data-bulk] button', /^\s*Cite/);
  cam({ x: 700, y: 420, zoom: 1.2 }, 0.8);
  await point(bar, 0.8);
  await press(0.2, 700);
  const dialog = await box('[role="dialog"]');
  cam(on(dialog, 1.65), 0.8);
  await point(await box('[role="dialog"] button', /Look up authors/), 0.9);
  await press(0.15, 100);
  await page.waitForFunction(() => /has authors/.test(document.querySelector('[data-cite-count]')?.textContent ?? ''), { timeout: 20_000 });
  hold(0.2);
  await shot(0.2);
  hold(0.4);
  await point(await box('[role="dialog"] button', /^\s*Copy as BibTeX/), 0.6);
  await press(0.15, 600);
  const bib = await page.evaluate(() => window.__copied);
  if (AUTHORS.some(([, family]) => !bib.includes(family))) throw new Error(`demo: the citation lacks an author\n${bib}`);
  hold(0.35);
  film.sheet = { from: t, to: t + 2.6, text: bib };
  hold(2.4);
  await page.keyboard.press('Escape');
  await page.evaluate(() => (location.hash = '#/recall'));
  film.cams.push({ t: t - 0.2, dur: 0, ...WHOLE });
  await page.mouse.move(700, 660);
  film.hands.push({ t: t - 0.2, dur: 0, x: 760, y: 560 });
  await shot(0, 5000); // the message "Copied" is gone by then
  hold(0.3);

  // Recall
  caption('Recall: a few saved posts a day');
  cam({ x: 620, y: APP.h, zoom: 1.3 }, 1.1);
  hold(0.6);
  await point(await box('main button', /^\s*Got it/), 0.8, 0.6);
  hold(0.3);
  await press(0.25, 900);
  hold(0.8);

  // Copy as list: two posts, pasted into an email. The window is drawn below; what is in it is what the app copied.
  caption('Copy as list, and paste it in an email');
  await page.evaluate(() => (location.hash = '#/library/all'));
  film.cams.push({ t, dur: 0, x: 600, y: 200, zoom: 1.12 });
  film.hands.push({ t, dur: 0, x: 980, y: 210 });
  await page.mouse.move(980, 210);
  await shot(0, 1500);
  hold(0.2);
  await point(await box('main button', /^\s*Select\b/), 0.6);
  await press(0.12);
  const two = await page.evaluate(() => [...document.querySelectorAll('main [data-id]')].slice(0, 2).map((e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; }));
  for (const post of two) { await point(post, 0.5, 0.45, 0.35); await press(0.1); }
  const out = await box('[data-bulk] button[aria-label]', /^\s*Export/);
  cam({ x: out.x - 20, y: APP.h, zoom: 1.75 }, 0.7);
  await point(out, 0.7);
  await press(0.15);
  await point(await box('[role="menuitem"]', /^\s*Copy as list/), 0.5, 0.4);
  await press(0.12);
  hold(0.15);
  // Each paragraph as { quote, runs: [text, 'b' | 'a' | ''] }
  const mail = await page.evaluate(() => [...new DOMParser().parseFromString(window.__rich ?? '', 'text/html').querySelectorAll('p')].map((p) => ({ quote: Boolean(p.closest('blockquote')), runs: [...p.childNodes].map((n) => [n.textContent, n.nodeName === 'STRONG' ? 'b' : n.nodeName === 'A' ? 'a' : '']) })));
  if (mail.filter((p) => p.quote).length < 2) throw new Error('demo: nothing was copied as a list');
  film.mail = { from: t, to: t + 2.8, body: mail };
  hold(2.6);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  film.cams.push({ t: t - 0.2, dur: 0, ...WHOLE });
  await page.evaluate(() => document.activeElement?.blur());
  await page.mouse.move(700, 660);
  film.hands.push({ t: t - 0.2, dur: 0, x: 420, y: 470 });
  await shot(0, 5000);

  // Dark
  caption('Light or dark');
  hold(0.3);
  await point(await box('button[aria-label="Toggle theme"]'), 0.8);
  await press(0.35, 700);
  film.dark = film.shots.at(-1).t;
  hold(1.4);
  film.end = t;
  t += 2.6;
  await page.close();
}

/* ---------- 2. Draw it, frame by frame (runs inside the second page) ---------- */
function painter({ film, W, H, STRIP, APP, base }) {
  const canvas = document.body.appendChild(document.createElement('canvas'));
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d', { alpha: false }), AH = H - STRIP, K = W / APP.w;
  g.imageSmoothingQuality = 'high';
  const clamp = (x) => Math.min(1, Math.max(0, x)), ease = (x) => { const p = clamp(x); return p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2; }, mix = (a, b, p) => a + (b - a) * p;
  const font = (px, w = 500) => `${w} ${px}px "Geist Variable", ui-sans-serif, system-ui, sans-serif`;
  const cache = new Map();
  const load = async (f) => {
    if (!cache.has(f)) {
      cache.set(f, await createImageBitmap(await (await fetch(base + f)).blob()));
      if (cache.size > 5) { const [k, b] = cache.entries().next().value; b.close(); cache.delete(k); }
    }
    return cache.get(f);
  };
  /** Follows a list of moves; a move that starts early takes over from where the last one is. */
  const follow = (list, now, keys) => {
    let v = list[0];
    for (const m of list.slice(1)) {
      if (now < m.t) break;
      const p = m.dur ? ease((now - m.t) / m.dur) : 1;
      v = Object.fromEntries(keys.map((k) => [k, k === 'zoom' ? Math.exp(mix(Math.log(v[k]), Math.log(m[k]), p)) : mix(v[k], m[k], p)]));
    }
    return v;
  };
  const arrow = new Path2D('M0 0 V17.2 L4.1 13.4 L6.7 19.4 L9.6 18.2 L7 12.3 H12.6 Z');
  const mark = (x, y, s) => {
    g.save(); g.translate(x, y); g.scale(s / 128, s / 128);
    g.fillStyle = '#3D5BD9'; g.beginPath(); g.roundRect(0, 0, 128, 128, 28); g.fill();
    g.fillStyle = '#fff'; g.translate(-2, 0); g.fill(new Path2D('M44 24h44a7 7 0 0 1 7 7v71.2a3.2 3.2 0 0 1-5 2.6L66 88 42 104.8a3.2 3.2 0 0 1-5-2.6V31a7 7 0 0 1 7-7z')); g.translate(2, 0);
    g.fillStyle = '#3D5BD9'; g.beginPath(); g.roundRect(52, 49, 24, 9, 4.5); g.fill(); g.restore();
  };
  const sheet = (now) => {
    const s = film.sheet, a = clamp(Math.min((now - s.from) / 0.25, (s.to - now) / 0.2));
    if (now < s.from || now >= s.to) return;
    g.globalAlpha = a; g.fillStyle = '#F4F5F7'; g.fillRect(0, 0, W, AH);
    g.fillStyle = '#6B6F78'; g.font = font(30); g.textBaseline = 'alphabetic'; g.fillText('What was copied, pasted as text', 90, 104);
    let px = 32; const lines = [];
    const mono = () => (g.font = `500 ${px}px Consolas, "Cascadia Mono", ui-monospace, monospace`);
    mono();
    // Long lines wrap under their own value, as an editor does.
    for (const line of s.text.trim().split('\n')) {
      let cur = '', pad = '';
      for (const w of line.split(/(?<= )/)) { if (g.measureText(cur + w).width > W - 180 && cur.trim()) { lines.push(cur); pad = ' '.repeat(12); cur = pad; } cur += w; }
      lines.push(cur);
    }
    lines.forEach((l, i) => { g.fillStyle = /^ {2}author|^ {12}/.test(l) && (/author/.test(l) || lines.slice(0, i).reverse().find((q) => !/^ {12}/.test(q))?.includes('author')) ? '#2F49B8' : '#0E0F12'; g.fillText(l, 90, 190 + i * 52); });
    g.globalAlpha = 1;
  };
  /** An email that somebody writes, in no particular program: the list as rich text, the way it was copied. */
  const letter = (now) => {
    const m = film.mail, a = clamp(Math.min((now - m.from) / 0.25, (m.to - now) / 0.2));
    if (now < m.from || now >= m.to) return;
    g.globalAlpha = a; g.fillStyle = '#E4E6EA'; g.fillRect(0, 0, W, AH); g.textBaseline = 'alphabetic';
    const X = 90, Y = 36, WW = W - 180, L = X + 44, R = X + WW - 44;
    g.fillStyle = '#fff'; g.beginPath(); g.roundRect(X, Y, WW, AH + 40, 18); g.fill();
    g.fillStyle = '#F4F5F7'; g.beginPath(); g.roundRect(X, Y, WW, 64, [18, 18, 0, 0]); g.fill();
    g.fillStyle = '#0E0F12'; g.font = font(28, 600); g.fillText('New email', L, Y + 42);
    [['To', 'Zoe'], ['Subject', 'The two posts I meant']].forEach(([k, v], i) => { const y = Y + 112 + i * 60; g.font = font(28); g.fillStyle = '#6B6F78'; g.fillText(k, L, y); g.fillStyle = '#0E0F12'; g.fillText(v, L + 130, y); g.fillStyle = '#DEE0E5'; g.fillRect(L, y + 22, R - L, 2); });
    let y = Y + 246; const px = 30, lh = 42, p = clamp((now - m.from - 0.45) / 0.15);
    g.globalAlpha = a * p;
    for (const { quote, runs } of m.body) {
      const x0 = L + (quote ? 28 : 0), top = y - 32; let x = x0;
      for (const [text, kind] of runs) {
        g.font = font(px, kind === 'b' ? 600 : 500); g.fillStyle = kind === 'a' ? '#2F49B8' : quote ? '#3B3E46' : '#0E0F12';
        for (const w of text.split(/(?<=\s)/)) { const ww = g.measureText(w).width; if (x + ww > R && x > x0) { x = x0; y += lh; } g.fillText(w, x, y); if (kind === 'a') g.fillRect(x, y + 5, ww, 2); x += ww; }
      }
      if (quote) { g.fillStyle = '#C9CCD3'; g.fillRect(L, top, 5, y - top + 12); }
      y += lh + (runs.some(([, k]) => k === 'a') && !quote ? 26 : 12);
    }
    g.globalAlpha = 1;
  };
  window.draw = async (now) => {
    g.globalAlpha = 1;
    const i = film.shots.findLastIndex((s) => s.t <= now + 1e-6), s = film.shots[i], c = follow(film.cams, now, ['x', 'y', 'zoom']);
    // The camera never looks past the edge of the app.
    const vw = APP.w / c.zoom, vh = APP.h / c.zoom, x0 = Math.min(APP.w - vw, Math.max(0, c.x - vw / 2)), y0 = Math.min(APP.h - vh, Math.max(0, c.y - vh / 2));
    const put = (im) => { const k = im.width / APP.w; g.drawImage(im, x0 * k, y0 * k, vw * k, vh * k, 0, 0, W, AH); };
    const p = s.fade ? clamp((now - s.t) / s.fade) : 1;
    if (p < 1 && i) put(await load(film.shots[i - 1].file));
    g.globalAlpha = p; put(await load(s.file)); g.globalAlpha = 1;
    const h = follow(film.hands, now, ['x', 'y']), down = film.presses.reduce((q, a) => Math.max(q, 1 - Math.abs(clamp((now - a + 0.08) / 0.24) * 2 - 1)), 0);
    const away = film.typing.reduce((q, [a, z]) => Math.max(q, clamp(Math.min((now - a) / 0.15, (z - now) / 0.15))), 0);
    g.globalAlpha = 1 - away; g.save(); g.translate((h.x - x0) * K * c.zoom, (h.y - y0) * K * c.zoom); const z = 2.1 * (1 - 0.14 * down); g.scale(z, z);
    g.lineJoin = 'round'; g.lineWidth = 2.6; g.strokeStyle = '#fff'; g.stroke(arrow); g.fillStyle = '#0E0F12'; g.fill(arrow); g.restore(); g.globalAlpha = 1;
    sheet(now);
    letter(now);
    // Caption strip
    const d = clamp((now - film.dark) / 0.35), tone = (a, b) => `rgb(${a.map((v, j) => Math.round(mix(v, b[j], d))).join()})`;
    g.fillStyle = tone([255, 255, 255], [10, 10, 11]); g.fillRect(0, AH, W, STRIP);
    g.fillStyle = tone([222, 224, 229], [42, 43, 48]); g.fillRect(0, AH, W, 2);
    const n = film.captions.findLastIndex((q) => q.t <= now + 1e-6), q = ease((now - film.captions[n].t) / 0.4);
    g.font = font(44, 600); g.textAlign = 'center'; g.textBaseline = 'middle'; g.letterSpacing = '-0.9px';
    const say = (text, a, dy) => { g.globalAlpha = a; g.fillStyle = tone([14, 15, 18], [242, 242, 244]); g.fillText(text, W / 2, AH + STRIP / 2 + 3 + dy); };
    if (n && q < 0.5) say(film.captions[n - 1].text, 1 - q * 2, 0); else say(film.captions[n].text, n ? q * 2 - 1 : 1, 0);
    // End card
    const e = clamp((now - film.end) / 0.4);
    if (e > 0) {
      g.globalAlpha = e; g.fillStyle = '#0A0A0B'; g.fillRect(0, 0, W, H);
      g.font = font(104, 600); g.letterSpacing = '-4px'; g.textAlign = 'left'; const w = g.measureText('twtdash').width, x = (W - w - 132) / 2;
      mark(x, 262, 104); g.fillStyle = '#F2F2F4'; g.fillText('twtdash', x + 132, 316);
      g.textAlign = 'center'; g.letterSpacing = '-1px'; g.font = font(50); g.fillText('Find the post you saved on X.', W / 2, 480);
      g.font = font(38); g.letterSpacing = '-0.4px'; g.fillStyle = '#B4B6BD'; g.fillText('Free browser extension · twtdash.vercel.app', W / 2, 560);
      g.font = font(30); g.fillStyle = '#8F929B'; g.fillText('Posts and people are made up. The paper, its authors and some links are real.', W / 2, 830);
    }
    g.globalAlpha = 1; g.textAlign = 'left'; g.letterSpacing = '0px';
    return canvas.toDataURL('image/png').slice(22);
  };
}

try {
  await operate();
  if (arg('keep')) writeFileSync(join(stills, 'film.json'), JSON.stringify(film, null, 1));
  console.log(`[demo] ${film.shots.length} screenshots, ${t.toFixed(1)} s`);

  const page = await browser.newPage();
  await page.goto(app.url, { waitUntil: 'load' }); // for the app's own typeface
  await page.evaluate(async () => { document.body.innerHTML = '<p style="font:500 20px Geist Variable">a<b style="font-weight:600">b</b></p>'; await Promise.all([500, 600].map((w) => document.fonts.load(`${w} 40px "Geist Variable"`))); });
  // The two servers have different ports, so the pictures go through the browser's memory.
  await page.setRequestInterception(true);
  page.on('request', (req) => (req.url().startsWith(files.url) ? void fetch(req.url()).then(async (r) => req.respond({ status: r.status, headers: { 'access-control-allow-origin': '*' }, contentType: 'image/png', body: Buffer.from(await r.arrayBuffer()) })) : void req.continue()));
  await page.evaluate(painter, { film, W, H, STRIP, APP, base: files.url });

  const mp4 = join(media, 'twtdash-demo.mp4');
  const enc = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'png', '-r', String(FPS), '-i', '-', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709', '-c:v', 'libx264', '-preset', 'slow', '-crf', '20', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv', '-movflags', '+faststart', '-an', mp4], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((ok, no) => enc.on('close', (code) => (code ? no(new Error(`ffmpeg ${code}`)) : ok())));
  for (let f = 0; f < Math.round(t * FPS); f++) {
    const png = Buffer.from(await page.evaluate((s) => window.draw(s), f / FPS), 'base64');
    if (!enc.stdin.write(png)) await new Promise((r) => enc.stdin.once('drain', r));
  }
  enc.stdin.end();
  await done;

  // Poster: the post that was found, with a quiet play button.
  const still = Buffer.from(await page.evaluate((s) => window.draw(s), film.poster), 'base64');
  const play = Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><g transform="translate(${W * 0.8},${(H - STRIP) * 0.62})"><circle r="64" fill="#3D5BD9"/><path d="M-17 -27 L31 0 L-17 27 Z" fill="#fff"/></g></svg>`);
  await sharp(still).composite([{ input: play }]).webp({ quality: 88 }).toFile(join(media, 'demo-poster.webp'));
  console.log(`[demo] ${mp4}: ${W}x${H}, ${(statSync(mp4).size / 1e6).toFixed(1)} MB; and demo-poster.webp`);
} finally {
  await browser.close();
  await app.close();
  await files.close();
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
