/**
 * The two switches of a build for the extension stores, for wxt.config.ts, the preview and zip-store.mjs
 * (src/lib/build.ts is what the code sees of them):
 *   WXT_STORE=1      no update check, no Pro plan, and no AI;
 *   WXT_STORE_AI=1   as well: AI with the user's own key comes back.
 *
 * And one of a build for the website, which comes without the paid plan, as twtdash is free:
 *   WXT_PRO=1        the plan, its licence and its server come back.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** @param {Record<string, string | undefined>} env */
export function storeFlags(env = process.env) {
  const store = env.WXT_STORE === '1';
  return { store, ai: !store || env.WXT_STORE_AI === '1', pro: !store && env.WXT_PRO === '1' };
}

const EN = fileURLToPath(new URL('../src/i18n/en.ts', import.meta.url));

/** They mention AI, but are about posts: a category, a kind of link, a post that a backup brought in already sorted, or a file of posts for an AI app the person uses elsewhere. */
const ABOUT_POSTS = /^(wrapped\.|shelf\.|collectionIcon\.|forAi\.)|^(detail\.source\.ai|detail\.aiSummary|card\.aiSummary)$/;
const PRO_KEY = /^(settings\.(plan|lic(ense(?!s$)|Status)|pro[A-Z]|update|checkUpdates|perMonth|freeFeature|currency|currentPlan|renews|goToPlan|upToDate|checkNow|useProNow|activat)|update\.)/;
const AI_KEY = /^(translate|ask\.error\.(?!generic$)|app\.ai|settings\.(ai[A-Z]|nvidia|key[A-Z](?!words)|model|rerun|waitingFor|allOrganized|autoOrganize|writeGists|organiz))/;

/**
 * The messages a build has no use for, by key.
 * @param {{ pro: boolean; ai: boolean }} flags
 * @returns {string[]}
 */
export function unusedMessages({ pro, ai }, source = readFileSync(EN, 'utf8')) {
  const out = [];
  for (const [, key, text] of source.matchAll(/^ {2}'([^']+)': ?(.*)$/gm)) {
    if (key === 'settings.licenses' || ABOUT_POSTS.test(key)) continue;
    const proOnly = PRO_KEY.test(key) || /Pro$|\.pro[A-Z]|^ask\.error\.api$/.test(key) || /\bPro\b|\{price\}|\b[Ll]icense key\b/.test(text);
    const aiOnly = (AI_KEY.test(key) && !key.startsWith('settings.keywords')) || /\bAI\b|NVIDIA/.test(text);
    if ((!pro && proOnly) || (!ai && (proOnly || aiOnly))) out.push(key);
  }
  return out;
}

/**
 * What Vite needs to build with these switches: their values, and a plugin that leaves those messages out in every language.
 * @param {{ store: boolean; ai: boolean; pro: boolean }} flags
 */
export function storeVite(flags) {
  const define = {
    'import.meta.env.WXT_STORE': JSON.stringify(flags.store ? '1' : ''),
    'import.meta.env.WXT_PRO': JSON.stringify(flags.pro ? '1' : ''),
    'import.meta.env.WXT_STORE_AI': JSON.stringify(flags.store && flags.ai ? '1' : ''),
  };
  if (!flags.store) return { define, plugins: [] };
  const unused = new Set(unusedMessages(flags));
  return {
    define,
    plugins: [
      {
        name: 'twtdash-store-messages',
        enforce: /** @type {const} */ ('pre'),
        /** @param {string} code @param {string} id */
        transform(code, id) {
          // Plain values, so that what they switch off is left out of the files too.
          if (/[\\/]src[\\/]lib[\\/]build\.ts$/.test(id.split('?')[0] ?? '')) return { code: `export const HAS_AI = ${flags.ai}; export const HAS_PRO = ${flags.pro}; export const HAS_UPDATE_CHECK = false; export const STORE = true;`, map: null };
          // Loaded with import(), which makes a file of it even where nothing can call it.
          if (!flags.ai && /[\\/]src[\\/]lib[\\/]ai\.ts$/.test(id.split('?')[0] ?? '')) return { code: 'export {};', map: null };
          // Only the update check asks there; the address would stay behind as a leftover.
          if (/[\\/]shared[\\/]src[\\/]brand\.ts$/.test(id.split('?')[0] ?? '')) return { code: code.replace(/^export const VERSION_URL = .*$/m, "export const VERSION_URL = '';"), map: null };
          if (!/[\\/]src[\\/]i18n[\\/](en|locales[\\/]\w+)\.ts$/.test(id.split('?')[0] ?? '')) return;
          return { code: code.replace(/^ {2}'([^']+)':.*$/gm, (line, key) => (unused.has(key) ? '' : line)), map: null };
        },
      },
    ],
  };
}
