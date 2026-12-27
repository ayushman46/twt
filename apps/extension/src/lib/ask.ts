/**
 * "Ask your bookmarks".
 *
 *  1. Retrieval runs locally: a Unicode-aware BM25F ranker over the library
 *     (text, quotes, link titles, notes, tags, category, author) that handles
 *     Devanagari and other Indic scripts and drops English, Hindi and Hinglish
 *     stopwords, blended with the substring scanner used by search.
 *  2. The best posts (at most 12, diversified) become numbered context for the model.
 *  3. The answer streams from NVIDIA with the user's own key ("byok") or from
 *     the hosted twtdash API ("pro"). Citations [n] are mapped back to posts
 *     and anything pointing outside the context is dropped.
 *
 * Also: a markdown-lite parser (answers are rendered as React nodes, never
 * as HTML), chat history in localStorage, and post translation.
 */
import {
  AiCallError,
  API_PATHS,
  ASK_LIMITS,
  CITATION_SOURCE,
  INSTANCE_HEADER,
  TRANSLATE_LANGUAGES,
  aiRetryHint,
  apiCallError,
  detectQuestionLanguage,
  finishAnswer,
  openAnswerStream,
  readChatStream,
  requestTranslation,
  sliceText,
  withRetry,
  type AskApiRequest,
  type AskHistoryTurn,
  type AskPostInput,
  type QuestionLanguage,
  type TranslateApiRequest,
  type TranslateLanguageCode,
} from '@twtdash/shared';
import { HAS_AI, HAS_PRO } from './build';
import { API_BASE, aiReady, requestAiAccess, whileAiAllowed } from './ai-config';
import { AskError, accessError, toAskError } from './ai-errors';
import { findPeople, type NamedPeople, type PeopleIn } from './ask-person';
import { neverOpened } from './habits';
import { isLinkOnly } from './from-file';
import { heldTogether } from './query';
import { listed, wordsUsed, type Correction, type SearchHits } from './scan-search';
import { onWipe } from './wipe-signal';
export { AskError, toAskError } from './ai-errors';
import { normalizeText, scriptOf, skeleton, stem, synonymsOf } from './crossscript';
export { normalizeText, skeleton, stem } from './crossscript';
import type { Settings } from './storage';
import type { Bookmark, Category } from './types';

const DAY = 86_400_000;

/* ------------------------------------------------------------------ Text */

