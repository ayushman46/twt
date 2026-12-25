#!/usr/bin/env node
/**
 * Renders the launch video: steps index.html frame by frame in headless
 * Chrome (4 sub-frames per frame over a 180° shutter for real motion blur),
 * pipes the frames to ffmpeg, adds film grain and a vignette, and muxes the
 * soundtrack from music.mjs.
 *   node video/launch/render.mjs [--draft] [--from=0 --to=5] [--still=12.3] [--sheet]
 * Output: video/launch/out/twtdash-launch.mp4 (and a poster).
 */
import { spawn, execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from '../../apps/extension/bench/e2e/lib/browser.mjs';
import { serveStatic } from '../../apps/extension/bench/e2e/lib/server.mjs';
import { DURATION, FPS } from './timeline.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, 'out');
mkdirSync(OUT, { recursive: true });
const arg = (name, def) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? def;
const flag = (name) => process.argv.includes(`--${name}`);

const font = join(here, 'assets', 'geist.woff2');
if (!existsSync(font)) copyFileSync(join(here, '../../apps/extension/node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2'), font);

const draft = flag('draft');
const SUB = draft ? 1 : 4;
const from = Number(arg('from', 0));
const to = Number(arg('to', DURATION));

const server = await serveStatic(here, 5450);
const { browser, close } = await launch('launch-render', { extraArgs: ['--force-device-scale-factor=1', '--font-render-hinting=none'] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  page.on('console', (m) => (m.type() === 'warning' || m.type() === 'error') && console.log('[page]', m.text()));
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  await page.goto(`${server.url}index.html`, { waitUntil: 'load' });
  await page.evaluate(() => window.READY);

  if (arg('still')) {
    const t = Number(arg('still'));
    await page.evaluate((x) => window.renderAt(x), t);
    await page.screenshot({ path: join(OUT, `still-${t}.png`) });
    console.log('wrote still');
  } else if (flag('sheet')) {
    // Contact sheet: two frames per beat, for reviewing the whole cut at a glance.
    const step = Number(arg('step', 0.25));
    const files = [];
    for (let t = from, i = 0; t < to; t += step, i++) {
      await page.evaluate((x) => window.renderAt(x), t);
      const f = join(OUT, `sheet-${String(i).padStart(3, '0')}.jpg`);
      await page.screenshot({ path: f, type: 'jpeg', quality: 80 });
      files.push(f);
    }
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '1', '-i', join(OUT, 'sheet-%03d.jpg'), '-vf', 'scale=480:-1,tile=6x6', join(OUT, 'contact-%d.png')]);
    console.log(`wrote contact sheets (${files.length} frames)`);
  } else {
    const music = join(OUT, 'music.wav');
    const out = join(OUT, draft ? 'draft.mp4' : 'twtdash-launch.mp4');
    const vf = [SUB > 1 ? `tmix=frames=${SUB}:weights='${Array(SUB).fill(1).join(' ')}',select='not(mod(n+1\\,${SUB}))',setpts=N/${FPS}/TB` : null, 'noise=alls=7:allf=t', 'vignette=PI/5.2', 'format=yuv420p'].filter(Boolean).join(',');
    const ff = spawn(
      'ffmpeg',
      ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(FPS * SUB), '-c:v', 'mjpeg', '-i', '-', ...(existsSync(music) ? ['-ss', String(from), '-t', String(to - from), '-i', music] : []), '-vf', vf, '-r', String(FPS), '-c:v', 'libx264', '-preset', draft ? 'veryfast' : 'slow', '-crf', draft ? '24' : '20', '-maxrate', '14M', '-bufsize', '28M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-shortest', out],
      { stdio: ['pipe', 'inherit', 'inherit'] },
    );
    const frames = Math.round((to - from) * FPS);
    const t0 = Date.now();
    for (let f = 0; f < frames; f++) {
      for (let k = 0; k < SUB; k++) {
        const t = from + (f + (k / SUB) * 0.5) / FPS;
        await page.evaluate((x, n) => window.renderAt(x, n), t, Math.round(from * FPS) + f);
        const buf = await page.screenshot({ type: 'jpeg', quality: 95, optimizeForSpeed: true });
        if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once('drain', r));
      }
      if (f % 48 === 0) console.log(`frame ${f}/${frames} (${Math.round((Date.now() - t0) / 1000)}s)`);
    }
    ff.stdin.end();
    await new Promise((r) => ff.on('close', r));
    if (!draft) execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '12.1', '-i', out, '-frames:v', '1', '-q:v', '80', join(OUT, 'twtdash-launch-poster.webp')]);
    console.log(`wrote ${out}`);
  }
} finally {
  await close();
  await server.close();
}
