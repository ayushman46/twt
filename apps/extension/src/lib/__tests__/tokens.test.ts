import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const src = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const css = src('styles/globals.css');

/** The `--name: #rrggbb` lines of the first rule that starts with `selector {`. */
function tokens(selector: string): Record<string, string> {
  const from = css.indexOf(`\n${selector} {\n`);
  const body = css.slice(from, css.indexOf('\n}', from));
  return Object.fromEntries([...body.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1]!, m[2]!]));
}
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe('colour tokens', () => {
  const light = tokens(':root');
  const dark = tokens('.dark');
  for (const [name, c, onInk] of [
    ['light', light, tokens('.on-ink')],
    ['dark', dark, tokens('.dark .on-ink')],
  ] as const) {
    it(`${name}: the star is seen on every surface a post has, and on ink`, () => {
      for (const surface of ['bg', 'tile', 'tile-hover', 'tile-active']) expect(contrast(c.star!, c[surface]!), surface).toBeGreaterThanOrEqual(3);
      expect(contrast(onInk.star!, c.ink!), 'ink').toBeGreaterThanOrEqual(3);
    });
    it(`${name}: words can be read on a pressed button, a pressed post and as a placeholder`, () => {
      expect(contrast(c['ink-fg']!, c['ink-active']!)).toBeGreaterThanOrEqual(4.5);
      for (const text of ['fg', 'fg-2', 'muted']) expect(contrast(c[text]!, c['tile-active']!), text).toBeGreaterThanOrEqual(4.5);
      for (const surface of ['bg', 'tile', 'tile-hover', 'panel']) expect(contrast(c.muted!, c[surface]!), surface).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe('higher contrast', () => {
  const more = (selector: string, base: Record<string, string>) => {
    const from = css.indexOf(`\n${selector} {\n`);
    expect(from, selector).toBeGreaterThan(0);
    const body = css.slice(from, css.indexOf('\n}', from));
    // `--muted: var(--fg-2)` is the colour of fg-2.
    const refs = Object.fromEntries([...body.matchAll(/--([\w-]+): var\(--([\w-]+)\);/g)].map((m) => [m[1]!, base[m[2]!]!]));
    return { ...base, ...refs, ...tokens(selector) };
  };
  for (const [name, c] of [
    ['light', more(":root[data-contrast='more']", tokens(':root'))],
    ['dark', more(".dark[data-contrast='more']", tokens('.dark'))],
  ] as const) {
    it(`${name}: quiet words at 7:1, icons at 4.5:1, edges at 3:1`, () => {
      for (const surface of ['ground', 'bg', 'tile', 'panel']) {
        expect(contrast(c.muted!, c[surface]!), `muted on ${surface}`).toBeGreaterThanOrEqual(7);
        expect(contrast(c.faint!, c[surface]!), `faint on ${surface}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c['line-strong']!, c[surface]!), `line-strong on ${surface}`).toBeGreaterThanOrEqual(3);
      }
      expect(contrast(c['line-strong']!, c['tile-active']!)).toBeGreaterThanOrEqual(3);
    });
  }
});

describe('a press shows', () => {
  it('every kind of button has a pressed state', () => {
    const block = /const variants[^{]*\{([\s\S]*?)\n\};/.exec(src('components/ui/primitives.tsx'))![1]!;
    const variants = [...block.matchAll(/^ {2}(\w+): '([^']*)'/gm)];
    expect(variants.map((v) => v[1]).sort()).toEqual(['danger', 'ghost', 'outline', 'primary', 'secondary', 'soft']);
    // Primary's is in the stylesheet, with its hover.
    for (const [, name, classes] of variants) expect(name === 'primary' ? css.includes('.btn-brand:active {') && classes!.includes('btn-brand') : /\bactive:bg-/.test(classes!), name).toBe(true);
  });

  it('the focus ring never fades in from the text colour', () => {
    const rule = /\n\.transition-colors \{([^}]*)\}/.exec(css)![1]!;
    expect(rule).toContain('background-color');
    expect(rule).not.toContain('outline');
  });
});