/** Letters plus combining marks (Indic vowel signs, viramas) plus digits. C++, C# and F# keep their signs. */
const TOKEN = /[\p{L}\p{M}\p{N}]+(?:\+\+(?<=(?<![\p{L}\p{M}\p{N}])[cC]\+\+)|#(?!\p{L})(?<=(?<![\p{L}\p{M}\p{N}])[cCfF]#))?/gu;

function rawTokens(normalized: string): string[] {
  return normalized.match(TOKEN) ?? [];
}

const STOPWORDS = new Set(
  [
    // English
    'a an the and or but if then than so of to in on at by for from with without into onto about above below over under between',
    'is am are was were be been being do does did done doing have has had having can could would should will shall may might must',
    'i me my mine myself we us our ours you your yours he him his she her it its they them their this that these those there here',
    'what which who whom whose when where why how whats any all some each every much many more most few other such own same',
    'very just also only not no nor too again once up down out off own please tell show give find list get got let lets know',
    'thing things stuff something anything everything someone anyone kind sort way ways like really ever',
    // the domain: every question is about saved posts
    'bookmark bookmarks bookmarked save saved saving saves post posts tweet tweets tweeted thread threads x twitter',
    'summarize summarise summary summaries overview recap explain read reading',
    // time words (windows are detected separately)
    'today yesterday tonight week weeks weekly month months monthly year years day days recent recently latest lately newest new last past ago since',
    // Hinglish
    'kya kyaa kia hai hain mein mai main maine mene mujhe mera meri mere ke ka ki ko se par pe baare bare kaise kaisa kyun kyon kyu',
    'kahan kab kaun batao bataiye bataao dikhao dikha nahi nahin aur ya kuch koi sab saare sare wala wali wale karna karo kiya kiye',
    'tha thi the raha rahi rahe hoga hua hui hue gaya gayi chahiye liye lie apne apna apni isme usme abhi bhi sirf toh hota hoti',
    'hum humne tum aap aapne yeh ye woh wo is us jo ek do kar padha padhe padhi bata aaj kal aajkal hafte hafta mahine mahina saal din pichle pichhle',
    // Hindi (Devanagari)
    'क्या मैंने मैने मेरे मेरी मेरा मुझे मैं के का की को से में पर बारे है हैं था थी थे और या भी कुछ कोई कौन कब कैसे क्यों कहां कहाँ',
    'सब सारे वाला वाली वाले यह ये वह वो इस उस इसमें उसमें लिए कर करो किया किए किये करना बताओ बताइए बताएं बताये दिखाओ चाहिए',
    'रहा रही रहे हुआ हुई हुए गया गई एक ना नहीं तो अब अभी सिर्फ बस अपने अपना अपनी हम हमने तुम आप आपने ने हो होता होती जो तक साथ',
    'ne samri saransh dijiye dijie समरी दें दीजिए दीजिये',
    'सेव सहेजा सहेजे सहेजी पोस्ट पोस्ट्स ट्वीट बुकमार्क संक्षेप सारांश पढ़ा पढ़े आज कल आजकल हफ्ते सप्ताह महीने महीना माह साल दिन पिछले हाल नए नई',
  ]
    .join(' ')
    .split(/\s+/)
    .map((w) => normalizeText(w)),
);

function isStopword(token: string): boolean {
  return STOPWORDS.has(token) || (token.length === 1 && !/\p{N}/u.test(token));
}

/** Tokens → stems for indexing (stopwords are cheap to keep and are never queried). */
function indexTokens(text: string): string[] {
  return rawTokens(normalizeText(text)).map(stemOnce);
}

/** Words repeat across posts: stem each once, and let all posts share the one string. */
const stems = new Map<string, string>();

function stemOnce(token: string): string {
  let s = stems.get(token);
  if (s === undefined) {
    if (stems.size >= 100_000) stems.clear();
    stems.set(token, (s = stem(token)));
  }
  return s;
}

/**
 * Words about the last answer, not about a topic: "translate that to Hindi", "make it shorter", "iska jawab chhota karo".
 * Not stopwords: a first question about Hindi still searches for it. Only a follow-up made of nothing else counts.
 */
const ANSWER_WORDS = new Set(
  [
    'translate translated translation answer answers reply response make rewrite rephrase reword convert write say put turn change again more',
    'short shorter shorten brief briefly long longer simple simpler simplify simply easy easier plain clear clearer detail details detailed elaborate expand',
    'example examples word words sentence sentences line lines paragraph paragraphs point points bullet bullets language version form format english hindi hinglish',
    'tamil telugu bengali bangla marathi gujarati kannada malayalam punjabi urdu odia thanks thank ok okay',
    'jawab jawaab iska iski iske isko ise uska uski uske usko anuvad likho likhiye likh likhkar badlo badal samjhao samjhaiye samjha bolo boliye',
    'chhota chota chhote chote chhoti choti lamba lambe aasan asaan aasaan saral vistar shabd shabdon shabdo bhasha thoda thodi zyada phir dobara shukriya dhanyavad',
    'हिंदी हिन्दी हिंग्लिश अंग्रेजी अंग्रेज़ी इंग्लिश तमिल तेलुगु बंगाली बांग्ला मराठी गुजराती कन्नड़ मलयालम पंजाबी उर्दू अनुवाद जवाब उत्तर',
    'इसका इसकी इसके इसको इसे उसका उसकी उसके उसको उसे छोटा छोटे छोटी लंबा लम्बा आसान सरल विस्तार शब्द शब्दों वाक्य भाषा लिखो लिखें लिखिए लिखकर बदलो बदलें समझाओ समझाएं समझाइए',
    'बोलो बनाओ बनाएं थोड़ा थोड़ी ज्यादा ज़्यादा फिर दोबारा धन्यवाद शुक्रिया',
    'banao banaiye banado',
  ]
    .join(' ')
    .split(/\s+/)
    .flatMap((w) => [normalizeText(w), stem(normalizeText(w))]),
);

/**
 * Words that praise, not words that name: "useful posts about Rust" is a question about Rust, and a post that happens to say
 * "useful" is no better an answer. Left out only when something else says what is asked for: "best books" still has books.
 */
const VALUE_WORDS = new Set(
  [
    'useful helpful good great nice best better top favourite favorite interesting important amazing awesome',
    'accha acchi acche achha achhi achhe badhiya behtareen behtar zaruri zaroori upyogi sabse khaas khas mast',
    'अच्छा अच्छी अच्छे बढ़िया बेहतरीन बेहतर ज़रूरी उपयोगी सबसे ख़ास मज़ेदार',
  ]
    .join(' ')
    .split(/\s+/)
    .flatMap((w) => [normalizeText(w), stem(normalizeText(w))]),
);

/** "Sabse kaam ke tips": there kaam is "of use"; on its own it is work. */
const isValueWord = (w: string, words: string[]) => VALUE_WORDS.has(w) || ((w === 'kaam' || w === 'काम') && words.some((x) => x === 'sabse' || x === 'सबसे'));

/** "in 3 points", "5 lines": a small number says how long, not what about. */
const isAnswerWord = (word: string) => ANSWER_WORDS.has(word) || ANSWER_WORDS.has(stem(word)) || /^\d{1,2}$/.test(word);

/**
 * Words that say what to do with somebody's posts, or with a pile of them, not what they are about: "what does @x think",
 * "the main ideas from @x", "key takeaways from my design posts". Only left out of such questions: "ideas" alone is a topic.
 */
const GIST_WORDS = new Set(
  [
    'say says said saying think thinks thought thoughts write writes wrote written tweeted posted talk talks talked talking opinion opinions view views take takes',
    'idea ideas main key takeaway takeaways point points insight insights tip tips lesson lessons feed compare vs versus best top favourite favorite recommend recommends recommended suggest suggests suggested',
    'kaha kahaa kehna kehte kehta kehti bola boli likha likhi likhte socha sochte sochta raay rai baat baatein baten mukhya khaas khas nichod',
    'कहा कही कहना कहते कहता कहती बोला बोली लिखा लिखी लिखे लिखते सोचा सोचते सोचता राय बात बातें बातों मुख्य खास ख़ास निचोड़ शेयर',
  ]
    .join(' ')
    .split(/\s+/)
    .map(normalizeText),
);

/**
 * "news from @x", "advice from Maya": the same, but only when somebody is named. Without a person they are the topic:
 * "summarize my news bookmarks" (News is a category, and Ask suggests that question itself).
 */
const PERSON_GIST_WORDS = new Set('advice news update updates salah सलाह'.split(' ').map(normalizeText));

const SUMMARY = new RegExp(
  String.raw`\b(?:summari[sz]e|summary|summaries|recap|tl;?dr|takeaways?|(?:key|main) (?:points|ideas|insights|lessons)|(?:give|write)(?: me)? an overview|samri|saransh|nichod)\b|(?<![\p{L}\p{M}])(?:समरी|सारांश|संक्षेप|निचोड|मुख्य बातें)`,
  'u',
);

/** Does the question ask for something to be written, which search alone can't do? */
export const isSummaryRequest = (question: string) => SUMMARY.test(normalizeText(question));

/** Related topic words, for Ask only: library search keeps to what was typed. */
const RELATED = (() => {
  const map = new Map<string, Set<string>>();
  for (const group of ['gym workout exercise fitness', 'diet nutrition protein fitness', 'मनोरंजन entertainment', 'c++ cpp', 'c# csharp', 'f# fsharp']) {
    const list = group.split(' ').map((w) => stem(normalizeText(w)));
    for (const a of list) {
      const set = map.get(a) ?? new Set<string>();
      for (const b of list) if (b !== a) set.add(b);
      map.set(a, set);
    }
  }
  return map;
})();

/* ------------------------------------------------- Cross-language matching */

/* ------------------------------------------------------- Question analysis */

export interface QuestionAnalysis {
  /** Stemmed content terms, deduplicated, in question order. */
  terms: string[];
  /** The same terms unstemmed (for the substring scanner). */
  words: string[];
  /** Per term: translations from the Hindi/Hinglish ↔ English dictionary (stems). */
  alts: string[][];
  /** The terms that are also everyday words (IT, US, WHO): only a post that has them in capitals matches. */
  acronyms: string[];
  /** Handles mentioned as @handle (lowercase). */
  authors: string[];
  since?: number;
  until?: number;
  /** "latest", "recent"… → prefer newer posts. */
  recency: boolean;
  /** "I haven't read": only posts never opened. */
  unread?: boolean;
  language: QuestionLanguage;
}

interface TimeRule {
  re: RegExp;
  /** Only in a question about saving: "what did I save in March". "Rust posts from 2023" asks when they were posted. */
  saving?: boolean;
  /** Null when it is no time after all. */
  window: (now: Date, m: RegExpExecArray) => { since?: number; until?: number } | null;
}

const SAVING = /\b(?:saved|bookmarked|(?:i|we)\s+(?:save|bookmark))\b/;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_NAMES = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec';

const startOfDay = (d: Date, offset = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime();
/** Monday of this week, or of the one `offset` weeks away. */
const startOfWeek = (d: Date, offset = 0) => startOfDay(d, offset * 7 - ((d.getDay() + 6) % 7));
const startOfMonth = (d: Date, offset = 0) => new Date(d.getFullYear(), d.getMonth() + offset, 1).getTime();

const UNIT_DAYS: Record<string, number> = {
  hour: 1 / 24, hours: 1 / 24, hr: 1 / 24, hrs: 1 / 24, ghante: 1 / 24, ghanton: 1 / 24, घंटे: 1 / 24, घंटों: 1 / 24,
  year: 365, years: 365, saal: 365, sal: 365, साल: 365, सालों: 365,
  day: 1, days: 1, din: 1, दिन: 1, दिनों: 1,
  week: 7, weeks: 7, hafte: 7, hafton: 7, हफ्ते: 7, हफ्तों: 7,
  month: 30, months: 30, mahine: 30, महीने: 30, महीनों: 30,
};
/** "The last two weeks", "the past few days". */
const COUNTS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, couple: 2, few: 3, do: 2, teen: 3, दो: 2, तीन: 3 };

/** Not inside a longer word: \b knows only Latin letters, and कल is also in निकल and कलकत्ता. */
const WORD_START = String.raw`(?<![\p{L}\p{M}])`;
const WORD_END = String.raw`(?![\p{L}\p{M}])`;

/** "Last week" as Ask suggests it in each language of the dashboard (`ask.needTopic`), besides English, Hindi and Hinglish. */
const LAST_WEEK = ['গত সপ্তাহ', 'ગયા અઠવાડિયે', 'ಕಳೆದ ವಾರ', 'കഴിഞ്ഞ ആഴ്ച', 'मागचा आठवडा', 'मागच्या आठवड्यात', 'ਪਿਛਲੇ ਹਫ਼ਤੇ', 'கடந்த வாரம்', 'గత వారం'].map(normalizeText).join('|');

const TIME_RULES: TimeRule[] = [
  // "In March", "during May 2024", "since 2023", "since March 5". Without a year it is the last one that has begun.
  {
    saving: true,
    re: new RegExp(String.raw`\b(in|during|since)\s+(?:(${MONTH_NAMES})(?:\s+(0?[1-9]|[12]\d|3[01])(?:st|nd|rd|th)?\b)?(?:,?\s+(?:of\s+)?(20\d\d)|\s+(this|last)\s+year)?|(20\d\d))\b`),
    window: (now, m) => {
      const month = m[2] ? MONTHS.indexOf(m[2].slice(0, 3)) : -1;
      const day = Number(m[3] ?? 1);
      const thisYear = now.getFullYear();
      const begun = new Date(thisYear, month, day).getTime() <= now.getTime();
      const year = Number(m[4] ?? m[6]) || (m[5] ? thisYear - Number(m[5] === 'last') : begun ? thisYear : thisYear - 1);
      const since = new Date(year, Math.max(month, 0), day).getTime();
      if (since > now.getTime()) return null;
      return m[1] === 'since' ? { since } : { since, until: (month < 0 ? new Date(year + 1, 0, 1) : m[3] ? new Date(year, month, day + 1) : new Date(year, month + 1, 1)).getTime() };
    },
  },
  {
    re: /\b(?:last|past|pichle|pichhle)\s+(?:a\s+)?(\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|couple|few|do|teen)\s+(?:of\s+)?(hours?|hrs?|ghante|ghanton|days?|din|weeks?|hafte|hafton|months?|mahine|years?|saal|sal)\b|पिछले\s+(\d{1,3}|दो|तीन)\s+(घंटों|घंटे|दिनों|दिन|हफ्तों|हफ्ते|महीनों|महीने|सालों|साल)/,
    window: (now, m) => {
      const count = m[1] ?? m[3]!;
      return { since: now.getTime() - (COUNTS[count] ?? Number(count)) * (UNIT_DAYS[m[2] ?? m[4]!] ?? 1) * DAY };
    },
  },
  // "aaj kal" is "these days", neither today nor yesterday. कल is also tomorrow, but nothing was saved then.
  { re: new RegExp(String.raw`\btoday\b|\baaj\b(?![\s-]*kal\b)|${WORD_START}आज${WORD_END}(?![\s-]*कल${WORD_END})`, 'u'), window: (now) => ({ since: startOfDay(now) }) },
  {
    re: new RegExp(String.raw`\byesterday\b|(?<!\baaj[\s-]*)\bkal\b(?!\s+ho\b)|(?<!आज[\s-]*)${WORD_START}कल${WORD_END}(?!\s+हो${WORD_END})`, 'u'),
    window: (now) => ({ since: startOfDay(now, -1), until: startOfDay(now) }),
  },
  // "is month" is Hinglish for this month, but "what is month over month growth" is not.
  { re: /\b(?:this\s+week|is\s+week(?![\s-]+(?:over|on|to|by)[\s-]+(?:week|date)\b)|(?:this|is)\s+(?:hafte|hafta))\b|इस\s+(?:हफ्ते|हफ्ता|सप्ताह)/, window: (now) => ({ since: now.getTime() - 7 * DAY }) },
  // "The past month" and "in the last month" run up to now; "last month" is the whole one before this.
  { re: /\b(?:past|(?:in|over|during|within)\s+the\s+last)\s+(week|month|year)\b/, window: (now, m) => ({ since: now.getTime() - ({ week: 7, month: 30, year: 365 }[m[1]!] ?? 7) * DAY }) },
  // The Monday to Sunday before this one, as last month and last year are whole ones.
  { re: new RegExp(String.raw`\b(?:last|pichh?l[aei])\s+(?:week|hafte|hafta)\b|पिछल[ाीे]\s+(?:हफ्ते|हफ्ता|सप्ताह)|${LAST_WEEK}`), window: (now) => ({ since: startOfWeek(now, -1), until: startOfWeek(now) }) },
  { re: /\b(?:this\s+month|is\s+month(?![\s-]+(?:over|on|to|by)[\s-]+(?:month|date)\b)|(?:this|is)\s+(?:mahine|mahina))\b|इस\s+(?:महीने|महीना|माह)/, window: (now) => ({ since: startOfMonth(now) }) },
  { re: /\b(?:last|pichh?l[aei])\s+(?:month|mahine|mahina)\b|पिछल[ाीे]\s+(?:महीने|महीना|माह)/, window: (now) => ({ since: startOfMonth(now, -1), until: startOfMonth(now) }) },
  { re: /\b(?:this\s+year|is\s+year(?![\s-]+(?:over|on|to|by)[\s-]+(?:year|date)\b)|(?:this|is)\s+(?:saal|sal))\b|इस\s+साल/, window: (now) => ({ since: new Date(now.getFullYear(), 0, 1).getTime() }) },
  { re: /\b(?:last|pichh?l[aei])\s+(?:year|saal|sal)\b|पिछल[ाीे]\s+साल/, window: (now) => ({ since: new Date(now.getFullYear() - 1, 0, 1).getTime(), until: new Date(now.getFullYear(), 0, 1).getTime() }) },
];

const RECENCY = /\b(?:recent|recently|latest|lately|newest|new)\b|haal\s+hi|\baaj[\s-]*kal\b|आज[\s-]*कल|हाल\s+(?:ही|में)|नए|नई/;

/**
 * "not read", "unread", "haven't opened", "nahi padha", "bina padhi", "नहीं पढ़ा", "अनपढ़ी": only posts that were never opened.
 * On normalised text (no nukta: पढ़ा is पढा). Read before the stopwords go: every word of it is one.
 */
const UNREAD = new RegExp(
  [
    String.raw`\b(?:unread|unopened|un-read)\b`,
    // "opened", not "open": a door that will not open is a topic.
    // And it is you who has not: "why do people not read books" is a topic.
    String.raw`\b(?:(?<!\b(?:people|person|they|he|she|we|you|users?|readers?|kids|children|students|everyone|everybody|somebody|someone|nobody|men|women|adults|founders|do|does|should|to)\s+)(?:not|never)|have ?n[o'’]?t|did ?n[o'’]?t|has ?n[o'’]?t)\s+(?:i\s+)?(?:yet\s+|been\s+|even\s+)?(?:read|opened)\b(?:\s+yet\b)?`,
    // The endings one by one: "nai padhai" is new studies. And with its h: "zarurat nahi padi" is "was not needed".
    String.raw`\b(?:abhi\s+tak\s+)?(?:nahi+n?|nai|bina)\s+(?:abhi\s+tak\s+)?(?:padh|khol)(?:a+|e+|i+n?|ein|een)\b`,
    String.raw`\b(?:padh|khol)(?:a+|e+|i+n?|ein|een)\s+(?:hi\s+)?nahi+n?\b`,
    String.raw`${WORD_START}(?:नहीं|नही|न|बिना)\s+(?:अभी\s+तक\s+)?(?:पढ|खोल)[ाीे]?(?:ं|गई|गए|गया)?${WORD_END}`,
    String.raw`${WORD_START}(?:पढ|खोल)[ाीे]ं?\s+(?:ही\s+)?(?:नहीं|नही)${WORD_END}`,
    String.raw`${WORD_START}अनपढ[ाीे]${WORD_END}`,
  ].join('|'),
  'u',
);

/** C and R on their own: not C++, C#, R&D, R$, C-suite, Objective-C, 30°C, "C's" or an initial. */
const loneLetter = (letters: string) => String.raw`(?<![\p{L}\p{M}\p{N}_@°&'’.-])(?:${letters})(?![\p{L}\p{M}\p{N}_+#&$'’-]|\.\s?\p{L}|:[\\/])`;

/** Everyday words that are also a topic when typed in capitals: IT jobs, a US visa, WHO guidelines (see FILLERS in lib/query), and the languages C and R. */
const ACRONYM = new RegExp(String.raw`(?<![\p{L}\p{N}_@])(?:IT|US|WHO)(?![\p{L}\p{N}_])|${loneLetter('C|R')}`, 'gu');

/** The acronyms in a question, in lower case. One written in capitals throughout says nothing about any one word. */
function acronymsIn(question: string): Set<string> {
  const latin = question.match(/[A-Za-z][A-Za-z0-9]*/g) ?? [];
  if (latin.length > 2 && !/[a-z]/.test(question)) return new Set();
  return new Set((question.match(ACRONYM) ?? []).map((w) => w.toLowerCase()));
}

export function analyzeQuestion(question: string, now = Date.now()): QuestionAnalysis {
  let text = normalizeText(question);
  const authors = [...text.matchAll(/@([a-z0-9_]{1,15})/g)].map((m) => m[1]!);
  let since: number | undefined;
  let until: number | undefined;
  for (const rule of TIME_RULES) {
    const m = rule.saving && !SAVING.test(text) ? null : rule.re.exec(text);
    const w = m && rule.window(new Date(now), m);
    if (!w) continue;
    since = w.since;
    until = w.until;
    text = `${text.slice(0, m.index)} ${text.slice(m.index + m[0].length)}`;
    break;
  }
  const unread = UNREAD.test(text);
  if (unread) text = text.replace(UNREAD, ' ');
  const recency = RECENCY.test(text) || since !== undefined;
  const words: string[] = [];
  const terms: string[] = [];
  const alts: string[][] = [];
  const capitals = acronymsIn(question);
  const acronyms: string[] = [];
  for (const tok of rawTokens(text)) {
    if (capitals.has(tok)) {
      if (acronyms.includes(tok)) continue;
      acronyms.push(tok);
      terms.push(tok);
      words.push(tok);
      alts.push([]);
      continue;
    }
    if (isStopword(tok)) continue;
    const s = stem(tok);
    if (isStopword(s) || terms.includes(s)) continue;
    terms.push(s);
    words.push(tok);
    alts.push([...new Set([...synonymsOf(s), ...synonymsOf(tok), ...(RELATED.get(s) ?? [])])]);
  }
  return { terms, words, alts, acronyms, authors, since, until, recency, unread, language: detectQuestionLanguage(question) };
}

/* ------------------------------------------------------------- Ranking */

const FIELDS = {
  author: 2.2,
  tags: 1.8,
  note: 1.6,
  category: 1.2,
  body: 1,
  card: 0.8,
  summary: 0.7,
  quoted: 0.7,
} as const;

interface DocStats {
  catName: string;
  /** Weighted term frequency across fields. */
  tf: Map<string, number>;
  /** Weighted length. */
  len: number;
}

function postBody(b: Bookmark): string {
  return [b.article?.title, b.text, b.article?.preview].filter(Boolean).join('\n');
}

function docStats(b: Bookmark, catName: string): DocStats {
  const tf = new Map<string, number>();
  let len = 0;
  const add = (text: string | undefined, weight: number) => {
    if (!text) return;
    const toks = indexTokens(text);
    for (const t of toks) tf.set(t, (tf.get(t) ?? 0) + weight);
    len += toks.length * weight;
  };
  add(`${b.author.name} ${b.author.handle}`, FIELDS.author);
  add(b.tags.join(' '), FIELDS.tags);
  add(b.note, FIELDS.note);
  add(catName, FIELDS.category);
  add(postBody(b), FIELDS.body);
  add([b.card?.title, b.card?.description, ...b.links.map((l) => l.display)].filter(Boolean).join(' '), FIELDS.card);
  add(b.summary, FIELDS.summary);
  add(b.quoted ? `${b.quoted.author.name} ${b.quoted.text}` : undefined, FIELDS.quoted);
  return { catName, tf, len: Math.max(len, 1) };
}

function catNameOf(b: Bookmark, categories?: Map<string, Category>): string {
  return categories?.get(b.category)?.name ?? '';
}

/** Does the post itself write this word in capitals? The index is in lower case, where "IT" and "it" are one word. */
function hasInCapitals(b: Bookmark, acronym: RegExp): boolean {
  const { author, card, quoted } = b;
  return [postBody(b), b.note, b.summary, ...b.tags, author.name, author.handle, card?.title, card?.description, quoted?.author.name, quoted?.text, ...b.links.map((l) => l.display)].some((s) => !!s && acronym.test(s));
}

type Categories = Map<string, Category> | undefined;

/**
 * Ranking statistics for the whole library. One index lives as long as the
 * page and is brought up to date rather than rebuilt: only posts that are new
 * or changed are read again, so coming back to Ask or starring a post costs
 * next to nothing. The work comes as a generator, so it can run in short
 * slices between frames or, if need be, in one go.
 */
class AskIndex {
  private docs = new Map<string, { b: Bookmark; stats: DocStats; run: number }>();
  /** Stem → number of posts containing it. */
  readonly df = new Map<string, number>();
  /** "l:krkt" → Latin words with that skeleton, "d:krkt" → Devanagari ones. May keep words no post uses any more. */
  readonly skeletons = new Map<string, Set<string>>();
  private totalLen = 0;
  private run = 0;
  private doneFor: { bookmarks: Bookmark[]; categories: Categories } | null = null;

  get size(): number {
    return this.docs.size;
  }
  get avgLen(): number {
    return this.docs.size ? this.totalLen / this.docs.size : 1;
  }
  stats(id: string): DocStats | undefined {
    return this.docs.get(id)?.stats;
  }
  isCurrent(bookmarks: Bookmark[], categories: Categories): boolean {
    return this.doneFor?.bookmarks === bookmarks && this.doneFor.categories === categories;
  }

  private add(b: Bookmark, catName: string, run: number): void {
    const stats = docStats(b, catName);
    this.docs.set(b.id, { b, stats, run });
    this.totalLen += stats.len;
    for (const term of stats.tf.keys()) {
      const n = this.df.get(term) ?? 0;
      this.df.set(term, n + 1);
      if (n) continue;
      const script = scriptOf(term);
      const key = script && skeleton(term);
      if (!key) continue;
      const k = `${script}:${key}`;
      const words = this.skeletons.get(k);
      if (words) words.add(term);
      else this.skeletons.set(k, new Set([term]));
    }
  }

  private remove(id: string, stats: DocStats): void {
    this.docs.delete(id);
    this.totalLen -= stats.len;
    for (const term of stats.tf.keys()) {
      const n = this.df.get(term)! - 1;
      if (n) this.df.set(term, n);
      else this.df.delete(term);
    }
  }

  /**
   * Bring the index in line with `bookmarks`, pausing at every `yield`.
   * Stopping half-way is safe: what was read stays, and the next update
   * carries on. A newer update ends an older one that is still paused;
   * returns whether this one got to the end.
   */
  *update(bookmarks: Bookmark[], categories: Categories): Generator<void, boolean> {
    if (this.isCurrent(bookmarks, categories)) return true;
    const run = ++this.run;
    this.doneFor = null;
    for (const b of bookmarks) {
      const have = this.docs.get(b.id);
      const catName = catNameOf(b, categories);
      if (have && have.b === b && have.stats.catName === catName) have.run = run;
      else {
        if (have) this.remove(b.id, have.stats);
        this.add(b, catName, run);
      }
      yield;
      if (run !== this.run) return false;
    }
    if (this.docs.size > bookmarks.length) {
      for (const [id, doc] of this.docs) {
        if (doc.run !== run) this.remove(id, doc.stats);
        yield;
        if (run !== this.run) return false;
      }
    }
    this.doneFor = { bookmarks, categories };
    return true;
  }
}

const askIndex = new AskIndex();

/** The up-to-date index, finishing any work that is left right now. */
function indexFor(bookmarks: Bookmark[], categories: Categories): AskIndex {
  const work = askIndex.update(bookmarks, categories);
  while (!work.next().done);
  return askIndex;
}

/** Longest stretch of index work before the page gets a turn. */
const SLICE_MS = 8;

/** Let input and painting through. Unlike a timer this is not slowed down in a background tab. */
function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

/** One idle moment, or half a second at most. */
function idleMoment(): Promise<void> {
  const idle = (globalThis as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  return idle ? new Promise((resolve) => idle(() => resolve(), { timeout: 500 })) : nextTask();
}

async function updateInSlices(bookmarks: Bookmark[], categories: Categories, pause: () => Promise<void>, signal?: AbortSignal): Promise<boolean> {
  const work = askIndex.update(bookmarks, categories);
  while (!signal?.aborted) {
    const until = performance.now() + SLICE_MS;
    do {
      const step = work.next();
      if (step.done) return step.value;
    } while (performance.now() < until);
    await pause();
  }
  return false;
}

/**
 * Get the ranking statistics ready without blocking the page. Await it before
 * `retrieveForQuestion`, which otherwise does whatever is left in one go.
 * Carries on from what `warmAskIndex` already did.
 */
export async function prepareAskIndex(bookmarks: Bookmark[], categories?: Map<string, Category>, signal?: AbortSignal): Promise<void> {
  // Another update (the library changed meanwhile) may take over; then pick up from there.
  while (!signal?.aborted && !(await updateInSlices(bookmarks, categories, nextTask, signal)));
}

/** Prepare the ranking statistics in idle time so the first question is instant. Returns a function that stops the work. */
export function warmAskIndex(bookmarks: Bookmark[], categories?: Map<string, Category>): () => void {
  const stop = new AbortController();
  void idleMoment().then(() => updateInSlices(bookmarks, categories, idleMoment, stop.signal));
  return () => stop.abort();
}

export interface RankedPost {
  b: Bookmark;
  score: number;
  /** How many of the question's terms the post has. Unset when the question had none. */
  matched?: number;
  /** The words of the post that answer the question, as the index holds them (see markWords). */
  hits?: string[];
}

export interface RankOptions {
  categories?: Map<string, Category>;
  /** id → score from the substring scanner (`searchIndex.search`). */
  substring?: Map<string, number>;
  /** Posts to favour (what the previous answer cited, for vague follow-ups). */
  boostIds?: string[];
  /** Look at these posts only. */
  only?: (b: Bookmark) => boolean;
  now?: number;
}

const K1 = 1.2;
const B = 0.6;

/** Rank the library for a question. Only posts with a positive score are returned, best first. */
export function rankBookmarks(question: string | QuestionAnalysis, bookmarks: Bookmark[], opts: RankOptions = {}): RankedPost[] {
  const now = opts.now ?? Date.now();
  const q = typeof question === 'string' ? analyzeQuestion(question, now) : question;
  const inWindow = (b: Bookmark) => (q.since === undefined || b.savedAt >= q.since) && (q.until === undefined || b.savedAt < q.until);
  const all = opts.only ? bookmarks.filter(opts.only) : bookmarks;
  const windowed = q.since !== undefined || q.until !== undefined ? all.filter(inWindow) : all;
  // A time window with nothing in it shouldn't hide everything; fall back to the whole library.
  const pool = windowed.length ? windowed : all;
  const boost = new Set(opts.boostIds ?? []);
  const recencyWeight = (b: Bookmark) => (q.recency ? 1 + 0.35 * Math.exp(-Math.max(0, now - b.savedAt) / (30 * DAY)) : 1);

  if (!q.terms.length && !q.authors.length) {
    // No topic, person or time ("kya hai?"): everything would match, which answers nothing.
    if (q.since === undefined && q.until === undefined && !q.recency && !opts.only) return [];
    // "What did I save this week?" → the window itself, newest first.
    return pool
      .map((b) => ({ b, score: (boost.has(b.id) ? 2 : 1) + b.savedAt / (now * 10 || 1) }))
      .sort((x, y) => y.score - x.score);
  }

  const corpus = indexFor(bookmarks, opts.categories);
  const idf = (t: string) => {
    const df = corpus.df.get(t) ?? 0;
    return Math.log(1 + (corpus.size - df + 0.5) / (df + 0.5));
  };
  // Each query term, plus: prefix expansions ("crypto" → "cryptocurrency"), dictionary
  // translations ("निवेश" → "invest") and same-sounding words in the other script
  // ("क्रिकेट" → "cricket"), each at a lower weight.
  const inCapitals = new Map(q.acronyms.map((t) => {
    const re = t.length === 1 ? new RegExp(loneLetter(t.toUpperCase()), 'u') : new RegExp(`\\b${t.toUpperCase()}\\b`);
    return [t, new Set(bookmarks.filter((b) => hasInCapitals(b, re)).map((b) => b.id))] as const;
  }));
  const expansions = q.terms.map((t, i) => {
    const posts = inCapitals.get(t);
    if (posts) return [[t, 1, Math.log(1 + (corpus.size - posts.size + 0.5) / (posts.size + 0.5))]] as Array<[string, number, number]>;
    const list: Array<[string, number, number]> = [[t, 1, idf(t)]];
    const seen = new Set([t]);
    const push = (v: string, w: number) => {
      if (seen.has(v) || !corpus.df.has(v)) return;
      seen.add(v);
      list.push([v, w, idf(v)]);
    };
    for (const alt of q.alts?.[i] ?? []) push(alt, 0.8);
    const script = scriptOf(t);
    const key = script && skeleton(t);
    if (key) for (const v of corpus.skeletons.get(`${script === 'l' ? 'd' : 'l'}:${key}`) ?? []) push(v, 0.6);
    if (t.length >= 4) {
      // The twelve most common ones (ties alphabetical), so the answer doesn't depend on the order posts were read in.
      const longer: Array<[string, number]> = [];
      for (const e of corpus.df) if (e[0].length > t.length && e[0].startsWith(t)) longer.push(e);
      longer.sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1));
      for (const [v] of longer.slice(0, 12)) push(v, 0.5);
    }
    return list;
  });
  const avgLen = corpus.avgLen;
  const maxIdf = Math.max(1, ...expansions.flat().map((e) => e[2]));

  let maxSub = 0;
  for (const v of opts.substring?.values() ?? []) maxSub = Math.max(maxSub, v);

  const scored: RankedPost[] = [];
  let top = 0;
  for (const b of pool) {
    const s = corpus.stats(b.id)!;
    const norm = K1 * (1 - B + (B * s.len) / avgLen);
    let score = 0;
    let matched = 0;
    const hits: string[] = [];
    for (const list of expansions) {
      let termScore = 0;
      for (const [t, w, termIdf] of list) {
        const posts = inCapitals.get(t);
        const f = posts ? Number(posts.has(b.id)) : s.tf.get(t);
        if (!f) continue;
        // An acronym was looked for in capitals, and is marked in capitals: not every "it" is IT.
        hits.push(posts ? t.toUpperCase() : t);
        termScore = Math.max(termScore, w * termIdf * ((f * (K1 + 1)) / (f + norm)));
      }
      if (termScore > 0) matched++;
      score += termScore;
    }
    if (expansions.length) score *= 0.5 + matched / expansions.length;
    if (q.authors.includes(b.author.handle.toLowerCase())) score += maxIdf * 3;
    if (score > 0 || boost.has(b.id) || opts.substring?.has(b.id)) scored.push({ b, score, matched, hits });
    top = Math.max(top, score);
  }
  const subWeight = 0.3 * (top || 1);
  for (const r of scored) {
    const sub = opts.substring?.get(r.b.id);
    if (sub && maxSub) r.score += (sub / maxSub) * subWeight;
    if (boost.has(r.b.id)) r.score += 0.5 * (top || 1);
    r.score *= recencyWeight(r.b);
    // Newer wins ties.
    r.score += r.b.savedAt / 1e16;
  }
  return scored.filter((r) => r.score > 1e-3).sort((x, y) => y.score - x.score);
}

