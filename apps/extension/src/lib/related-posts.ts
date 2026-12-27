/** Posts to read after the open one: in the same category, about the same thing. */
import { stem } from './crossscript';
import type { Bookmark } from './types';

const SHOWN = 4;
const MOST_WORDS = 40;
/** The newest posts of a category that are looked at: in a library of tens of thousands the first look would be felt. */
const LOOKED_AT = 3000;
/** Said in posts about anything. Short words are left out by their length. */
const COMMON = new Set(
  `about above actually after again against almost already also although always amazing another answer anyone anything around away awesome back because become been before being
  below best better between bookmark both bring came cannot check come comes could course days didn different does doesn doing done down during each easy else enough even ever every everyone everything
  example fact feel feels find first follow following found free from full gave getting give given goes going gone gonna good great guys half hand happen happened hard have haven having hear help here
  high hours however idea important inside instead into isnt itself just keep kind knew know known last later learn learned least less life like literally little live long look looking looks lots love made
  make makes making many matter maybe mean means might minutes month months more most much must need needs never next nice nothing often once only other others over part people perfect person place please
  point post posts pretty probably problem question quite read reading real really reason right said same save says second seems seen several share should show simple since small some someone something
  sometimes soon start started still stop story stuff such sure take takes talk tell than thank thanks that their them then there these they thing things think this those though thought thread three through time times
  tips today together told tomorrow took tried true trying turn tweet twitter under understand until update used useful using very video wait want wants ways week weeks well went were what whatever when
  where whether which while whole will with within without wont word words work working works world would write wrong year years yesterday your yourself
  hain hota hoti karna karne karo kiya kuch kaise kyun liye nahi raha rahe sabse unke wala wale
  लिए नहीं क्या कैसे करना करने करें होता होती होते कुछ अपने अपना सबसे साथ बहुत जैसे इसके उनके`
    .split(/\s+/)
    .map(stem),
);

const DIGITS = /^\d+$/;
const LATIN = /^[a-z0-9]+$/;
const TOKEN = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu;

/** The words of a post that could say what it is about, by stem: not names of people, not addresses. Read once per post. */
const read = new WeakMap<Bookmark, readonly string[]>();
function topicWords(b: Bookmark): readonly string[] {
  let words = read.get(b);
  if (words) return words;
  const text = [b.text, b.quoted?.text, b.card?.title, b.article?.title].filter(Boolean).join(' ').replace(/https?:\/\/\S+|@\w+/g, ' ').toLowerCase();
  const out = new Set<string>();
  for (const w of text.match(TOKEN) ?? []) {
    if (w.length < (LATIN.test(w) ? 4 : 3) || DIGITS.test(w) || COMMON.has(w)) continue;
    const s = stem(w);
    if (!COMMON.has(s) && out.add(s).size === MOST_WORDS) break;
  }
  read.set(b, (words = [...out]));
  return words;
}

/**
 * Up to four posts of the category that share a tag, a hashtag or at least two telling words with this one, closest first.
 * None is an answer too: the newest of the category have nothing to do with the open post. Not those in `skip`.
 */
export function relatedPosts(b: Bookmark, all: readonly Bookmark[], skip: readonly Bookmark[]): Bookmark[] {
  const seen = new Set([b.id, ...skip.map((x) => x.id)]);
  const pool: Bookmark[] = [];
  for (const x of all) if (x.category === b.category && !x.archived && !seen.has(x.id) && pool.push(x) === LOOKED_AT) break;
  if (!pool.length) return [];
  const tags = new Set(b.tags);
  const hashtags = new Set(b.hashtags.map((h) => h.toLowerCase()));
  const score = new Float64Array(pool.length);
  const words = new Uint8Array(pool.length);
  const sure = new Uint8Array(pool.length);
  pool.forEach((x, i) => {
    for (const tag of x.tags) if (tags.has(tag)) (score[i]! += 100), (sure[i] = 1);
    for (const h of x.hashtags) if (hashtags.has(h.toLowerCase())) (score[i]! += 20), (sure[i] = 1);
  });
  // A word that a tenth of the category uses is the category, not the post.
  const most = Math.max(3, pool.length / 10);
  const at = new Map<string, number[]>(topicWords(b).map((w) => [w, []]));
  if (at.size) pool.forEach((x, i) => topicWords(x).forEach((w) => at.get(w)?.push(i)));
  for (const posts of at.values()) {
    if (!posts.length || posts.length > most) continue;
    const worth = Math.log(1 + pool.length / (posts.length + 1)) + 1;
    for (const i of posts) (score[i]! += worth), words[i]!++;
  }
  return pool
    .map((x, i) => ({ x, score: score[i]!, ok: sure[i] || words[i]! >= 2 }))
    .filter((r) => r.ok)
    .sort((p, q) => q.score - p.score || q.x.savedAt - p.x.savedAt)
    .slice(0, SHOWN)
    .map((r) => r.x);
}
