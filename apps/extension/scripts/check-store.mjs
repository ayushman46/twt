/**
 * Is a built zip fit for an extension store? Looks at what is really in it, not at how it was made.
 * Used by zip-store.mjs; tested in src/lib/__tests__/store-build.test.ts.
 */
import { packageProblems, unzip } from '../../web/scripts/check-package.mjs';
import { unusedMessages } from './store-flags.mjs';

/** What must not be in any store build, in any file that is text. */
const NEVER = [
  ['the address of the update check', /api\/version/],
  ['the address of the licence server', /api\/license/],
  ['the address of the Pro server', /api\/(ask|categorize)\b/],
  ['an offer to upgrade', /Upgrade to Pro|Try Pro|Get Pro|twtdash Pro/],
  ['the test tag of a shop link', /demo-21/],
  ['the licence header', /x-twtdash-(license|instance)|licenseKey/i],
];
/** Nor this, in a build without AI. The keyword list for sorting posts by topic has the plain word "nvidia" in it: that is a topic, not a service. */
const NO_AI = [
  ['NVIDIA’s address', /(integrate\.api|build)\.nvidia\.com/i],
  ['the start of an NVIDIA key', /nvapi-/],
  ['an NVIDIA model', /nvidia\/|nemotron/i],
  ['words about NVIDIA', /NVIDIA/],
  ['words about AI features', /AI features|AI sorting|AI is optional|turn AI on|AI चाहें/],
];
/** Things that look like real keys. */
const SECRETS = [
  ['an NVIDIA key', /nvapi-[\w-]{12,}/],
  ['an API key', /\bsk-[A-Za-z0-9_-]{16,}/],
  ['a Google key', /\bAIza[\w-]{30,}/],
  ['a GitHub token', /\b(gh[pousr]_\w{20,}|github_pat_\w{20,})/],
  ['an AWS key', /\bAKIA[0-9A-Z]{16}\b/],
  ['a signed token', /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\./],
  ['a private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

/** The only places the extension's pages may connect to. With AI, NVIDIA too. */
const CONNECT = ["'self'", 'https://api.crossref.org', 'https://api.datacite.org', 'https://*.twimg.com'];

const sorted = (l) => JSON.stringify([...(l ?? [])].sort());

/**
 * What is wrong with it, as plain sentences; an empty list means it can be handed in.
 * @param {Buffer} bytes
 * @param {{ version: string; licenses: string; ai: boolean; browser: 'chrome' | 'firefox' }} want
 */
export function storeProblems(bytes, { version, licenses, ai, browser }) {
  const problems = packageProblems(bytes, { version, licenses });
  let files;
  try {
    files = unzip(bytes);
  } catch {
    return problems;
  }
  const texts = [...files].filter(([name]) => /\.(js|json|html|css|txt|svg)$/.test(name)).map(([name, data]) => [name, data.toString('utf8')]);
  const code = texts.filter(([name]) => name !== 'THIRD_PARTY_LICENSES.txt');
  if (!code.some(([name]) => name.endsWith('.js'))) problems.push('it has no scripts');
  for (const [what, pattern] of [...NEVER, ...(ai ? [] : NO_AI)]) for (const [name, text] of code) if (pattern.test(text)) problems.push(`${name} has ${what} in it`);
  // Never print what was found.
  for (const [what, pattern] of SECRETS) for (const [name, text] of texts) if (pattern.test(text)) problems.push(`${name} has something in it that looks like ${what}`);
  // Messages were left out of the build: nothing may still ask for them.
  const js = code.filter(([name]) => name.endsWith('.js'));
  for (const key of unusedMessages({ pro: false, ai })) for (const [name, text] of js) if (['"', "'", '`'].some((q) => text.includes(q + key + q))) problems.push(`${name} uses the message ${key}, which this build does not have`);

  const raw = files.get('manifest.json')?.toString('utf8');
  if (!raw) return problems;
  const m = JSON.parse(raw);
  const is = (ok, text) => void (ok || problems.push(`its manifest: ${text}`));
  is(sorted(m.permissions) === sorted(['storage', 'unlimitedStorage']), `permissions are ${m.permissions}`);
  is(sorted(m.host_permissions) === sorted(['https://x.com/*', 'https://twitter.com/*']), `host_permissions are ${m.host_permissions}`);
  is(sorted(m.optional_host_permissions) === sorted(ai ? ['https://integrate.api.nvidia.com/*'] : []), `optional_host_permissions are ${m.optional_host_permissions}`);
  is(!m.optional_permissions?.length, `optional_permissions are ${m.optional_permissions}`);
  const csp = m.content_security_policy?.extension_pages ?? '';
  is(csp.includes("script-src 'self';"), 'scripts are not limited to the package');
  is(/connect-src 'self'[^;]*;/.test(csp) && !/connect-src[^;]*vercel\.app/.test(csp), 'it may connect to twtdash’s server');
  const connect = /connect-src ([^;]*)/.exec(csp)?.[1]?.trim().split(/\s+/);
  is(sorted(connect) === sorted([...CONNECT, ...(ai ? ['https://integrate.api.nvidia.com'] : [])]), `connect-src is ${connect?.join(' ')}`);
  is(!m.update_url, 'it has an update_url');
  is(!m.key, 'it has a key');
  for (const l of [m.default_locale ?? '', 'hi']) is(files.has(`_locales/${l}/messages.json`), `there is no _locales/${l || '(no default_locale)'}/messages.json`);
  for (const [name, text] of texts.filter(([n]) => n.startsWith('_locales/'))) {
    const t = JSON.parse(text);
    // The limits of the Chrome Web Store.
    if ((t.extName?.message ?? '').length > 75) problems.push(`${name}: the name is longer than 75 characters`);
    if ((t.extDescription?.message ?? '').length > 132) problems.push(`${name}: the description is longer than 132 characters`);
  }
  is(m.icons?.['128'] && files.has(m.icons['128'].replace(/^\//, '')), 'there is no 128px icon');
  is(m.incognito === 'not_allowed', 'private windows are not ruled out');
  if (browser === 'chrome') is(m.minimum_chrome_version === '116', `minimum_chrome_version is ${m.minimum_chrome_version}`);
  else {
    const gecko = m.browser_specific_settings?.gecko;
    is(!!gecko?.id, 'there is no gecko id');
    is(sorted(gecko?.data_collection_permissions?.optional) === sorted(ai ? ['websiteContent', 'personalCommunications', 'authenticationInfo'] : []), `optional data types are ${gecko?.data_collection_permissions?.optional}`);
  }
  return problems;
}
