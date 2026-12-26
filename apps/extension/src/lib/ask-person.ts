/**
 * Whose posts a question asks for: "@leo_ships", "from Maya Chen", "Maya Chen's posts", "@mayabuilds की पोस्ट",
 * "माया चेन ने क्या कहा". Ask then answers from that person's posts only.
 *
 * Naming someone is not enough: "posts that mention @x", "about @x" and "Virat Kohli ki batting" are about them,
 * not by them. When in doubt nothing is returned and the question is searched like any other: a list that is too
 * wide shows more than was asked for, one that is too narrow hides what was.
 */
import { normalizeText, scriptOf, skeleton, stem, synonymsOf } from './crossscript';
import type { Bookmark } from './types';

export interface NamedPeople {
  /** Handles as the posts write them, without the @. */
  saved: string[];
  /** Handles as typed that no saved post is from. */
  missing: string[];
  isTheirs: (b: Bookmark) => boolean;
  /** The question without them. */
  rest: string;
}

const set = (words: string) => new Set(words.split(/\s+/).map(normalizeText));

const AND = set('and or aur ya और या');
/** "about @x", "mentions @x": the person is the topic. */
const ABOUT = set('about mention mentions mentioning mentioned tag tags tagging tagged quote quotes quoting quoted');
const REPLY = set('reply replies replied replying');
/** "not from @x", "everyone except @x". */
const NOT = set('not except excluding without besides than apart');
const OF = set('ki ke ka की के का');
const OBJECT = set('ko को');
/** After ke / ko: "@x ke baare mein", "@x का ज़िक्र", "@x के अलावा", "@x को छोड़कर". */
const ASIDE = set('baare bare zikr jikr mention mentions tag alawa alava siva siwa chhodkar chhod chodkar बारे ज़िक्र मेंशन टैग अलावा सिवा सिवाय छोड़कर छोड़');
const POST = set('post posts tweet tweets thread threads bookmark bookmarks advice tips tip opinion views take takes salah rai raay baatein baten पोस्ट पोस्ट्स ट्वीट ट्वीट्स थ्रेड थ्रेड्स बुकमार्क सलाह राय बातें टिप्स');
/** "books by James Clear" are his books, which anybody may have posted about, not his posts. */
const WORK = set(
  'book books essay essays article articles course courses film films movie movies song songs album albums podcast podcasts talk talks video videos quote quotes newsletter newsletters paper papers',
);
const SAYS = set('say says said saying think thinks thought write writes wrote written tweet tweets tweeted post posts posted recommend recommends recommended suggest suggests suggested');
const NE = set('ne ने');
/** "What did naval say": only somebody can be asked about like this, so small letters will do. */
const DID = set('did does has');
const SAYS_HINDI = set('kaha kahaa kahi likha likhi likhe bola boli bataya batayi batai post tweet share socha कहा कही लिखा लिखी लिखे बोला बोली बताया बताई बताए पोस्ट ट्वीट शेयर सोचा');

/** One word that is a name to some and a month to everybody. */
const MONTHS = set('january february march april may june july august september october november december');
/** First names that are also words people ask about. "Posts by Grace" is clear; "tips from Grace" is not. */
const ALSO_WORDS = set(
  `summer autumn winter dawn eve sunny star sky rain storm grace faith hope joy charity patience prudence mercy honor justice destiny harmony melody liberty trinity unity serenity
   rose lily daisy iris violet olive ivy sage basil amber ruby pearl crystal jade opal sandy robin jay rusty misty angel will mark bill frank art jack drew grant chance chase hunter mason carpenter baker cook
   cash rich guy buddy lucky king prince earl duke major miles max page penny rob sue wade ward dean dale glen cliff heath lane brook brooks forest field reed wood stone bush ford nova pat gene norm
   dev india asia china paris london austin houston dallas madison jackson lincoln washington victoria georgia jordan israel chad kenya brazil
   aasha asha vikas jyoti prem deepak sapna kiran pooja puja shanti akash aakash prakash kavita umang anand gyan vidya lakshya vijay amar suraj chand tara sagar raja rani shakti bhakti pragati kala bharat
   आशा विकास ज्योति प्रेम दीपक सपना किरण पूजा शांति आकाश प्रकाश कविता उमंग आनंद ज्ञान विद्या लक्ष्य विजय अमर सूरज चांद तारा सागर राजा रानी शक्ति भक्ति प्रगति कला भारत`.trim(),
);

/** Accounts are called these as well: "posts from machine learning" asks for the topic, "from Machine Learning" may not. */
const TOPICS = set(
  'ai ml machine learning data science tech technology web software programming coding code developer developers design ux startup startups business finance money investing marketing growth product productivity career crypto news health history art culture india indian daily weekly friends people experts',
);

