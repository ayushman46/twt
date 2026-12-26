#!/usr/bin/env node
/**
 * The zips for the extension stores: built, then opened and checked.
 *
 *   npm run zip:store               without AI (the one to hand in first)
 *   npm run zip:store -- --ai       with AI, through the user's own key only
 *   npm run zip:store -- --check    only check the zips that are there
 *
 * Writes .output/twtdash-store[-ai]-<version>-{chrome,firefox}.zip, and the sources Firefox asks for. The website's
 * zips have other names and are not touched. Any problem ends it with an error, and the zip is taken away again.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { storeProblems } from './check-store.mjs';
import { notices } from './third-party-licenses.mjs';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const args = process.argv.slice(2);
const unknown = args.filter((a) => a !== '--ai' && a !== '--check');
if (unknown.length) throw new Error(`Unknown option ${unknown.join(' ')}`);
const ai = args.includes('--ai');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const licenses = notices('extension');
const name = (rest) => join(root, '.output', `twtdash-store${ai ? '-ai' : ''}-${version}-${rest}.zip`);

let failed = false;
for (const browser of ['chrome', 'firefox']) {
  const file = name(browser);
  rmSync(`${file}.refused`, { force: true });
  if (!args.includes('--check')) {
    rmSync(file, { force: true });
    const wxt = join(root, 'node_modules/wxt/bin/wxt.mjs');
    const env = { ...process.env, WXT_STORE: '1', WXT_STORE_AI: ai ? '1' : '' };
    const { status } = spawnSync(process.execPath, [wxt, 'zip', '-b', browser], { cwd: root, env, stdio: 'inherit' });
    if (status !== 0) {
      console.error(`\nThe ${browser} build failed.`);
      process.exit(1);
    }
  }
  if (!existsSync(file)) {
    console.error(`\nMissing ${file}`);
    process.exit(1);
  }
  const bytes = readFileSync(file);
  const problems = storeProblems(bytes, { version, licenses, ai, browser });
  if (problems.length) {
    failed = true;
    renameSync(file, `${file}.refused`);
    console.error(`\nNOT fit for a store: ${file}\n  - ${problems.join('\n  - ')}\n  (kept as ${file}.refused to look into)`);
  } else console.log(`\nChecked: ${file}\n  ${(statSync(file).size / 1024).toFixed(0)} KB, sha256 ${createHash('sha256').update(bytes).digest('hex')}`);
}
if (failed) process.exit(1);
