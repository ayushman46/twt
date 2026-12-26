#!/usr/bin/env node
/**
 * The home page's live search must behave like the extension it stands for.
 *
 *   node tests/demo-search.mjs            check
 *   node tests/demo-search.mjs --write    first regenerate posts.ts and aliases.ts in components/landing/demo
 *
 * Bundles the extension's real search, classifier and sample posts, and the
 * site's port of them (components/landing/demo), then compares:
 *   - every demo post with the extension's sample post: text, author, tags, category, picture;
 *   - the results, and their order, for every word in the posts, the starts of
 *     those words, every word in the extension's Hindi/Hinglish dictionary, and
 *     phrases with words like "in" and "ki" between the ones that matter.
 * Also checks that every example the page offers finds the one post it is
 * about (REMEMBERED), and that everyday searches put a post on the subject
 * first (EVERYDAY).
 * No build or server needed. Exit code 1 on any difference.
 */
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ext = resolve(web, "../extension");
const slash = (p) => p.replaceAll("\\", "/");
const esbuild = createRequire(join(ext, "package.json"))("esbuild");
const work = mkdtempSync(join(tmpdir(), "twtdash-demo-search-"));
const aliasFile = join(web, "components/landing/demo/aliases.ts");

const postFile = join(web, "components/landing/demo/posts.ts");

/**
 * What people type first, and the posts that would be a sensible first hit. The site shows what the extension's search
 * gives, so a miss here is a miss there: "money" and "study" find nothing, because its dictionary goes from Hindi to
 * English and not from one English word to the next. Raise EVERYDAY_LEAST when it learns more.
 */
const EVERYDAY_LEAST = 40;
const EVERYDAY = {
  paper: ["045", "043"], research: ["035", "048", "en-10"], study: ["en-05", "en-10"], dataset: ["048"], replication: ["en-05"], trial: ["en-10"], medicine: ["en-10"],
  database: ["en-02", "006"], sqlite: ["en-02"], postgres: ["006", "051"], postmortem: ["en-01"], "pull request": ["en-08"], "code review": ["en-08"], react: ["005"], python: ["048", "044"], ai: ["001", "002", "003", "040", "049"],
  startup: ["en-03", "en-06", "en-09", "012", "013", "014", "015"], "cap table": ["en-03"], retention: ["en-06", "014"], pricing: ["013"], marketplace: ["en-09"], "user interviews": ["en-04"], customers: ["en-06", "012"],
  investing: ["019", "en-12"], money: ["019", "021"], stocks: ["020"], semiconductor: ["en-12"], bitcoin: ["023", "022"], wallet: ["022"],
  writing: ["en-07", "en-11"], memo: ["en-07"], editing: ["en-11"], newsletter: ["017", "046"], books: ["033"], course: ["034"], podcast: ["050"],
  job: ["051", "038"], hiring: ["051", "038"], remote: ["051", "038"], interview: ["007", "en-04"], figma: ["009"], sleep: ["028"], focus: ["025"],
};

/** The order of "All posts": a mix of subjects first, then the rest as the extension has them. */
const FIRST = ["045", "en-02", "en-11", "019", "009", "en-01", "048", "en-03", "028", "en-07", "012", "005", "en-05", "051", "033", "en-12", "en-08", "030", "en-04", "034", "en-06", "006", "en-10", "041"];

/**
 * The half-memories the page offers, and the one post each is about. The words on the page say that this post is the
 * answer, so each search must find it and nothing else, with every typed word marked in what is shown.
 */
const REMEMBERED = { "2017 attention paper": "045", "postgres diff": "006", "annual pricing": "013", "earnings cash flow": "020" };

/** demo.ts keeps its seeds private: this exposes them to the test only. */
const demoSource = readFileSync(join(ext, "src/lib/demo.ts"), "utf8");
const crossSource = readFileSync(join(ext, "src/lib/crossscript.ts"), "utf8");
const expose = {
  name: "expose",
  setup(build) {
    build.onLoad({ filter: /[\\/]extension[\\/]src[\\/]lib[\\/]demo\.ts$/ }, () => ({ contents: `${demoSource}\nexport { SEEDS, PEOPLE };`, loader: "ts" }));
    build.onLoad({ filter: /[\\/]extension[\\/]src[\\/]lib[\\/]crossscript\.ts$/ }, () => ({ contents: `${crossSource}\nexport { EQUIVALENTS };`, loader: "ts" }));
  },
};

