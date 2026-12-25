/**
 * Draws the pictures of the sample library (public/demo/*.webp): flat shapes in muted colours, made here
 * so sample data needs no request to anyone and no licence from anyone.
 *
 *   node scripts/generate-demo-images.mjs
 *
 * Which post shows which picture: src/lib/demo-images.ts.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../public/demo');
await mkdir(out, { recursive: true });

const C = { paper: '#EDEAE4', sand: '#DCD5C8', stone: '#B9B1A3', slate: '#6B7280', ink: '#2B2E36', night: '#1D2027', white: '#FAF9F7', indigo: '#5B5BD6', mist: '#C9CDE8', sage: '#9DB0A0', clay: '#C08A6B', rose: '#D9B8AE', sky: '#B7C6D4' };

const rect = (x, y, w, h, fill, r = 0) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}"/>`;
const circle = (x, y, r, fill) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`;
const ring = (x, y, r, stroke, w) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="${stroke}" stroke-width="${w}"/>`;
const line = (points, stroke, w) => `<polyline points="${points.map((p) => p.join(',')).join(' ')}" fill="none" stroke="${stroke}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const path = (d, fill, extra = '') => `<path d="${d}" fill="${fill}" ${extra}/>`;
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('');
/** Repeatable "random" numbers, so running this again changes nothing. */
const rng = (seed) => () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;

/** A web page inside a window; `body` starts below its bar. */
const page = (bg, body, sheet = C.white) => rect(0, 0, 1200, 800, bg) + rect(130, 100, 940, 700, sheet, 20) + circle(172, 140, 9, C.stone) + circle(202, 140, 9, C.stone) + circle(232, 140, 9, C.stone) + body;
const words = (x, y, widths, fill, h = 16, gap = 34) => widths.map((w, i) => rect(x, y + i * gap, w, h, fill, h / 2)).join('');

