// Renders packages/shared/assets/logo.svg into the PNG sizes browsers need.
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));
const svg = await readFile(resolve(here, '../../../packages/shared/assets/logo.svg'));
const outDir = resolve(here, '../public/icon');
await mkdir(outDir, { recursive: true });

/** The one the stores show (and the browser when it installs): they ask for 96px of picture with a clear edge around it. */
const margin = { 128: 16 };
for (const size of [16, 32, 48, 96, 128]) {
  const m = margin[size] ?? 0;
  const art = sharp(svg, { density: 384 }).resize(size - 2 * m, size - 2 * m);
  await art.extend({ top: m, bottom: m, left: m, right: m, background: '#0000' }).png({ compressionLevel: 9 }).toFile(resolve(outDir, `${size}.png`));
  console.log(`icon/${size}.png`);
}