/**
 * An answer without AI is a search: the posts the Library lists for the same words, in the Library's order. The rest of what
 * the question found (its words in part, in another script) comes after them, unless those are themselves only close.
 * `close`: they are, and the Library's own sentence says so. Null when the Library has nothing to say here.
 */
export function asLibrary({ ranked, words, people, analysis }: Pick<Retrieval, 'ranked' | 'words' | 'people' | 'analysis'>, search: (words: string) => SearchHits): { ranked: RankedPost[]; full: number; close?: Closeness } | null {
  if (!words || people?.nothing || !ranked.length) return null;
  const hits = search(words);
  const rows = new Map(ranked.map((r) => [r.b.id, r]));
  const { posts, scores } = listed(ranked.map((r) => r.b), hits);
  if (!posts.length) return null;
  const first = posts.sort((a, b) => scores.get(b.id)! - scores.get(a.id)! || b.savedAt - a.savedAt).map((b) => rows.get(b.id)!);
  const { corrections, related } = wordsUsed(posts, hits);
  const partial = hits.partial && analysis.terms.length > 1;
  if (partial || corrections.length || related.length) return { ranked: first, full: 0, close: { partial, corrections, related } };
  const listedIds = new Set(posts.map((b) => b.id));
  return { ranked: [...first, ...ranked.filter((r) => !listedIds.has(r.b.id))], full: first.length };
}

