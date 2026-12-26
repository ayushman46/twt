#!/usr/bin/env node
/**
 * The licence notices that must travel with the open-source code and fonts we ship.
 *
 *   node apps/extension/scripts/third-party-licenses.mjs           write both files
 *   node apps/extension/scripts/third-party-licenses.mjs --check   fail if either is out of date
 *
 * Writes apps/extension/public/THIRD_PARTY_LICENSES.txt (WXT copies public/ into both zips)
 * and apps/web/public/THIRD_PARTY_LICENSES.txt (served by the website). Run it after changing
 * a dependency: publish-downloads.mjs refuses a build whose notices are out of date.
 * Needs node_modules of both apps. The output has no dates, so builds stay reproducible.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(fileURLToPath(new URL('../../..', import.meta.url)));
export const APPS = ['extension', 'web'];
export const noticesFile = (app) => join(repo, 'apps', app, 'public', 'THIRD_PARTY_LICENSES.txt');

/**
 * Dev dependencies that leave their own code in what we ship: Tailwind's base styles are in the CSS, and the
 * extension's scripts contain WXT's storage and content-script code and the small runtimes of Vite and Rolldown.
 * (Found by listing the modules of a real build; look again when the build tools change.)
 */
const SHIPPED_DEV = {
  extension: ['tailwindcss', 'wxt', '@wxt-dev/browser', '@wxt-dev/storage', 'superlock', 'vite', 'rolldown'],
  web: ['tailwindcss'],
};

/** Published without a licence file: the text comes from another package of the same project, under the same licence. */
const TEXT_FROM = {
  'react-remove-scroll-bar': 'react-remove-scroll',
  'client-only': 'react',
  wxt: '@wxt-dev/module-react',
  '@wxt-dev/browser': '@wxt-dev/module-react',
  '@wxt-dev/storage': '@wxt-dev/module-react',
};

/** Fonts the website downloads from Google Fonts at build time, so npm doesn't know them. Copyright lines from their OFL.txt. */
const WEB_FONTS = [
  { name: 'Geist and Geist Mono (fonts)', copyright: 'Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font.git)' },
  { name: 'Noto Sans Devanagari (font)', copyright: 'Copyright 2022 The Noto Project Authors (https://github.com/notofonts/devanagari)' },
];

const read = (file) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n').trim();

/** The licence and notice files of an installed package, joined. Empty when it has no licence file. */
function licenceText(dir) {
  if (!existsSync(dir)) throw new Error(`${dir} is not installed. Run \`npm run install:all\` first.`);
  const files = readdirSync(dir).sort();
  if (!files.some((f) => /^(licen[cs]e|copying)/i.test(f))) return '';
  const text = files.filter((f) => /^(licen[cs]e|copying|(copyright)?notice)(\.(md|txt))?$/i.test(f)).map((f) => read(join(dir, f))).join('\n\n');
  // Vite's file goes on with everything inside its own build tool, none of which we ship.
  return text.split('\n# Licenses of bundled dependencies')[0].trim();
}

/** Everything `app` ships that someone else wrote: [{ name, license, text }], one per installed version. */
export function components(app) {
  const root = join(repo, 'apps', app);
  const { packages } = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const found = [];
  for (const [path, info] of Object.entries(packages)) {
    if (!path.startsWith('node_modules/') || info.link) continue; // The app itself, and our own packages/shared.
    // Optional packages are platform binaries for the build and the server: nobody receives them.
    if ((info.dev || info.optional || info.devOptional) && !SHIPPED_DEV[app].some((name) => path === `node_modules/${name}`)) continue;
    const name = path.split('node_modules/').pop();
    const text = licenceText(join(root, path)) || (TEXT_FROM[name] ? licenceText(join(root, 'node_modules', TEXT_FROM[name])) : '');
    if (!text) throw new Error(`${name} has no licence file. Find its licence text before shipping it.`);
    found.push({ name: `${name} ${info.version}`, license: info.license, text });
  }
  if (app === 'web') {
    const ofl = read(join(repo, 'apps/extension/node_modules/@fontsource-variable/geist/LICENSE'));
    const body = ofl.slice(ofl.indexOf('This Font Software is licensed under'));
    for (const font of WEB_FONTS) found.push({ name: font.name, license: 'OFL-1.1', text: `${font.copyright}\n\n${body}` });
  }
  return found;
}

/** The whole notices file. Packages that share one text (all of Radix, for example) are listed above it once. */
export function notices(app, found = components(app)) {
  const byText = new Map();
  for (const c of found) byText.set(c.text, [...(byText.get(c.text) ?? []), `${c.name} (${c.license})`]);
  const sections = [...byText].map(([text, names]) => `${[...new Set(names)].sort().join('\n')}\n\n${text}`).sort();
  const what = app === 'web' ? 'The twtdash website' : 'The twtdash extension';
  const line = '='.repeat(80);
  return `${what} includes the open-source software and fonts below.\nEach remains under its own licence, printed after its name.\n\n${line}\n${sections.join(`\n\n${line}\n`)}\n`;
}

/** True when the committed file says what the installed packages say. */
export const isCurrent = (app, text = notices(app)) => existsSync(noticesFile(app)) && read(noticesFile(app)) === text.trim();

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const app of APPS) {
    if (process.argv.includes('--check')) {
      if (!isCurrent(app)) {
        console.error(`${noticesFile(app)} is out of date. Run \`node apps/extension/scripts/third-party-licenses.mjs\`.`);
        process.exitCode = 1;
      }
    } else {
      writeFileSync(noticesFile(app), notices(app));
      console.log(`Wrote ${noticesFile(app)} (${components(app).length} components)`);
    }
  }
}