async function load(name, contents) {
  const outfile = join(work, `${name}.mjs`);
  await esbuild.build({
    stdin: { contents, resolveDir: ext, loader: "ts" },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    logLevel: "error",
    // The build tool fills these in; here the extension is the one from the website, not a store's.
    define: { "import.meta.env": "{}" },
    alias: { "@twtdash/shared": resolve(ext, "../../packages/shared/src/index.ts") },
    plugins: [expose],
  });
  return import(pathToFileURL(outfile).href);
}

/** The extension's storage module looks for a browser as it loads; nothing here reads or keeps settings. */
const empty = { get: async () => ({}), set: async () => {}, remove: async () => {}, onChanged: { addListener() {}, removeListener() {} } };
globalThis.chrome = { runtime: { id: "demo-search" }, storage: { local: empty, session: empty, onChanged: empty.onChanged } };

const problems = [];
let checks = 0;
const same = (name, got, want) => {
  checks++;
  if (JSON.stringify(got) !== JSON.stringify(want)) problems.push(`${name}\n    site ${JSON.stringify(got)}\n    app  ${JSON.stringify(want)}`);
};

try {
  const app = await load(
    "app",
    `export { classifyTweet, compileCategories } from "./src/lib/classify";
     export { defaultCategories } from "./src/lib/db";
     export { SearchIndex } from "./src/lib/scan-search";
     export { FILLERS, foldText } from "./src/lib/query";
     export { domainOf } from "./src/lib/parse";
     export { EQUIVALENTS, equivalentsOf, soundOf } from "./src/lib/crossscript";
     export { SEEDS, PEOPLE } from "./src/lib/demo";
     export { demoPicture } from "./src/lib/demo-images";
     export { buildMoreDemoPosts } from "./src/lib/demo-more";`,
  );
  const categories = app.defaultCategories();
  const compiled = app.compileCategories(categories);
  const labels = Object.fromEntries(categories.map((c) => [c.id, c.name]));
  const library = app.SEEDS.map((seed, i) => {
    const s = seed;
    const p = app.PEOPLE[s.who];
    const urls = [...(s.extra ?? []), ...(s.link ? [s.link.url] : [])];
    const tweet = {
      id: String(i + 1).padStart(3, "0"),
      text: s.text,
      author: { name: p.name, handle: p.handle },
      media: [],
      links: urls.map((url) => ({ url, display: `${url.replace("https://", "").slice(0, 28)}…`, domain: app.domainOf(url) })),
      card: s.link ? { url: s.link.url, title: s.link.title, description: s.link.description, domain: app.domainOf(s.link.url) } : undefined,
    };
    const picture = s.media?.length ? app.demoPicture(`${i}-0`) : s.link?.image ? app.demoPicture(`card-${i}`) : undefined;
    return { ...tweet, picture, tags: s.tags ?? [], note: "", collections: [], updatedAt: 1, category: app.classifyTweet(tweet, compiled).category };
  });
  for (const b of app.buildMoreDemoPosts()) library.push({ ...b, id: b.id.replace("demo-", ""), picture: b.media[0]?.url });

  // The site's copy of the posts, written from the app's.
  const sample = [...FIRST.map((id) => library.find((b) => b.id === id)), ...library.filter((b) => !FIRST.includes(b.id))].map((b) => ({
    id: b.id,
    name: b.author.name,
    handle: b.author.handle,
    lang: b.lang ?? "en",
    category: b.category,
    text: b.text,
    tags: b.tags,
    title: b.card?.title,
    more: [b.card?.description, ...b.links.map((l) => l.display)].filter(Boolean).join(" ") || undefined,
    image: b.picture?.match(/^\/demo\/([\w-]+)\.webp$/)[1],
  }));
  const postSource = `/**
 * Generated by \`node tests/demo-search.mjs --write\`: the fictional sample
 * posts the extension ships (apps/extension/src/lib/demo.ts and demo-more.ts),
 * each in the category the extension's own classifier gives it.
 */
import type { DemoPost } from "./mark";

export const DEMO_POSTS: DemoPost[] = ${JSON.stringify(sample, null, 2)};
`;
  const unix = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  if (process.argv.includes("--write")) {
    writeFileSync(postFile, postSource);
    for (const { image } of sample) if (image) copyFileSync(join(ext, `public/demo/${image}.webp`), join(web, `public/media/demo/${image}.webp`));
  }
  same("posts.ts is the app's sample library (run with --write)", unix(postFile) === postSource, true);
  // The same first picture, and the same file: the site has its own copy.
  for (const image of new Set(sample.flatMap((p) => p.image ?? []))) {
    const copy = join(web, `public/media/demo/${image}.webp`);
    same(`${image}.webp is the app's file`, existsSync(copy) && readFileSync(copy).equals(readFileSync(join(ext, `public/demo/${image}.webp`))), true);
  }

  const { DEMO_POSTS, categoryNames } = await load(
    "posts",
    `export { DEMO_POSTS } from "${slash(web)}/components/landing/demo/posts"; export { categoryNames } from "${slash(web)}/lib/i18n/categories";`,
  );
  const mine = DEMO_POSTS.map((p) => library.find((b) => b.id === p.id));

  const labelsHi = categoryNames("hi");

  // The dictionary, cut down to what can match a word in one of the demo posts or category names.
  const wordsOf = (texts) => app.foldText(texts.filter(Boolean).join(" ")).match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const inPosts = [
    ...new Set(mine.flatMap((b) => wordsOf([b.text, b.author.name, b.author.handle, b.card?.title, b.card?.description, ...b.links.map((l) => l.display), ...b.tags]))),
  ];
  const words = [...new Set([...inPosts, ...mine.flatMap((b) => wordsOf([labels[b.category], labelsHi[b.category]]))])];
  const deva = inPosts
    .filter((w) => /^[\u0900-\u097f]+$/.test(w))
    .map((w) => [w, app.soundOf(w)])
    .filter(([, s]) => s.key.length > 1);
  const aliases = {};
  const listed = {};
  for (const form of [...app.EQUIVALENTS.keys()].sort()) {
    const forms = app.equivalentsOf(form);
    const useful = words.filter((w) => forms.some((f) => w.startsWith(f.base) && f.tails.has(w.slice(f.base.length))));
    if (useful.length) aliases[form] = useful;
    if (!/^[a-z]/.test(form)) continue;
    const keys = [...new Set(forms.filter((f) => /[\u0900-\u097f]/.test(f.base)).map((f) => app.soundOf(f.base).key))].filter((k) => deva.some(([, s]) => s.key === k));
    if (keys.length) listed[form] = keys;
  }
  const line = (o) =>
    Object.entries(o)
      .map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)},\n`)
      .join("");
  const source = `/**
 * Generated by \`node tests/demo-search.mjs --write\` from the extension's
 * dictionary and sound rules (apps/extension/src/lib/crossscript.ts), cut down
 * to what can match a post in posts.ts.
 */

