/**
 * The second part of the sample library: twelve posts on engineering, startups,
 * research, investing and writing. Every person, handle, company and post here
 * is fictional.
 *
 * Shaped like the posts in demo.ts, and loaded by loadDemoLibrary() after them.
 */
import { classifyTweet, compileCategories } from './classify';
import { defaultCategories } from './db';
import { computeFacets } from './facets';
import { domainOf } from './parse';
import type { Bookmark, TweetData } from './types';

/** Starts with "demo-", so hasDemoData() and removeDemoData() cover these posts too. */
const PREFIX = 'demo-en-';

const DAY = 86_400_000;

interface Person {
  name: string;
  handle: string;
  verified: boolean;
}

const PEOPLE: Person[] = [
  { name: 'Tomas Vidal', handle: 'demo_oncall_notes', verified: false },
  { name: 'Ingrid Solberg', handle: 'demo_small_databases', verified: true },
  { name: 'Marcus Bell', handle: 'demo_termsheets', verified: false },
  { name: 'Mika Mori', handle: 'demo_user_interviews', verified: false },
  { name: 'Clara Weiss', handle: 'demo_replications', verified: true },
  { name: 'Samuel Adeyemi', handle: 'demo_saas_metrics', verified: false },
  { name: 'Helen Fraser', handle: 'demo_clear_memos', verified: false },
  { name: 'Diego Paredes', handle: 'demo_code_review', verified: false },
  { name: 'Leila Nasser', handle: 'demo_marketplaces', verified: false },
  { name: 'Peter Lang', handle: 'demo_trial_reader', verified: false },
  { name: 'June Harper', handle: 'demo_line_editor', verified: false },
  { name: 'Victor Lindgren', handle: 'demo_chip_maps', verified: true },
];

interface ExtraSeed {
  who: number;
  /** Language code X reports for the post. */
  lang: string;
  text: string;
  /** The post's link, rendered as a preview card. */
  link?: { url: string; title: string; description?: string };
  tags: string[];
}

const SEEDS: ExtraSeed[] = [
  { who: 0, lang: 'en', text: 'Postmortem: a retry loop took down our work queue. Every failed task tried again at once, with no limit and no pause, until nothing else could run.\n\nWhat fixed it: exponential backoff, a little jitter and a dead-letter queue.', tags: ['postmortem', 'reliability'] },
  {
    who: 1,
    lang: 'en',
    text: 'When to choose SQLite over a server database: one machine, mostly reads, nobody on call. When to move on: many writers at once, or a second server that needs the same data.',
    link: { url: 'https://www.sqlite.org/whentouse.html', title: 'Appropriate Uses For SQLite' },
    tags: ['sqlite', 'databases'],
  },
  { who: 2, lang: 'en', text: 'How to read a cap table before you join a startup: find the option pool, the liquidation preferences and the fully diluted share count. Your percentage means little until you know what it is a percentage of.', tags: ['cap table', 'equity'] },
  { who: 3, lang: 'en', text: 'Advice for founders on how to interview users without leading them: ask about the last time it happened, never whether they would use it. Then stop talking.', tags: ['user research'] },
  { who: 4, lang: 'en', text: 'Our replication study failed, and that is useful. Same protocol, four times the sample, no effect. Now nobody has to build the next experiment on the first result.', tags: ['replication', 'research'] },
  { who: 5, lang: 'en', text: 'Net revenue retention in one table: start with what last year’s customers paid, add their upgrades, subtract downgrades and cancellations. New customers don’t count. For a SaaS startup it says more than growth does.', tags: ['saas', 'metrics'] },
  { who: 6, lang: 'en', text: 'How to write a clear memo, a thread:\n\n1. Put the decision in the first line\n2. Give three reasons, not ten\n3. Say what would change your mind\n4. Move everything else to an appendix', tags: ['writing', 'memos'] },
  { who: 7, lang: 'en', text: 'My checklist for reviewing a large pull request:\n\n1. Read the description, then the tests\n2. Find the one file that matters\n3. Ask for a split before you ask for changes\n4. Run the code\n5. Comment on names last', tags: ['code review'] },
  { who: 8, lang: 'en', text: 'Unit economics of a marketplace, in three numbers: what one order earns you, what it costs you, and how many orders pay back the cost of finding the buyer. Most startups only know the first.', tags: ['marketplaces', 'startups'] },
  { who: 9, lang: 'en', text: 'How to read the abstract of a clinical trial: What was the primary outcome? Was it chosen before the trial began? How large was the difference, in plain numbers? If one is missing, open the full study.', tags: ['research', 'medicine'] },
  { who: 10, lang: 'en', text: 'The editing advice I give in every writing course: cut the first paragraph. You wrote it to find out what you think. The piece usually starts at the second.', tags: ['writing', 'editing'] },
  {
    who: 11,
    lang: 'en',
    text: 'For investors who follow chips: a map of the semiconductor supply chain, from raw silicon to packaging. The surprise is how many steps have only one or two suppliers.',
    link: { url: 'https://example.com/chip-supply-chain', title: 'The semiconductor supply chain, on one map', description: 'Every step from silicon to packaging, and who depends on whom.' },
    tags: ['semiconductors', 'investing'],
  },
];

function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
}

/**
 * The posts above as full Bookmark records. Categories come
 * from the built-in rules; ingest re-runs them when the posts are written.
 */
export function buildMoreDemoPosts(): Bookmark[] {
  const rand = rng(2026);
  const now = Date.now();
  const compiled = compileCategories(defaultCategories());

  return SEEDS.map((s, i): Bookmark => {
    const p = PEOPLE[s.who]!;
    const id = `${PREFIX}${String(i + 1).padStart(2, '0')}`;
    const savedAt = now - Math.floor(rand() * 200 * DAY) - i * 3_600_000;
    const createdAt = savedAt - Math.floor(rand() * 3 * DAY);
    const likes = Math.floor(Math.pow(rand(), 2.4) * 18_000) + 12;
    const tweet: TweetData = {
      id,
      url: `https://example.com/twtdash-demo/${id}`,
      text: s.text,
      lang: s.lang,
      createdAt,
      author: { id: `en-${s.who}`, name: p.name, handle: p.handle, avatar: '', verified: p.verified, followers: 1000 + Math.floor(rand() * 90_000) },
      media: [],
      links: s.link ? [{ url: s.link.url, display: s.link.url.replace('https://', '').slice(0, 28) + '…', domain: domainOf(s.link.url) }] : [],
      hashtags: [],
      mentions: [],
      card: s.link ? { url: s.link.url, title: s.link.title, description: s.link.description, domain: domainOf(s.link.url) } : undefined,
      metrics: { likes, retweets: Math.floor(likes * 0.12), replies: Math.floor(likes * 0.04), quotes: Math.floor(likes * 0.01), views: likes * (30 + Math.floor(rand() * 40)), bookmarks: Math.floor(likes * 0.3) },
      isReply: false,
      isNote: s.text.length > 280,
    };
    return {
      ...tweet,
      sources: ['bookmark'],
      savedAt,
      capturedAt: now,
      updatedAt: now,
      category: classifyTweet(tweet, compiled).category,
      categorySource: 'rule',
      tags: s.tags,
      collections: [],
      starred: i % 5 === 0 ? 1 : 0,
      archived: 0,
      read: i % 3 === 0 ? 0 : 1,
      note: '',
      facets: computeFacets(tweet),
    };
  });
}