/** Handles and names keep their underscores, unlike the words of a topic. */
const WORD = /[\p{L}\p{M}\p{N}_]+/gu;
const HANDLE = /^\w{1,30}$/;
/** What follows the name in "Maya Chen | building in public". */
const NAME_END = /[|(\[{,;:•·–—/]|\s-\s/;
const MAX_NAME = 5;

interface Author {
  handle: string;
  id: string;
}

interface Directory {
  handles: Map<string, Author>;
  /** "maya chen" → everyone called that. */
  names: Map<string, Author[]>;
  /** "2:mcn" → the same by the consonants of the whole name, for one typed in the other script. */
  sounds: Map<string, Array<{ who: Author; script: 'l' | 'd' }>>;
  /** "maya" → everyone whose longer name starts with it. */
  first: Map<string, Author[]>;
}

const directories = new WeakMap<readonly Bookmark[], Directory>();

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

const scriptOfAll = (words: string[]) => {
  const s = scriptOf(words[0]!);
  return s && words.every((w) => scriptOf(w) === s) ? s : null;
};

function directoryOf(bookmarks: readonly Bookmark[]): Directory {
  const known = directories.get(bookmarks);
  if (known) return known;
  const dir: Directory = { handles: new Map(), names: new Map(), sounds: new Map(), first: new Map() };
  for (const { author } of bookmarks) {
    const key = author.handle.toLowerCase();
    if (!key || dir.handles.has(key)) continue;
    const who = { handle: author.handle, id: author.id };
    dir.handles.set(key, who);
    const name = normalizeText(author.name.split(NAME_END)[0] ?? '').match(WORD) ?? [];
    if (!name.length || name.length > MAX_NAME) continue;
    push(dir.names, name.join(' '), who);
    if (name.length < 2) continue;
    push(dir.first, name[0]!, who);
    const script = scriptOfAll(name);
    const sound = script && skeleton(name.join(''));
    if (sound) push(dir.sounds, `${name.length}:${sound}`, { who, script });
  }
  directories.set(bookmarks, dir);
  return dir;
}

interface Word {
  raw: string;
  norm: string;
  start: number;
  end: number;
  at: boolean;
}

function wordsOf(text: string): Word[] {
  return [...text.matchAll(WORD)].map((m) => ({
    raw: m[0],
    norm: normalizeText(m[0]),
    start: m.index,
    end: m.index + m[0].length,
    // "me@example.com" names nobody.
    at: text[m.index - 1] === '@' && !/[\p{L}\p{M}\p{N}_]/u.test(text[m.index - 2] ?? '') && HANDLE.test(m[0]),
  }));
}

/** Is the person at `i` (their words end before `end`) the topic, or the one to leave out? */
function isAside(words: Word[], i: number, end: number): boolean {
  let j = i - 1;
  // "about @a and @b": what is said of the first goes for the second.
  while (words[j]?.at || (words[j] && AND.has(words[j]!.norm) && words[j - 1]?.at)) j--;
  const before = words[j]?.norm ?? '';
  const earlier = words[j - 1]?.norm ?? '';
  if (ABOUT.has(before) || NOT.has(before)) return true;
  if ((before === 'from' || before === 'by') && NOT.has(earlier)) return true;
  if (before === 'to' && REPLY.has(earlier)) return true;
  if (before === 'of' && ABOUT.has(earlier)) return true;
  let k = end;
  while (words[k]?.at || (words[k] && AND.has(words[k]!.norm) && words[k + 1]?.at)) k++;
  const after = words[k]?.norm ?? '';
  return (OF.has(after) || OBJECT.has(after)) && ASIDE.has(words[k + 1]?.norm ?? '');
}

/**
 * How plainly a sentence says that somebody wrote something.
 * sure: even a name that is also a word ("posts by Grace") · asked: somebody is meant, in small letters too ("what did
 * naval say") · maybe: "from design" is a topic and "from Naval" is not, so the name has to look like one.
 */
type Wrote = 'sure' | 'asked' | 'maybe';

function wrote(text: string, words: Word[], i: number, end: number): Wrote | null {
  const before = words[i - 1]?.norm ?? '';
  const ofPosts = POST.has(words[i - 2]?.norm ?? '');
  if (before === 'by') return ofPosts ? 'sure' : WORK.has(words[i - 2]?.norm ?? '') ? null : 'maybe';
  if (before === 'from') return ofPosts ? 'asked' : 'maybe';
  const next = words[end];
  if (!next) return null;
  const soon = (from: number) => words.slice(from, from + 3).some((w) => POST.has(w.norm));
  if (next.norm === 's' && /^['’]$/.test(text.slice(words[end - 1]!.end, next.start))) return soon(end + 1) ? 'sure' : null;
  if (SAYS.has(next.norm)) return DID.has(before) ? 'asked' : 'maybe';
  if (OF.has(next.norm)) return soon(end + 1) ? 'maybe' : null;
  if (NE.has(next.norm)) return words.slice(end + 1).some((w) => SAYS_HINDI.has(w.norm)) ? 'asked' : null;
  return null;
}

/** `isCommon`: words that are never a topic either ("who", "will"). Null when the question asks for nobody's posts. */
export function findPeople(question: string, bookmarks: readonly Bookmark[], isCommon: (word: string) => boolean): NamedPeople | null {
  const text = question.normalize('NFC').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '');
  const words = wordsOf(text);
  if (!words.length) return null;
  const dir = directoryOf(bookmarks);
  const found = new Map<string, Author>();
  const missing = new Map<string, string>();
  const cut: Array<[number, number]> = [];
  // In a question all in capitals, or all in small letters, a capital says nothing.
  const capitalsMean = /\p{Ll}/u.test(text);
  const looksLikeName = (raw: string) => capitalsMean && /^\p{Lu}/u.test(raw);

  /** One word: only when it is clearly a name. */
  const single = (i: number, how: Wrote): Author[] => {
    const { raw, norm } = words[i]!;
    const capital = looksLikeName(raw);
    const byHandle = dir.handles.get(raw.toLowerCase());
    if (byHandle && /[_\d]/.test(raw)) return [byHandle];
    if (norm.length < 3 || MONTHS.has(norm) || TOPICS.has(norm) || isCommon(norm)) return [];
    if (how !== 'sure' && (ALSO_WORDS.has(norm) || synonymsOf(stem(norm)).length)) return [];
    if (how === 'maybe' && !capital) return [];
    // "from Maya Rudolph" is not the Maya you saved. In small letters any word may be the rest of a name.
    const next = words[i + 1];
    if (next && !isCommon(next.norm) && !SAYS.has(next.norm) && (!capital || looksLikeName(next.raw))) return [];
    return dir.names.get(norm) ?? (byHandle ? [byHandle] : (dir.first.get(norm) ?? []));
  };

  /** Several words: a name somebody has. */
  const several = (part: Word[], how: Wrote): Author[] => {
    const norms = part.map((p) => p.norm);
    // "from machine learning" is a topic, even when an account is called that.
    if (how !== 'sure' && !looksLikeName(part[0]!.raw) && norms.every((w) => TOPICS.has(w))) return [];
    const exact = dir.names.get(norms.join(' '));
    if (exact) return exact;
    const script = scriptOfAll(norms);
    const sound = script && skeleton(norms.join(''));
    return sound ? (dir.sounds.get(`${part.length}:${sound}`) ?? []).filter((s) => s.script !== script).map((s) => s.who) : [];
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w.at) {
      if (isAside(words, i, i + 1)) continue;
      const who = dir.handles.get(w.raw.toLowerCase());
      if (who) found.set(who.handle.toLowerCase(), who);
      else missing.set(w.raw.toLowerCase(), w.raw);
      cut.push([w.start - 1, w.end]);
      continue;
    }
    for (let n = Math.min(MAX_NAME, words.length - i); n >= 1; n--) {
      const part = words.slice(i, i + n);
      if (part.some((p) => p.at)) continue;
      const how = wrote(text, words, i, i + n);
      if (!how) continue;
      const who = n === 1 ? single(i, how) : several(part, how);
      // Several people of one name: all of them, unless it is anybody's.
      if (!who.length || who.length > 3) continue;
      if (isAside(words, i, i + n)) break;
      for (const a of who) found.set(a.handle.toLowerCase(), a);
      cut.push([w.start, part[n - 1]!.end]);
      i += n - 1;
      break;
    }
  }
  if (!found.size && !missing.size) return null;

  let rest = '';
  let from = 0;
  for (const [start, end] of cut) {
    rest += `${text.slice(from, start)} `;
    from = end;
  }
  rest += text.slice(from);
  // Someone who changed their handle is still the same person.
  const ids = new Set([...found.values()].map((a) => a.id).filter(Boolean));
  return {
    saved: [...found.values()].map((a) => a.handle),
    missing: [...missing.values()],
    isTheirs: ({ author }) => found.has(author.handle.toLowerCase()) || ids.has(author.id),
    rest,
  };
}