/** Words not searched for when there are others. */
export const FILLERS: string[] = ${JSON.stringify([...app.FILLERS])};

/** A dictionary word and the words in the posts that mean the same. */
export const ALIASES: Record<string, string[]> = {
${line(aliases)}};

/** Latin words the dictionary also has in Devanagari, by the consonants of that spelling. */
export const LISTED: Record<string, string[]> = {
${line(listed)}};

/** The Devanagari words in the posts: consonants, and the vowels around them. */
export const SOUNDS: Array<[word: string, consonants: string, vowels: string[]]> = [
${deva.map(([w, s]) => `  ${JSON.stringify([w, s.key, s.vowels])},\n`).join("")}];
`;
  if (process.argv.includes("--write")) writeFileSync(aliasFile, source);
  same("aliases.ts is up to date (run with --write)", unix(aliasFile) === source, true);

  const site = await load("site", `export * from "${slash(web)}/components/landing/demo/search";`);
  const queries = new Set(["", "free course", "naukri bengaluru", "chai or coffee", "sleep walk", "zzz", "हिन्दी", "10", "@demo_clear_memos", "#sqlite", "typograhy", "naukri salry", "chrome naukri", "monson", "क्रिकेट मौसम",
    // Names every object has: not words of the dictionary.
    "constructor", "constructors", "class constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"]);
  const phrases = ["the 2017 paper about attention", "how to write a clear memo", "a map of the supply chain", "tool for the postgres schemas", "jobs in bangalore", "how to sleep better", "hiring in bangalore", "UPSC ki taiyari", "ipl ka toss", "sip ke fayde", "नींद की आदत", "what is the best way to learn", "sleep and habits in the morning", "naukri bangalore mein", "kitaben", "gaane", "nind"];
  for (const q of [...phrases, "in", "how to", "ki", "in and"]) queries.add(q);
  for (const w of words) for (const n of [2, 3, 4, 5, w.length]) queries.add(w.slice(0, n));
  for (const s of crossSource.match(/const SYNONYM_SOURCE[\s\S]*?\n\];/)[0].matchAll(/'([^']+)'/g)) for (const w of s[1].split(" ")) queries.add(w);
  for (const [lang, names] of [["en", labels], ["hi", labelsHi]]) {
    const index = new app.SearchIndex();
    index.sync(mine, { key: lang, of: (b) => names[b.category] });
    const siteIndex = site.indexPosts(DEMO_POSTS, names);
    for (const q of queries) {
      if (!q) continue;
      const want = [...index.search(q)].sort((a, b) => b[1] - a[1] || mine.findIndex((m) => m.id === a[0]) - mine.findIndex((m) => m.id === b[0])).map(([id]) => id);
      same(`search "${q}" (${lang})`, site.search(DEMO_POSTS, siteIndex, q).posts.map((p) => p.id), want);
      same(`search "${q}" (${lang}) says when no post has every word`, !!site.search(DEMO_POSTS, siteIndex, q).partial, index.search(q).partial);
    }
    // "in" and "ki" neither find a post nor get marked in one.
    for (const q of phrases) {
      const { posts, terms } = site.search(DEMO_POSTS, siteIndex, q);
      const marked = posts.flatMap((p) => site.markWords(p.text, terms).filter((r) => r.hit).map((r) => r.text.toLowerCase()));
      same(`"${q}" (${lang}) marks no filler`, marked.filter((w) => app.FILLERS.has(w)), []);
    }
  }

  // Everyday searches: is the first post about what was typed?
  {
    const index = site.indexPosts(DEMO_POSTS, labels);
    const asked = Object.entries(EVERYDAY);
    const off = asked.flatMap(([q, good]) => {
      const first = site.search(DEMO_POSTS, index, q).posts[0]?.id;
      return good.includes(first) ? [] : [`${q} → ${first ?? "nothing"}`];
    });
    console.log(`everyday searches with a sensible first post: ${asked.length - off.length} of ${asked.length}${off.length ? ` (not: ${off.join(", ")})` : ""}`);
    same(`at least ${EVERYDAY_LEAST} everyday searches start with a post on the subject`, asked.length - off.length >= EVERYDAY_LEAST, true);
  }

  // Every example on the page finds the post it describes, alone, and marks each word in what a visitor sees.
  for (const [lang, names] of [["en", labels], ["hi", labelsHi]]) {
    const copy = readFileSync(join(web, `lib/i18n/${lang}.tsx`), "utf8");
    const siteIndex = site.indexPosts(DEMO_POSTS, names);
    const offered = [...copy.matchAll(/\{ label: "[^"]+", query: "([^"]+)"/g)].map((m) => m[1]);
    same(`the examples on the page (${lang})`, offered, Object.keys(REMEMBERED));
    same(`the box opens on the first example (${lang})`, copy.match(/initial: "([^"]+)"/)[1], offered[0]);
    for (const [q, id] of Object.entries(REMEMBERED)) {
      const { posts, terms, partial } = site.search(DEMO_POSTS, siteIndex, q);
      same(`"${q}" (${lang}) finds ${id} and nothing else`, [posts.map((p) => p.id), !!partial], [[id], false]);
      const marked = [posts[0]?.text, posts[0]?.title].flatMap((t) => (t ? site.markWords(t, terms).filter((run) => run.hit).map((run) => run.text.toLowerCase()) : []));
      same(`"${q}" (${lang}) marks every word`, q.split(" ").filter((w) => !marked.some((m) => m.includes(w))), []);
    }
  }
  // The sentence under the first example.
  {
    const post = DEMO_POSTS.find((p) => p.id === "045");
    same("post 045 never says “attention”, the title of its link does", [/attention/i.test(post.text), /attention/i.test(post.title)], [false, true]);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

for (const p of problems.slice(0, 20)) console.log(`FAIL  ${p}`);
console.log(`demo-search: ${checks - problems.length} of ${checks} checks passed`);
process.exit(problems.length ? 1 : 0);