/** How far the Library's search had to go: some of the words, another spelling, or words that mean nearly the same. */
export interface Closeness {
  partial: boolean;
  corrections: Correction[];
  related: Correction[];
}

/** Posts with every word of the question first, each half in its own order. Returns how many those are. */
export function fullFirst(ranked: RankedPost[], terms: number): { ranked: RankedPost[]; full: number } {
  if (terms < 2) return { ranked, full: ranked.length };
  const full = ranked.filter((r) => (r.matched ?? 0) >= terms);
  return full.length && full.length < ranked.length ? { ranked: [...full, ...ranked.filter((r) => (r.matched ?? 0) < terms)], full: full.length } : { ranked, full: full.length };
}

/** Characters of a row's text before the first marked word, at most: about half a line on a phone. */
const MARK_LEAD = 36;

/**
 * A post's words for a result row, the ones the question found marked, from just before the first of them. The words are
 * compared as the index holds them, so "investing" is marked for "invest" and क्रिकेट for "cricket".
 */
export function markWords(text: string, hits: readonly string[] | undefined, max = 280): Array<{ text: string; hit: boolean }> {
  const line = text.replace(/\s+/g, ' ').trim();
  const wanted = new Set(hits);
  const found = wanted.size ? [...line.matchAll(TOKEN)].filter((m) => wanted.has(stemOnce(normalizeText(m[0]))) || wanted.has(m[0])) : [];
  const first = found[0]?.index ?? 0;
  let from = 0;
  if (first > MARK_LEAD * 2) {
    const space = line.indexOf(' ', first - MARK_LEAD);
    from = space >= 0 && space < first ? space + 1 : first;
  }
  const end = from + max;
  const out: Array<{ text: string; hit: boolean }> = [];
  let at = from;
  const push = (s: string, hit: boolean) => s && out.push({ text: s, hit });
  for (const m of found) {
    if (m.index < from || m.index + m[0].length > end) continue;
    push(line.slice(at, m.index), false);
    push(m[0], true);
    at = m.index + m[0].length;
  }
  push(line.slice(at, end), false);
  if (from && out[0]) out[0] = { ...out[0], text: `… ${out[0].text}` };
  if (from && out[0]?.hit) out.unshift({ text: '… ', hit: false }), (out[1] = { ...out[1]!, text: out[1]!.text.slice(2) });
  return out;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Pick the context: the best posts above a relevance floor, at most three per
 * author and no near-duplicates (retweets, cross-posts), up to `limit`.
 */
export function selectContext(ranked: RankedPost[], opts: { limit?: number; minRatio?: number; perAuthor?: number } = {}): Bookmark[] {
  const limit = Math.min(opts.limit ?? 12, ASK_LIMITS.posts);
  const perAuthor = opts.perAuthor ?? 3;
  const floor = (ranked[0]?.score ?? 0) * (opts.minRatio ?? 0.12);
  const picked: Bookmark[] = [];
  const shingles: Array<Set<string>> = [];
  const byAuthor = new Map<string, number>();
  const overflow: Bookmark[] = [];
  for (const { b, score } of ranked) {
    if (picked.length >= limit) break;
    if (score < floor) break;
    // Found by a tag or a note, but its words are not here: nothing to answer from.
    if (isLinkOnly(b)) continue;
    const sh = new Set(indexTokens(postBody(b)).filter((t) => !isStopword(t)));
    if (sh.size >= 4 && shingles.some((s) => jaccard(s, sh) >= 0.8)) continue;
    const key = b.author.handle.toLowerCase();
    if (key && (byAuthor.get(key) ?? 0) >= perAuthor) {
      overflow.push(b);
      continue;
    }
    byAuthor.set(key, (byAuthor.get(key) ?? 0) + 1);
    picked.push(b);
    shingles.push(sh);
  }
  // Diversity is a preference: fill any remaining room with the best of the rest.
  for (const b of overflow) {
    if (picked.length >= limit) break;
    picked.push(b);
  }
  return picked;
}

export interface Retrieval {
  analysis: QuestionAnalysis;
  ranked: RankedPost[];
  context: Bookmark[];
  /** The question named a time window that holds no posts (the whole library was searched). */
  windowEmpty: boolean;
  /** Posts were saved in that window, but none on the topic: `ranked` holds those from other times. */
  topicNotThen?: boolean;
  /** The question names no topic, person or time, and there is nothing to carry over. */
  needsTopic: boolean;
  /** Even the best post has fewer than half of the question's terms. */
  weak: boolean;
  /** The question a later follow-up goes back to: this one, or the one it followed when it names no topic itself. */
  topic: string;
  /** The question asks for these people's posts, and only theirs were searched. */
  people?: PeopleAsked;
  /** The words of its topic as the Library's search takes them. Unset when that reads one of them differently (IT, C++), or there are none. */
  words?: string;
}

export interface PeopleAsked {
  /** Handles with posts in the library. */
  saved: string[];
  /** Handles without any. */
  missing: string[];
  /** What was asked for and they have nothing of: `ranked` holds their other posts. */
  nothing?: 'topic' | 'time';
}

/** The words that only say who tells ("what did people say about"), as the Library's search takes the question: else each would look for something else. */
function askingWords(question: string): (word: string) => boolean {
  const typed = question.split(/\s+/).filter(Boolean);
  const held = heldTogether(typed);
  const words = (asking: boolean) => new Set(typed.filter((_, i) => held[i] === asking).flatMap((w) => rawTokens(normalizeText(w))));
  const [out, rest] = [words(true), words(false)];
  return (w) => out.has(w) && !rest.has(w);
}

/** The analysis of a question, without the words that only say whose posts, or what to do with them. */
function understand(question: string, bookmarks: Bookmark[], now: number): { analysis: QuestionAnalysis; people: NamedPeople | null; aside: Asides } {
  const { named: people, without, topic, rest } = findPeople(question, bookmarks, isStopword);
  const full = analyzeQuestion(rest, now);
  // Somebody the posts are about did not write them.
  const authors = topic ? full.authors.filter((a) => !topic.handles.has(a)) : full.authors;
  const gist = !!people || isSummaryRequest(question);
  const asking = askingWords(question);
  const topical = full.words.some((w) => !asking(w));
  const asked = full.words.map((w) => !(gist && GIST_WORDS.has(w)) && !(people && PERSON_GIST_WORDS.has(w)) && !(topical && asking(w)));
  // "Useful" and "best" are not a topic, unless the question has no other word, person or time to go by.
  const named = !!people || !!without || full.since !== undefined || full.unread || full.words.some((w, i) => asked[i] && !isValueWord(w, full.words));
  const keep = full.words.map((w, i) => asked[i] && !(named && isValueWord(w, full.words)));
  const analysis: QuestionAnalysis = {
    ...full,
    terms: full.terms.filter((_, i) => keep[i]),
    words: full.words.filter((_, i) => keep[i]),
    alts: full.alts.filter((_, i) => keep[i]),
    authors: people ? [...[...people.saved, ...people.missing].map((h) => h.toLowerCase()), ...authors] : authors,
    language: detectQuestionLanguage(question),
  };
  return { analysis, people, aside: { without, topic } };
}

/** "And the monsoon?", "what about Rust?": goes on from the last question. */
const GOES_ON = new RegExp(String.raw`^[^\p{L}]*(?:and|also|but|what\s+about|how\s+about|aur|और)${WORD_END}`, 'u');

type Asides = Pick<PeopleIn, 'without' | 'topic'>;

export interface PreviousTurn {
  /** Its `Retrieval.topic`. */
  question: string;
  citedIds: string[];
  /** The posts it was about, in [n] order. */
  contextIds?: string[];
  /** Carry the topic over only when the new question has none at all (one word may well be a new search). */
  vagueOnly?: boolean;
  /** Whether it looked at unread posts only, when that was changed after it was asked. */
  unread?: boolean;
}

/**
 * Full local retrieval for a question. A vague follow-up ("aur batao", "tell
 * me more") borrows the previous question's terms and favours what it cited,
 * and so does "and Rust?". "What did I save about Rust?" is a new question.
 * One about the answer itself ("translate that to Hindi") gets the same posts.
 */
export function retrieveForQuestion(
  question: string,
  bookmarks: Bookmark[],
  opts: RankOptions & { previous?: PreviousTurn; substringSearch?: (text: string) => Map<string, number>; limit?: number; /** Overrides what the question says: false once its "Unread only" chip was taken away, true for "Only the ones I haven't read". */ unread?: boolean } = {},
): Retrieval {
  const now = opts.now ?? Date.now();
  let { analysis, people, aside } = understand(question, bookmarks, now);
  if (opts.unread !== undefined) analysis = { ...analysis, unread: opts.unread };
  let boostIds = opts.boostIds;
  let topic = question;
  if (opts.previous?.contextIds?.length && analysis.terms.length && !analysis.authors.length && analysis.since === undefined && !analysis.unread && analysis.words.every(isAnswerWord)) {
    const byId = new Map(bookmarks.map((b) => [b.id, b]));
    const same = opts.previous.contextIds.map((id) => byId.get(id)).filter((b): b is Bookmark => !!b && !aside.without?.isTheirs(b));
    if (same.length) return { analysis, ranked: same.map((b, i) => ({ b, score: same.length - i })), context: same.slice(0, ASK_LIMITS.posts), windowEmpty: false, needsTopic: false, weak: false, topic: opts.previous.question };
  }
  // "Which one is the best?": of those, not the posts that say "best".
  if (opts.previous && !opts.previous.vagueOnly && analysis.words.every((w) => /^ones?$/.test(w) || isValueWord(w, analysis.words))) analysis = { ...analysis, terms: [], words: [], alts: [] };
  const goesOn = !analysis.terms.length || (!opts.previous?.vagueOnly && analysis.terms.length === 1 && GOES_ON.test(normalizeText(question)));
  if (opts.previous && goesOn && !analysis.authors.length && !aside.topic && !(opts.previous.vagueOnly && (analysis.since !== undefined || analysis.recency))) {
    // "Except @x" narrows the last question, also for the ones after it.
    const asked = !analysis.terms.length && aside.without ? `${opts.previous.question}. ${question}` : opts.previous.question;
    const before = understand(asked, bookmarks, now);
    const prev = before.analysis;
    if (!analysis.terms.length) {
      topic = asked;
      // "Tell me more" is still about them; "and cricket?" may be about anyone.
      people = before.people;
      aside = { ...aside, without: before.aside.without };
    }
    aside = { ...aside, topic: before.aside.topic };
    const extra = prev.terms.map((t, i) => [t, prev.words[i]!, prev.alts[i]!] as const).filter(([t]) => !analysis.terms.includes(t));
    analysis = {
      ...analysis,
      terms: [...analysis.terms, ...extra.map((e) => e[0])],
      words: [...analysis.words, ...extra.map((e) => e[1])],
      alts: [...analysis.alts, ...extra.map((e) => e[2])],
      acronyms: [...analysis.acronyms, ...prev.acronyms.filter((t) => !analysis.terms.includes(t))],
      authors: analysis.terms.length ? analysis.authors : prev.authors,
      // One period or the other: this week's start with last week's end would hold nothing.
      ...(analysis.since === undefined && { since: prev.since, until: prev.until }),
      recency: analysis.recency || prev.recency,
      unread: opts.unread ?? (analysis.unread || (!analysis.terms.length && (opts.previous.unread ?? prev.unread))),
    };
    boostIds = [...(boostIds ?? []), ...opts.previous.citedIds];
  }
  // The scanner folds case, so it would find every "it" for IT. And it reads "c++" as "c".
  const plain = analysis.words.filter((w) => !analysis.acronyms.includes(w) && !/[+#]$/.test(w));
  const typed = plain.join(' ');
  const words = plain.length === analysis.words.length ? typed || undefined : undefined;
  const substring = opts.substring ?? (opts.substringSearch && typed ? opts.substringSearch(typed) : undefined);
  const { without, topic: about } = aside;
  if (people) return { ...fromPeople(people, analysis, bookmarks, { ...opts, substring, boostIds, now }), topic, words };
  const only = without ? (b: Bookmark) => !without.isTheirs(b) && (!analysis.unread || neverOpened(b)) : analysis.unread ? neverOpened : undefined;
  const windowed = analysis.since !== undefined || analysis.until !== undefined;
  const windowEmpty = windowed && !bookmarks.some((b) => (!only || only(b)) && (analysis.since === undefined || b.savedAt >= analysis.since) && (analysis.until === undefined || b.savedAt < analysis.until));
  const rank = (a: QuestionAnalysis) => rankBookmarks(a, bookmarks, { ...opts, only, substring, boostIds, now });
  let ranked = rank(analysis);
  let topicNotThen = false;
  // Nothing on it from that time does not mean nothing on it at all.
  if (windowed && !windowEmpty && analysis.terms.length && !ranked.length) {
    const anyTime = { ...analysis, since: undefined, until: undefined };
    ranked = rank(anyTime);
    topicNotThen = !!ranked.length;
    if (topicNotThen) analysis = anyTime;
  }
  // Their own posts match by the author's name alone: what others wrote about them goes first.
  if (about) ranked = [...ranked.filter((r) => !about.isTheirs(r.b)), ...ranked.filter((r) => about.isTheirs(r.b))];
  const needsTopic = !analysis.terms.length && !analysis.authors.length && !windowed && !analysis.recency && !analysis.unread && !without;
  const weak = !!ranked.length && !analysis.authors.length && analysis.terms.length > 1 && (ranked[0]!.matched ?? 0) < analysis.terms.length / 2;
  return { analysis, ranked, context: selectContext(ranked, { limit: opts.limit }), windowEmpty, topicNotThen, needsTopic, weak, topic, words };
}

/** How many posts match in all, when an answer reads only some of them. Undefined when it reads them all, or when nothing says what a match is. */
export function matchTotal({ analysis, ranked, context, windowEmpty, people }: Retrieval): number | undefined {
  const { terms, since, until, unread } = analysis;
  if (people?.nothing || (!terms.length && (windowEmpty || (since === undefined && until === undefined && !unread && !people)))) return undefined;
  const total = terms.length ? ranked.filter((r) => (r.matched ?? 0) >= terms.length).length : ranked.length;
  return context.length && total > context.length ? total : undefined;
}

/** Only what these people posted: on the topic, or when there is nothing on it, their other posts. */
function fromPeople(people: NamedPeople, analysis: QuestionAnalysis, bookmarks: Bookmark[], opts: RankOptions & { limit?: number }): Omit<Retrieval, 'topic'> {
  const { since, until, terms } = analysis;
  const named = new Set([...people.saved, ...people.missing].map((h) => h.toLowerCase()));
  const only = analysis.unread ? (b: Bookmark) => people.isTheirs(b) && neverOpened(b) : people.isTheirs;
  // They are in every post left, so they say nothing about which one fits best.
  const q = { ...analysis, authors: analysis.authors.filter((a) => !named.has(a)) };
  const rank = (a: QuestionAnalysis) => (people.saved.length ? rankBookmarks(a, bookmarks, { ...opts, only }) : []);
  const found = rank(q);
  // The scanner also finds letters inside other words. Under "from them, about that" only the words themselves count.
  const ranked = terms.length ? found.filter((r) => r.matched) : found;
  const outside = (since !== undefined || until !== undefined) && !bookmarks.some((b) => only(b) && (since === undefined || b.savedAt >= since) && (until === undefined || b.savedAt < until));
  const shown = ranked.length ? ranked : rank({ ...q, terms: [], words: [], alts: [], acronyms: [], authors: [] });
  return {
    analysis,
    ranked: shown,
    context: selectContext(shown, { limit: opts.limit }),
    windowEmpty: false,
    needsTopic: false,
    weak: !!ranked.length && terms.length > 1 && (ranked[0]!.matched ?? 0) < terms.length / 2,
    people: { saved: people.saved, missing: people.missing, nothing: !people.saved.length ? undefined : outside ? 'time' : ranked.length || !terms.length ? undefined : 'topic' },
  };
}

/* ------------------------------------------------------------- Context */

const pad = (n: number) => String(n).padStart(2, '0');

/** Local calendar date, YYYY-MM-DD. */
export function isoDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function clipText(s: string, max: number): string {
  return s.length <= max ? s : sliceText(s, max).trimEnd() + ' […]';
}

/**
 * One post as model context (kept compact: ~12 of these go in each request).
 * The user's own notes, tags and collections never leave the device; they only
 * help choose which posts to send.
 */
export function toAskPost(b: Bookmark, categoryName?: string): AskPostInput {
  const text = [b.article?.title, b.text || b.article?.preview].filter(Boolean).join('\n');
  const post: AskPostInput = {
    id: b.id,
    author: sliceText(b.author.handle ? `@${b.author.handle} (${b.author.name})` : 'unknown', 200),
    text: clipText(text || b.card?.title || '', 1400),
    saved: isoDate(b.savedAt),
  };
  // The hosted API rejects a whole question over one oversized field.
  if (categoryName) post.category = sliceText(categoryName, 80);
  if (b.quoted) post.quoted = clipText(`@${b.quoted.author.handle}: ${b.quoted.text}`, 500);
  if (b.card?.title) post.cardTitle = sliceText(b.card.domain ? `${b.card.title} (${b.card.domain})` : b.card.title, 400);
  return post;
}

/* ----------------------------------------------------------- Citations */

const CITE_GLOBAL = new RegExp(CITATION_SOURCE, 'gi');
const CITE_AT = new RegExp(CITATION_SOURCE, 'iy');
const CITE_ONLY = new RegExp(`^\`(?:\\s*${CITATION_SOURCE})+\\s*\`$`, 'i');

function expandCitation(list: string): number[] {
  const out: number[] = [];
  for (const part of list.split(/\s*(?:,|and)\s*/i)) {
    const range = /^(?:posts?\s*)?(\d+)\s*[–-]\s*(?:posts?\s*)?(\d+)$/i.exec(part.trim());
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (b >= a && b - a <= 20) for (let n = a; n <= b; n++) out.push(n);
      continue;
    }
    const digits = part.replace(/\D/g, '');
    if (digits) out.push(Number(digits));
  }
  return out;
}

export interface CitationMap {
  /** Valid post numbers in order of first appearance. */
  numbers: number[];
  /** Post ids for `numbers`. */
  ids: string[];
  /** Numbers that pointed outside the context (dropped). */
  invalid: number[];
}

/**
 * Change an answer's words, and leave its code alone: in `items[0]` the [0] is no citation. A code span that holds nothing
 * but a citation is one all the same, unless no post has that number: `[0]` is code.
 */
function outsideCode(answer: string, change: (text: string) => string): string {
  const parts = answer.split(/(```[\s\S]*?(?:```|$)|`[^`\n]+`)/);
  return parts.map((part, i) => (i % 2 && !CITE_ONLY.test(part) ? part : change(part))).join('');
}

export function parseCitations(answer: string, contextIds: string[]): CitationMap {
  const numbers: number[] = [];
  const invalid: number[] = [];
  outsideCode(answer, (text) => {
    for (const m of text.matchAll(CITE_GLOBAL)) {
      for (const n of expandCitation(m[1]!)) {
        if (n >= 1 && n <= contextIds.length) {
          if (!numbers.includes(n)) numbers.push(n);
        } else if (!invalid.includes(n) && !CITE_ONLY.test(text)) invalid.push(n);
      }
    }
    return text;
  });
  return { numbers, ids: numbers.map((n) => contextIds[n - 1]!), invalid };
}

/** Rewrite citations to the canonical `[n]` form and drop the ones that point outside the context. */
export function cleanCitations(answer: string, count: number): string {
  return outsideCode(answer, (text) => {
    const cleaned = text.replace(CITE_GLOBAL, (_all, list: string) => {
      const valid = [...new Set(expandCitation(list).filter((n) => n >= 1 && n <= count))];
      return valid.map((n) => `[${n}]`).join('');
    });
    return /^`\s*`$/.test(cleaned) ? text : cleaned;
  });
}

/* ------------------------------------------------------- Markdown-lite */

export type MdInline =
  | { t: 'text'; v: string }
  | { t: 'strong'; c: MdInline[] }
  | { t: 'em'; c: MdInline[] }
  | { t: 'code'; v: string }
  | { t: 'link'; href: string; c: MdInline[] }
  | { t: 'cite'; n: number };

export type MdBlock =
  | { t: 'p'; c: MdInline[] }
  | { t: 'h'; c: MdInline[] }
  | { t: 'quote'; c: MdInline[] }
  | { t: 'list'; ordered: boolean; start: number; items: Array<{ c: MdInline[]; depth: number }> }
  | { t: 'pre'; v: string };

interface MdOptions {
  /** Citations above this are dropped (0 → keep none). Default: keep all. */
  maxCite?: number;
  /** Still streaming: tolerate unfinished syntax at the end. */
  streaming?: boolean;
}

const WORDCH = /[\p{L}\p{N}]/u;
const LINK_AT = /\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)]{1,2000})\)/y;
const URL_AT = /https?:\/\/[^\s<>()[\]{}"'`]+/y;

export function safeHref(href: string): string | null {
  try {
    const u = new URL(href);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * One address, with or without its closing slash. The #fragment counts: the page it opens can read it, so it can carry
 * your question away as well as a ?query can. Null for anything that isn't a plain web address.
 */
export function linkKey(url: string): string | null {
  const href = safeHref(url);
  if (!href) return null;
  const u = new URL(href);
  // "https://mybank.in@evil.example" opens evil.example.
  if (u.username || u.password) return null;
  return u.href.replace(/\/$/, '');
}

/**
 * The exact addresses in these posts: the only places an answer may link to. The same website is not enough. A post
 * could get the model to add your question or other posts to its own address, and one click would send them there.
 */
export function linkKeys(posts: Bookmark[]): Set<string> {
  const keys = new Set<string>();
  for (const b of posts) {
    const inText = `${b.text}\n${b.quoted?.text ?? ''}`.match(/https?:\/\/\S+/g) ?? [];
    for (const url of [b.url, b.card?.url, ...b.links.map((l) => l.url), ...inText.map((u) => u.replace(/[)\]}>.,;:!?…।'"’”]+$/, ''))]) {
      const key = url && linkKey(url);
      if (key) keys.add(key);
    }
  }
  return keys;
}

const inlineText = (nodes: MdInline[]): string => nodes.map((n) => ('v' in n ? n.v : 'c' in n ? inlineText(n.c) : '')).join('');

/** Does the text of a link start with the site it really opens? */
export function showsHost(link: { href: string; c: MdInline[] }): boolean {
  const host = new URL(link.href).hostname;
  const text = inlineText(link.c).trim().toLowerCase().replace(/^https?:\/\//, '');
  return text.startsWith(host) && !/^[^/?#]/.test(text.slice(host.length));
}

/** Invisible characters that reorder the text around them, so a link or name can read as another one. */
const DIRECTION_OVERRIDES = /[\u202A-\u202E\u2066-\u2069]/g;

function parseInline(s: string, opts: MdOptions): MdInline[] {
  const out: MdInline[] = [];
  let buf = '';
  const flush = () => {
    if (buf) out.push({ t: 'text', v: buf });
    buf = '';
  };
  let i = 0;
  while (i < s.length) {
    const ch = s[i]!;
    if (ch === '`') {
      const end = s.indexOf('`', i + 1);
      if (end > i + 1) {
        flush();
        out.push({ t: 'code', v: s.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
      if (end < 0 && opts.streaming && i + 1 < s.length) {
        flush();
        out.push({ t: 'code', v: s.slice(i + 1) });
        break;
      }
    }
    if (ch === '[' || ch === '【') {
      CITE_AT.lastIndex = i;
      const cm = CITE_AT.exec(s);
      if (cm) {
        flush();
        const seen = new Set<number>();
        for (const n of expandCitation(cm[1]!)) {
          if (seen.has(n) || n < 1 || (opts.maxCite !== undefined && n > opts.maxCite)) continue;
          seen.add(n);
          out.push({ t: 'cite', n });
        }
        i += cm[0].length;
        continue;
      }
      LINK_AT.lastIndex = i;
      const lm = LINK_AT.exec(s);
      const href = lm ? safeHref(lm[2]!) : null;
      if (lm && href) {
        flush();
        out.push({ t: 'link', href, c: parseInline(lm[1]!, opts) });
        i += lm[0].length;
        continue;
      }
    }
    if ((ch === '*' || ch === '_') && s[i + 1] === ch) {
      const mark = ch + ch;
      const end = s.indexOf(mark, i + 2);
      if (end > i + 2) {
        flush();
        out.push({ t: 'strong', c: parseInline(s.slice(i + 2, end), opts) });
        i = end + 2;
        continue;
      }
      if (end < 0 && opts.streaming) {
        flush();
        const rest = s.slice(i + 2);
        if (rest) out.push({ t: 'strong', c: parseInline(rest, opts) });
        break;
      }
    }
    if ((ch === '*' || ch === '_') && s[i + 1] && s[i + 1] !== ' ' && s[i + 1] !== ch && !(ch === '_' && i > 0 && WORDCH.test(s[i - 1]!))) {
      let end = -1;
      for (let j = i + 1; j < s.length; j++) {
        const c = s[j]!;
        if (c === '\n') break;
        if (c === ch && s[j - 1] !== ' ' && s[j + 1] !== ch && !(ch === '_' && WORDCH.test(s[j + 1] ?? ''))) {
          end = j;
          break;
        }
      }
      if (end > i + 1) {
        flush();
        out.push({ t: 'em', c: parseInline(s.slice(i + 1, end), opts) });
        i = end + 1;
        continue;
      }
    }
    if (ch === 'h' && (i === 0 || !WORDCH.test(s[i - 1]!))) {
      URL_AT.lastIndex = i;
      const um = URL_AT.exec(s);
      if (um) {
        const raw = um[0].replace(/[.,;:!?…]+$/, '');
        const href = safeHref(raw);
        if (href) {
          flush();
          out.push({ t: 'link', href, c: [{ t: 'text', v: raw }] });
          i += raw.length;
          continue;
        }
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return out;
}

/**
 * Parse the small Markdown subset answers use into a tree the UI renders as
 * React elements. Nothing here is ever treated as HTML.
 */
export function parseMarkdownLite(src: string, opts: MdOptions = {}): MdBlock[] {
  let text = src.replace(DIRECTION_OVERRIDES, '').replace(/\r\n?/g, '\n');
  // Mid-stream, hide a citation that is still being typed ("[1", "[2, ").
  if (opts.streaming) text = text.replace(/[[【][\d\s,–-]*$/, '');
  const lines = text.split('\n');
  const blocks: MdBlock[] = [];
  let para: string[] = [];
  let list: Extract<MdBlock, { t: 'list' }> | null = null;
  let quote: string[] = [];
  const flushPara = () => {
    if (para.length) blocks.push({ t: 'p', c: parseInline(para.join('\n').trim(), opts) });
    para = [];
  };
  const flushQuote = () => {
    if (quote.length) blocks.push({ t: 'quote', c: parseInline(quote.join('\n').trim(), opts) });
    quote = [];
  };
  const flushAll = () => {
    flushPara();
    flushQuote();
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (/^\s*```/.test(line)) {
      flushAll();
      const body: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i]!); i++) body.push(lines[i]!);
      blocks.push({ t: 'pre', v: body.join('\n') });
      continue;
    }
    if (!line.trim()) {
      flushPara();
      flushQuote();
      // A blank line between list items keeps the list going.
      if (list && !/^\s*(?:[-*•]|\d{1,3}[.)])\s+/.test(lines[i + 1] ?? '')) list = null;
      continue;
    }
    if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      flushAll();
      continue;
    }
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line);
    if (heading) {
      flushAll();
      blocks.push({ t: 'h', c: parseInline(heading[1]!.replace(/\s+#+\s*$/, ''), opts) });
      continue;
    }
    const q = /^\s*>\s?(.*)$/.exec(line);
    if (q) {
      flushPara();
      list = null;
      quote.push(q[1]!);
      continue;
    }
    const bullet = /^(\s*)[-*•]\s+(.*)$/.exec(line);
    const ordered = /^(\s*)(\d{1,3})[.)]\s+(.*)$/.exec(line);
    if (bullet || ordered) {
      flushPara();
      flushQuote();
      const indent = (bullet ?? ordered)![1]!.replace(/\t/g, '    ').length;
      const depth = indent >= 2 ? 1 : 0;
      const content = bullet ? bullet[2]! : ordered![3]!;
      const isOrdered = !bullet;
      if (!list || (depth === 0 && list.ordered !== isOrdered)) {
        list = { t: 'list', ordered: isOrdered, start: isOrdered ? Number(ordered![2]) : 1, items: [] };
        blocks.push(list);
      }
      list.items.push({ c: parseInline(content.trim(), opts), depth });
      continue;
    }
    if (list && /^\s+\S/.test(line)) {
      // Continuation of the previous list item.
      const last = list.items[list.items.length - 1]!;
      last.c.push({ t: 'text', v: ' ' }, ...parseInline(line.trim(), opts));
      continue;
    }
    if (quote.length) flushQuote();
    list = null;
    para.push(line);
  }
  flushPara();
  flushQuote();
  return blocks;
}

/** Plain-text version of an answer for the clipboard, with a numbered source list under `heading`. */
export function answerToClipboard(answer: string, sources: Array<{ n: number; b: Bookmark }>, heading = 'Sources'): string {
  const text = answer
    .replace(DIRECTION_OVERRIDES, '')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
  if (!sources.length) return text;
  return `${text}\n\n${heading}:\n${sources.map(({ n, b }) => `[${n}] ${b.author.handle ? `@${b.author.handle}: ` : ''}${b.url}`).join('\n')}`;
}

/* ------------------------------------------------------------ AI calls */

/** Ask the browser for what this AI provider needs. Call it first thing in a click / key handler. Throws when it is refused. */
export async function ensureAiAccess(settings: Settings): Promise<void> {
  if (HAS_AI && !(await requestAiAccess(settings.ai.provider))) throw accessError(settings.ai.provider);
}
export { ensureAiAccess as ensureNvidiaAccess };

function proHeaders(settings: Settings, accept: string): Record<string, string> {
  return {
    'content-type': 'application/json',
    accept,
    authorization: `Bearer ${settings.license?.key ?? ''}`,
    [INSTANCE_HEADER]: settings.license?.instanceId ?? '',
  };
}

/** Someone is waiting: a couple of quick tries for a busy server, never a long silent wait. Offline is reported at once. */
function quickRetry<T>(fn: () => Promise<T>, signal: AbortSignal): Promise<T> {
  return withRetry(fn, {
    attempts: 3,
    baseMs: 400,
    capMs: 2_000,
    maxWaitMs: 8_000,
    signal,
    hint: (err) => (err instanceof AiCallError && err.kind === 'network' ? { retry: false } : aiRetryHint(err)),
  });
}

/** POST /api/ask; anything but a 2xx reply becomes an `AiCallError`. */
async function postPro(body: AskApiRequest | TranslateApiRequest, settings: Settings, accept: string, signal: AbortSignal, doFetch: typeof fetch): Promise<Response> {
  let res: Response;
  try {
    res = await doFetch(API_BASE + API_PATHS.ask, { method: 'POST', headers: proHeaders(settings, accept), body: JSON.stringify(body), signal });
  } catch (err) {
    if (signal.aborted && (signal.reason as Error | undefined)?.name !== 'TimeoutError') throw err;
    throw new AiCallError(signal.aborted ? 'The AI service took too long to respond.' : 'Could not reach the AI service.', 'network');
  }
  if (!res.ok) throw await apiCallError(res);
  return res;
}

function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export interface AskAiOptions {
  question: string;
  context: Bookmark[];
  settings: Settings;
  categories?: Map<string, Category>;
  history?: AskHistoryTurn[];
  signal?: AbortSignal;
  /** Full visible answer so far. */
  onText?: (text: string) => void;
  now?: number;
  /** Tests inject a mock. */
  fetch?: typeof fetch;
}

export interface AskAiResult {
  /** Citations normalised to `[n]`; ones outside the context removed. */
  answer: string;
  contextIds: string[];
  citedIds: string[];
  /** Citations that pointed outside the context and were dropped. */
  droppedCitations: number[];
  model?: string;
  /** The answer is incomplete: length limit, or the connection failed part-way (`interrupted`). */
  truncated: boolean;
  /** The stream broke off; asking again may give the full answer. */
  interrupted?: boolean;
  /** The user pressed stop; `answer` holds what arrived. */
  stopped: boolean;
}

function finalize(raw: string, contextIds: string[], extra: Pick<AskAiResult, 'model' | 'truncated' | 'interrupted' | 'stopped'>): AskAiResult {
  const parsed = parseCitations(raw, contextIds);
  return { answer: cleanCitations(raw, contextIds.length).trim(), contextIds, citedIds: parsed.ids, droppedCitations: parsed.invalid, ...extra };
}

async function askAiNow(opts: AskAiOptions): Promise<AskAiResult> {
  const { settings, context, signal } = opts;
  if (!aiReady(settings)) throw new AskError('ask.error.setup', undefined, 'config');
  const provider = HAS_PRO && settings.ai.provider === 'pro' ? 'pro' : 'byok';
  const model = settings.ai.model;
  const posts = context.slice(0, ASK_LIMITS.posts).map((b) => toAskPost(b, opts.categories?.get(b.category)?.name));
  const contextIds = context.slice(0, ASK_LIMITS.posts).map((b) => b.id);
  const question = sliceText(opts.question.trim(), ASK_LIMITS.questionChars);
  const history = (opts.history ?? []).slice(-3).map((h) => ({ question: sliceText(h.question, ASK_LIMITS.questionChars), answer: sliceText(h.answer, ASK_LIMITS.historyChars) }));
  const today = isoDate(opts.now ?? Date.now());
  const doFetch = opts.fetch ?? fetch;
  const combined = withTimeout(signal, 150_000);
  let latest = '';
  const onText = (t: string) => {
    latest = t;
    opts.onText?.(t);
  };

  try {
    // Only opening the stream is retried: once text arrives the question has been counted.
    const res = await quickRetry(
      () =>
        !HAS_PRO || provider === 'byok'
          ? openAnswerStream({ apiKey: settings.ai.apiKey.trim(), model, question, posts, history, today, signal: combined, fetch: doFetch })
          : postPro({ question, posts, history, today, stream: true }, settings, 'text/event-stream', combined, doFetch),
      combined,
    );
    const out = await readChatStream(res, { onText, signal: combined });
    const done = finishAnswer(out, HAS_PRO && provider === 'pro' ? out.model || 'twtdash Pro' : model);
    return finalize(done.answer, contextIds, { model: done.model, truncated: done.truncated, interrupted: out.interrupted, stopped: false });
  } catch (err) {
    if (signal?.aborted) return finalize(latest, contextIds, { truncated: false, stopped: true });
    // The stream broke part-way: keep what the reader already has, marked as incomplete.
    if (latest.trim() && aiRetryHint(err).retry) return finalize(latest, contextIds, { model: provider === 'pro' ? undefined : model, truncated: true, interrupted: true, stopped: false });
    throw toAskError(err, model, provider) ?? err;
  }
}

/* ------------------------------------------------- Local-only messages */

/** Shown (without calling the AI) when nothing in the library matches. */
export function noMatchMessage(language: QuestionLanguage): string {
  if (language === 'devanagari') return 'आपकी सेव की हुई पोस्ट में इस बारे में कुछ नहीं मिला। दूसरे शब्दों में पूछकर देखें, या अपने नए बुकमार्क सिंक करें।';
  if (language === 'hinglish') return 'Aapke saved posts mein iske baare mein kuch nahi mila. Doosre words mein poochh kar dekhiye, ya apne naye bookmarks sync kijiye.';
  return 'Nothing in your saved posts matches that. Try different words, or sync your latest bookmarks.';
}

/** Shown when a question asks for the posts of someone nothing was saved from. `handles`: "a" or "a, @b". */
export function notSavedMessage(language: QuestionLanguage, handles: string): string {
  if (language === 'devanagari') return `आपने @${handles} की कोई पोस्ट सेव नहीं की है।`;
  if (language === 'hinglish') return `Aapne @${handles} ki koi post save nahi ki hai.`;
  return `You haven’t saved anything from @${handles}.`;
}

/** Shown when a question names nothing to look for. */
export function needTopicMessage(language: QuestionLanguage): string {
  if (language === 'devanagari') return 'कोई विषय, किसी का नाम या समय बताएं, जैसे “निवेश” या “पिछला हफ्ता”।';
  if (language === 'hinglish') return 'Koi topic, kisi ka naam ya time bataiye, jaise “investing” ya “pichhle hafte”.';
  return 'Name a topic, a person or a time, for example “investing” or “last week”.';
}

/* -------------------------------------------------------- Suggestions */

const TOPIC_WORDS: Record<string, { en: string; hi: string; hinglish: string }> = {
  ai: { en: 'AI', hi: 'AI', hinglish: 'AI' },
  dev: { en: 'programming', hi: 'प्रोग्रामिंग', hinglish: 'programming' },
  design: { en: 'design', hi: 'डिज़ाइन', hinglish: 'design' },
  startups: { en: 'startups', hi: 'स्टार्टअप', hinglish: 'startups' },
  marketing: { en: 'marketing', hi: 'मार्केटिंग', hinglish: 'marketing' },
  finance: { en: 'investing', hi: 'निवेश', hinglish: 'investing' },
  crypto: { en: 'crypto', hi: 'क्रिप्टो', hinglish: 'crypto' },
  productivity: { en: 'productivity', hi: 'प्रोडक्टिविटी', hinglish: 'productivity' },
  career: { en: 'career', hi: 'करियर', hinglish: 'career' },
  science: { en: 'science', hi: 'विज्ञान', hinglish: 'science' },
  health: { en: 'fitness', hi: 'सेहत', hinglish: 'fitness' },
  learning: { en: 'learning', hi: 'पढ़ाई', hinglish: 'learning' },
  tools: { en: 'tools', hi: 'टूल्स', hinglish: 'tools' },
  news: { en: 'news', hi: 'न्यूज़', hinglish: 'news' },
  culture: { en: 'movies and culture', hi: 'मनोरंजन', hinglish: 'entertainment' },
  humor: { en: 'memes', hi: 'मीम्स', hinglish: 'memes' },
};

export interface Suggestion {
  text: string;
  lang: 'en' | 'hi' | 'hinglish';
}

function topicFor(c: Category) {
  const known = TOPIC_WORDS[c.id];
  if (known) return known;
  const name = c.name.replace(/\s*&.*$/, '').trim() || c.name;
  return { en: name, hi: name, hinglish: name };
}

/**
 * Starter questions from the library's own top categories and authors, in the
 * language of the UI: English in an English UI, Hindi and Hinglish in a Hindi UI.
 * Other Indian-language UIs (and callers that pass no locale) get a mix of the three.
 * Never from tags: a clicked question is sent to the AI, and tags stay on the device.
 */
export function suggestQuestions(input: {
  bookmarks: Bookmark[];
  categories: Category[];
  categoryCounts: Map<string, number>;
  authors: Array<{ handle: string; count: number }>;
  now?: number;
  /** UI language code ('en', 'hi', …). */
  locale?: string;
  /** Without AI, only what search can answer is suggested: no summaries, no "main ideas". Default: with. */
  ai?: boolean;
}): Suggestion[] {
  const now = input.now ?? Date.now();
  const top = input.categories
    .filter((c) => c.id !== 'other' && (input.categoryCounts.get(c.id) ?? 0) > 0)
    .sort((a, b) => (input.categoryCounts.get(b.id) ?? 0) - (input.categoryCounts.get(a.id) ?? 0));
  const monthStart = startOfMonth(new Date(now));
  const thisMonth = new Map<string, number>();
  let recentCount = 0;
  for (const b of input.bookmarks) {
    if (b.savedAt >= monthStart) thisMonth.set(b.category, (thisMonth.get(b.category) ?? 0) + 1);
    if (b.savedAt >= now - 7 * DAY) recentCount++;
  }
  const out: Suggestion[] = [];
  const [c1, c2, c3] = top;
  const monthlyTop = top.find((c) => (thisMonth.get(c.id) ?? 0) >= 2);
  const topAuthor = input.authors[0] && input.authors[0].count >= 2 ? input.authors[0] : undefined;
  if (input.ai === false) {
    const about = (c: Category | undefined, hindi: boolean) => {
      if (c) out.push(hindi ? { text: `${topicFor(c).hi} के बारे में मैंने क्या सेव किया?`, lang: 'hi' } : { text: `What did I save about ${topicFor(c).en}?`, lang: 'en' });
    };
    const hi = input.locale === 'hi';
    about(c1, hi);
    if (recentCount) out.push(hi ? { text: 'इस हफ़्ते मैंने क्या सेव किया?', lang: 'hi' } : { text: 'What did I save this week?', lang: 'en' });
    if (topAuthor) out.push(hi ? { text: `@${topAuthor.handle} की पोस्ट`, lang: 'hi' } : { text: `Posts from @${topAuthor.handle}`, lang: 'en' });
    // Other languages have no questions of their own yet: they get a mix, as with AI.
    about(c2, input.locale !== 'en');
    about(c3, hi);
    return out;
  }
  if (input.locale === 'en') {
    if (c1) out.push({ text: `What did I save about ${topicFor(c1).en}?`, lang: 'en' });
    if (c2) out.push({ text: `What are the key takeaways from my ${topicFor(c2).en} posts?`, lang: 'en' });
    if (monthlyTop) out.push({ text: `Summarize my ${topicFor(monthlyTop).en} bookmarks from this month`, lang: 'en' });
    else if (c3) out.push({ text: `Summarize my ${topicFor(c3).en} bookmarks`, lang: 'en' });
    if (topAuthor) out.push({ text: `What are the main ideas from @${topAuthor.handle}?`, lang: 'en' });
    out.push({ text: recentCount ? 'What did I save this week?' : 'What are the most useful tips I saved?', lang: 'en' });
    return out.slice(0, 6);
  }
  if (input.locale === 'hi') {
    if (c1) out.push({ text: `मैंने ${topicFor(c1).hi} के बारे में क्या सेव किया?`, lang: 'hi' });
    if (c2) out.push({ text: `${topicFor(c2).hinglish} ke baare mein maine kya save kiya?`, lang: 'hinglish' });
    if (monthlyTop) out.push({ text: `इस महीने की ${topicFor(monthlyTop).hi} वाली पोस्ट की समरी दें`, lang: 'hi' });
    else if (c3) out.push({ text: `${topicFor(c3).hi} वाली पोस्ट की समरी दें`, lang: 'hi' });
    if (topAuthor) out.push({ text: `@${topAuthor.handle} की पोस्ट की मुख्य बातें क्या हैं?`, lang: 'hi' });
    out.push(recentCount ? { text: 'इस हफ्ते मैंने क्या-क्या सेव किया?', lang: 'hi' } : { text: 'Sabse kaam ke tips kaun se save kiye maine?', lang: 'hinglish' });
    return out.slice(0, 6);
  }
  if (c1) out.push({ text: `What did I save about ${topicFor(c1).en}?`, lang: 'en' });
  if (c2) out.push({ text: `मैंने ${topicFor(c2).hi} के बारे में क्या सेव किया?`, lang: 'hi' });
  const monthly = top.find((c) => (thisMonth.get(c.id) ?? 0) >= 2);
  if (monthly) out.push({ text: `Summarize my ${topicFor(monthly).en} bookmarks from this month`, lang: 'en' });
  else if (c3) out.push({ text: `Summarize my ${topicFor(c3).en} bookmarks`, lang: 'en' });
  out.push({ text: 'Sabse kaam ke tips kaun se save kiye maine?', lang: 'hinglish' });
  const author = input.authors[0];
  if (author && author.count >= 2) out.push({ text: `What are the main ideas from @${author.handle}?`, lang: 'en' });
  if (recentCount) out.push({ text: 'इस हफ्ते मैंने क्या-क्या सेव किया?', lang: 'hi' });
  return out.slice(0, 6);
}

/* ------------------------------------------------------------- History */

export interface SavedAnswer {
  id: string;
  question: string;
  answer: string;
  contextIds: string[];
  citedIds: string[];
  model?: string;
  at: number;
  /** What a follow-up was about, and whether only unread posts were looked at: to ask it again. Not in older entries. */
  topic?: string;
  unread?: boolean;
  /** See `matchTotal`. */
  matchTotal?: number;
}

const HISTORY_KEY = 'twtdash:ask:history';
export const HISTORY_LIMIT = 20;

function safeStorage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? globalThis.localStorage ?? null : globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

export function loadAskHistory(): SavedAnswer[] {
  try {
    const raw = safeStorage('local')?.getItem(HISTORY_KEY);
    const list = raw ? (JSON.parse(raw) as SavedAnswer[]) : [];
    return Array.isArray(list) ? list.filter((x) => x && typeof x.question === 'string' && typeof x.answer === 'string').slice(0, HISTORY_LIMIT) : [];
  } catch {
    return [];
  }
}

/** Newest first; asking the same question again replaces the older answer. */
export const saveToAskHistory = (entry: SavedAnswer): SavedAnswer[] => writeAskHistory([entry], loadAskHistory());

/** Undo of `clearAskHistory`: the answers it removed, after any that were saved since. */
export const restoreAskHistory = (removed: SavedAnswer[]): SavedAnswer[] => writeAskHistory(loadAskHistory(), removed);

function writeAskHistory(newer: SavedAnswer[], older: SavedAnswer[]): SavedAnswer[] {
  const key = (x: SavedAnswer) => x.question.trim().toLowerCase();
  const asked = new Set(newer.map(key));
  const list = [...newer, ...older.filter((x) => !asked.has(key(x)))].slice(0, HISTORY_LIMIT);
  try {
    safeStorage('local')?.setItem(HISTORY_KEY, JSON.stringify(list));
  } catch {
    /* storage full or blocked: history is a convenience */
  }
  return list;
}

export function clearAskHistory(): void {
  try {
    safeStorage('local')?.removeItem(HISTORY_KEY);
  } catch {
    /* ignore */
  }
}

/* ---------------------------------------------------------- Translation */

const translationMemo = new Map<string, string>();
onWipe(() => translationMemo.clear());

function hashText(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

export function translationKey(postId: string, target: TranslateLanguageCode, text: string): string {
  return `twtdash:tr:${postId}:${target}:${hashText(text)}`;
}

export function getCachedTranslation(key: string): string | undefined {
  const hit = translationMemo.get(key);
  if (hit !== undefined) return hit;
  try {
    const stored = safeStorage('session')?.getItem(key);
    if (stored) {
      translationMemo.set(key, stored);
      return stored;
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

export function setCachedTranslation(key: string, value: string): void {
  translationMemo.set(key, value);
  try {
    safeStorage('session')?.setItem(key, value);
  } catch {
    /* ignore */
  }
}

/** Which language a post most likely is, as a translate code (for picking a sensible default target). */
export function postLanguage(text: string): TranslateLanguageCode | null {
  const lang = detectQuestionLanguage(text);
  const map: Partial<Record<QuestionLanguage, TranslateLanguageCode>> = {
    en: 'en',
    hinglish: 'hinglish',
    devanagari: 'hi',
    bengali: 'bn',
    tamil: 'ta',
    telugu: 'te',
    gujarati: 'gu',
    kannada: 'kn',
    malayalam: 'ml',
    gurmukhi: 'pa',
    urdu: 'ur',
  };
  return map[lang] ?? null;
}

/** Codes X gives to posts without words of a language: only links, tags, pictures or emoji, or not known. */
const NO_LANGUAGE = /^(?:und|zxx|art|q[a-z]{2})$/;

/**
 * The language a post is written in, also one twtdash does not translate into. The letters say it for Indian languages; for
 * the others only X's own label tells Spanish or Japanese from English. Null when nothing says.
 */
export function writtenIn(text: string, label?: string): string | null {
  const read = postLanguage(text);
  if (read && read !== 'en') return read;
  const lang = label?.toLowerCase().split('-')[0] ?? '';
  if (!/[\p{L}]/u.test(text) || !lang || NO_LANGUAGE.test(lang)) return read;
  // Hindi in Latin letters.
  return lang === 'hi' ? 'hinglish' : lang;
}

/** What to translate a post into first: the language chosen last time, else the app's own, else English. */
export function defaultTranslateTarget(source: string | null, remembered: TranslateLanguageCode | null, app: string): TranslateLanguageCode {
  if (remembered && remembered !== source) return remembered;
  const own = TRANSLATE_LANGUAGES.find((l) => l.code === app)?.code;
  return own && own !== source ? own : 'en';
}

async function translateNow(text: string, target: TranslateLanguageCode, settings: Settings, opts: { signal?: AbortSignal; fetch?: typeof fetch } = {}): Promise<string> {
  if (!aiReady(settings)) throw new AskError('ask.error.setupTranslate', undefined, 'config');
  const provider = HAS_PRO && settings.ai.provider === 'pro' ? 'pro' : 'byok';
  const allowed = whileAiAllowed(settings, opts.signal);
  const signal = withTimeout(allowed.signal, 60_000);
  const clipped = sliceText(text, ASK_LIMITS.translateChars);
  try {
    if (!HAS_PRO || provider === 'byok') {
      const r = await quickRetry(() => requestTranslation({ apiKey: settings.ai.apiKey.trim(), model: settings.ai.model, text: clipped, target, signal, fetch: opts.fetch }), signal);
      return r.text;
    }
    const res = await quickRetry(() => postPro({ mode: 'translate', text: clipped, target }, settings, 'application/json', signal, opts.fetch ?? fetch), signal);
    const data = (await res.json().catch(() => null)) as { text?: unknown } | null;
    if (typeof data?.text !== 'string' || !data.text.trim()) throw new AiCallError('The AI returned an empty translation.', 'invalid_output');
    return data.text;
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    // AI was turned off, or the key removed, while this was on its way.
    if (allowed.signal.aborted) throw new AskError('ask.error.setupTranslate', undefined, 'config');
    throw toAskError(err, settings.ai.model, provider, 'translate') ?? err;
  } finally {
    allowed.end();
  }
}

/** A build without AI has nothing that could send posts anywhere, and no code for it. */
const withoutAi = (): Promise<never> => Promise.reject(new AskError('ask.error.generic', undefined, 'config'));
/** Ask the configured AI to answer from `context`, streaming the text as it arrives. */
export const askAi: typeof askAiNow = HAS_AI ? askAiNow : withoutAi;
/** Translate text into `target` with the configured AI. */
export const translateText: typeof translateNow = HAS_AI ? translateNow : withoutAi;