const PICTURES = {
  // Two answers to the same test: 81 and 94.
  evals: rect(0, 0, 1200, 800, C.paper) + rect(200, 240, 800, 110, C.sand, 16) + rect(200, 240, 648, 110, C.stone, 16) + rect(200, 430, 800, 110, C.sand, 16) + rect(200, 430, 752, 110, C.indigo, 16),
  // A lowercase "a" built from its parts, on the lines letters sit on.
  type: rect(0, 0, 1200, 800, C.sand) + rect(0, 218, 1200, 4, C.stone) + rect(0, 598, 1200, 4, C.stone) + ring(560, 410, 150, C.ink, 80) + rect(670, 220, 80, 380, C.ink) + circle(960, 560, 40, C.indigo),
  palette: rect(0, 0, 1200, 800, C.white) + [C.ink, C.indigo, C.mist, C.sage, C.sand, C.clay].map((c, i) => rect(120 + (i % 3) * 330, 130 + Math.floor(i / 3) * 280, 300, 250, c, 24)).join(''),
  contrast: rect(0, 0, 1200, 800, C.paper) + [[C.ink, C.white], [C.indigo, C.white], [C.mist, C.ink], [C.sand, C.stone]].map(([bg, fg], i) => rect(160, 100 + i * 155, 880, 130, bg, 20) + circle(240, 165 + i * 155, 32, fg) + rect(310, 153 + i * 155, 420, 24, fg, 12)).join(''),
  motion: rect(0, 0, 1200, 800, C.mist) + rect(260, 200, 560, 340, C.white, 28) + rect(320, 240, 560, 340, C.sky, 28) + rect(380, 280, 560, 340, C.ink, 28) + words(440, 350, [300, 220], C.slate, 20, 44) + rect(440, 500, 180, 60, C.indigo, 30),
  'site-1': page(C.sand, rect(330, 270, 540, 34, C.ink, 17) + rect(400, 330, 400, 34, C.ink, 17) + rect(510, 430, 180, 60, C.indigo, 30) + rect(250, 560, 700, 240, C.sky, 16)),
  'site-2': page(C.sage, words(200, 270, [340, 280, 200], C.ink, 30, 56) + rect(200, 470, 160, 56, C.ink, 28) + circle(820, 440, 170, C.clay) + rect(820, 440, 190, 190, C.rose)),
  'site-3': page(C.sky, words(200, 240, [420], C.white, 34) + range(3, (i) => rect(200 + i * 275, 350, 250, 330, [C.indigo, C.slate, C.stone][i], 18)), C.ink),
  'site-4': page(C.rose, rect(130, 180, 470, 620, C.clay) + words(670, 310, [320, 260], C.ink, 30, 56) + words(670, 460, [330, 330, 210], C.stone, 14, 32) + rect(670, 600, 170, 56, C.ink, 8)),
  launch: rect(0, 0, 1200, 800, C.mist) + path('M0 800V640H300V520H600V360H900V180H1200V800Z', C.indigo) + circle(1050, 100, 44, C.white),
  earnings: rect(0, 0, 1200, 800, C.ink) + [220, 300, 260, 380, 440, 400, 520].map((h, i) => rect(150 + i * 132, 680 - h, 92, h, i === 6 ? C.mist : C.slate, 8)).join('') + rect(130, 690, 940, 4, C.stone),
  run: rect(0, 0, 1200, 800, C.sage) + path('M0 560 L330 330 L560 500 L820 260 L1200 540 V800 H0Z', C.slate) + path('M0 700 L420 520 L760 660 L1200 560 V800 H0Z', C.ink) + circle(930, 170, 70, C.white),
  stars: (() => {
    const r = rng(7);
    return rect(0, 0, 1200, 800, C.night) + range(110, () => circle(Math.round(r() * 1200), Math.round(r() * 800), 2 + Math.round(r() * 3), [C.white, C.mist, C.stone][Math.floor(r() * 3)])) + `<g transform="rotate(-24 600 400)"><ellipse cx="600" cy="400" rx="290" ry="86" fill="${C.slate}"/><ellipse cx="600" cy="400" rx="190" ry="52" fill="${C.mist}"/><ellipse cx="600" cy="400" rx="76" ry="30" fill="${C.white}"/></g>`;
  })(),
  quantum: rect(0, 0, 1200, 800, C.night) + [0, 60, 120].map((a) => `<ellipse cx="600" cy="400" rx="320" ry="112" fill="none" stroke="${C.slate}" stroke-width="10" transform="rotate(${a} 600 400)"/>`).join('') + circle(600, 400, 54, C.mist) + circle(920, 400, 24, C.indigo) + circle(440, 123, 24, C.clay) + circle(440, 677, 24, C.sage),
  roadmap: rect(0, 0, 1200, 800, C.paper) + line([[160, 640], [420, 640], [420, 420], [740, 420], [740, 200], [1040, 200]], C.stone, 22) + [[160, 640], [420, 420], [740, 420]].map(([x, y]) => circle(x, y, 46, C.ink) + circle(x, y, 18, C.paper)).join('') + circle(1040, 200, 58, C.indigo) + circle(1040, 200, 22, C.paper),
  // A bug wearing a rosette.
  feature: rect(0, 0, 1200, 800, C.sand) + [310, 420, 530].map((y) => line([[380, y - 40], [470, y], [730, y], [820, y - 40]], C.ink, 20)).join('') + `<ellipse cx="600" cy="440" rx="150" ry="200" fill="${C.ink}"/>` + circle(600, 220, 76, C.ink) + rect(594, 300, 12, 330, C.slate) + circle(566, 206, 14, C.white) + circle(634, 206, 14, C.white) + path('M650 480 l-34 110 44 -24 36 34 10 -110Z', C.clay) + circle(690, 460, 58, C.indigo) + circle(690, 460, 30, C.white),
  tools: rect(0, 0, 1200, 800, C.ink) + range(12, (i) => rect(170 + (i % 4) * 225, 110 + Math.floor(i / 4) * 205, 175, 175, [C.slate, C.slate, C.indigo, C.slate, C.stone, C.slate, C.slate, C.sage, C.slate, C.clay, C.slate, C.slate][i], 36)),
  network: rect(0, 0, 1200, 800, C.night) + (() => {
    const layers = [[230, 3], [477, 5], [724, 5], [970, 2]].map(([x, n]) => Array.from({ length: n }, (_, i) => [x, 400 + (i - (n - 1) / 2) * 130]));
    const wires = layers.slice(1).flatMap((to, l) => layers[l].flatMap((a) => to.map((b) => line([a, b], '#3A3E49', 4))));
    return wires.join('') + layers.flat().map(([x, y], i) => circle(x, y, 34, i % 5 === 2 ? C.indigo : C.mist)).join('');
  })(),
  code: rect(0, 0, 1200, 800, C.ink) + [[0, 220, 160], [1, 320, 120], [2, 180, 340], [2, 260, 90], [1, 140, 0], [1, 380, 200], [2, 300, 160], [0, 120, 0]].map(([indent, a, b], i) => rect(170 + indent * 80, 130 + i * 70, a, 26, i % 3 === 0 ? C.mist : C.stone, 13) + (b ? rect(190 + indent * 80 + a, 130 + i * 70, b, 26, i % 2 ? C.sage : C.slate, 13) : '')).join(''),
  channels: rect(0, 0, 1200, 800, C.rose) + [[620, C.ink], [470, C.slate], [330, C.clay], [210, C.white]].map(([w, c], i) => circle(210, 175 + i * 150, 44, c) + rect(290, 131 + i * 150, w, 88, c, 44)).join(''),
  dashboard: page(C.mist, range(3, (i) => rect(180 + i * 285, 190, 265, 130, C.paper, 14) + rect(205 + i * 285, 220, 90, 14, C.stone, 7) + rect(205 + i * 285, 254, 140, 34, C.ink, 8)) + rect(180, 345, 835, 400, C.paper, 14) + line([[220, 660], [360, 590], [500, 620], [640, 500], [780, 530], [975, 400]], C.indigo, 14)),
  chai: rect(0, 0, 1200, 800, C.clay) + rect(0, 600, 1200, 200, C.ink) + ring(790, 420, 78, C.white, 34) + path('M400 280H800V470a130 130 0 0 1 -130 130H530a130 130 0 0 1 -130 -130Z', C.white) + rect(330, 600, 540, 28, C.stone, 14) + [520, 600, 680].map((x) => path(`M${x} 230q-28 -34 0 -68t0 -68`, 'none', `stroke="${C.rose}" stroke-width="14" stroke-linecap="round"`)).join(''),
  spices: rect(0, 0, 1200, 800, C.paper) + [[300, 270, C.clay], [600, 270, C.sage], [900, 270, C.ink], [300, 560, C.stone], [600, 560, C.rose], [900, 560, C.slate]].map(([x, y, c]) => circle(x, y, 122, C.sand) + circle(x, y, 92, c)).join(''),
  record: rect(0, 0, 1200, 800, C.sky) + circle(560, 400, 300, C.ink) + [250, 210, 170].map((r) => ring(560, 400, r, C.slate, 4)).join('') + circle(560, 400, 104, C.clay) + circle(560, 400, 18, C.white) + line([[1000, 130], [1000, 420], [820, 560]], C.white, 24) + circle(1000, 130, 40, C.stone),
};

let total = 0;
for (const [name, shapes] of Object.entries(PICTURES)) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800" viewBox="0 0 1200 800">${shapes}</svg>`;
  // Flat shapes: lossless is often the smaller file.
  const tries = await Promise.all([{ quality: 80, smartSubsample: true }, { lossless: true }].map((o) => sharp(Buffer.from(svg)).webp({ ...o, effort: 6 }).toBuffer()));
  const file = tries.reduce((a, b) => (b.length < a.length ? b : a));
  await writeFile(resolve(out, `${name}.webp`), file);
  total += file.length;
}
console.log(`${Object.keys(PICTURES).length} pictures, ${(total / 1024).toFixed(0)} KB`);
