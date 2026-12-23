/**
 * Beat grid and copy for the launch video, shared by the picture (index.html)
 * and the soundtrack (music.mjs) so cuts, typing ticks and hits stay in sync.
 */
export const BPM = 124;
export const BEAT = 60 / BPM;
export const FPS = 24;
export const END_BEAT = 48;
export const DURATION = END_BEAT * BEAT + 2.4;

/** Seconds per typed character in a pill. */
export const TYPE_SPEED = 0.034;

/**
 * Pills: the small label that types the script. `at`/`until` are beats.
 * style: 'light' (white pill), 'dark' (black pill), 'accent' (indigo bubble), 'big' (large black slab).
 */
export const PILLS = [
  { at: 2, until: 8, text: 'You save everything.', y: 0.5 },
  { at: 8, until: 10, text: '2,431 bookmarks', y: 0.5, count: 2431, suffix: ' bookmarks' },
  { at: 10, until: 12, text: 'Find anything?', style: 'dark', y: 0.5, scale: 1.5 },
  { at: 12, until: 14, text: 'Your bookmarks can be', style: 'accent', y: 0.46 },
  { at: 14, until: 16, text: 'sorted', y: 0.5 },
  { at: 16, until: 18, text: 'sorted', style: 'big', y: 0.5, instant: true },
  { at: 18, until: 20, text: 'searchable', y: 0.72 },
  { at: 20, until: 22, text: 'searchable', style: 'big', y: 0.78, instant: true },
  { at: 22, until: 24, text: 'remembered', y: 0.76 },
  { at: 24, until: 26, text: 'remembered', style: 'big', y: 0.5, instant: true },
  { at: 26, until: 28, text: 'all of it.', y: 0.5 },
  { at: 32, until: 36, text: 'twtdash brings your X bookmarks back.', y: 0.5, wrap: 22 },
  { at: 38, until: 44, text: 'one library', y: 0.5 },
];

export const TYPING = PILLS.filter((p) => !p.instant).map((p) => {
  const from = p.at * BEAT + 0.04;
  return [from, from + Math.min((p.until - p.at) * BEAT * 0.6, p.text.length * TYPE_SPEED), p.text.length];
});

/** Hard picture cuts that get a whoosh (seconds). */
export const CUTS = [4, 6, 8, 10, 14, 16, 18, 20, 21, 22, 24, 26, 33, 34, 35, 36, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47].map((b) => b * BEAT);
