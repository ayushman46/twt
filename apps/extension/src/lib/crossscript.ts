/**
 * Matching across Hindi (Devanagari), Hinglish and English, shared by library
 * search (scan-search) and Ask: a dictionary of common words in both scripts,
 * light stemming, and consonant "skeletons" for loanwords and names.
 */
import { foldText } from './search-text';

const ZERO_WIDTH = /[​-‍⁠﻿]/g;

/**
 * Canonical form for matching: NFC, lowercase, no zero-width joiners, and
 * Hindi spelling variants folded (nukta dropped — ज़ ≈ ज; chandrabindu → anusvara).
 */
export function normalizeText(s: string): string {
  return s.normalize('NFC').replace(ZERO_WIDTH, '').toLowerCase().replace(/़/g, '').replace(/ँ/g, 'ं');
}

function stemEnglish(word: string): string {
  let w = word;
  // "news" is not the plural of "new".
  if (w.length <= 3 || w === 'news') return w;
  if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 5 && w.endsWith('ing')) w = w.slice(0, -3);
  else if (w.length > 4 && w.endsWith('ed')) w = w.slice(0, -2);
  // shipp(ing) → ship, runn(ing) → run
  if (w.length > 3 && /([b-df-hj-np-tv-z])\1$/.test(w) && !/(?:ll|ss|zz|ff)$/.test(w) && w !== word) w = w.slice(0, -1);
  if (w.length > 4 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

/** Hindi plural/oblique endings: किताबें, किताबों → किताब. (Chandrabindu is already folded to anusvara.) */
const HINDI_SUFFIXES = ['ियों', 'ियां', 'ाओं', 'ाएं', 'ों', 'ें', 'ां', 'ीं'];

function stemHindi(w: string): string {
  for (const s of HINDI_SUFFIXES) if (w.length > s.length + 1 && w.endsWith(s)) return w.slice(0, -s.length);
  return w;
}

export function stem(token: string): string {
  if (/^[a-z]+$/.test(token)) return stemEnglish(token);
  if (/[ऀ-ॿ]/.test(token)) return stemHindi(token);
  return token;
}

/**
 * Common topic words in Hindi (Devanagari) and Hinglish → English, so a Hindi
 * question finds English posts ("निवेश" → invest, "naukri" → job). Used in
 * both directions.
 */
const SYNONYM_SOURCE: Array<[string, string]> = [
  ['क्रिकेट', 'cricket'],
  ['स्टार्टअप स्टार्टअप्स', 'startup startups'],
  ['निवेश nivesh', 'invest investing investment'],
  ['निवेशक', 'investor investors'],
  ['पैसा पैसे paisa paise', 'money finance'],
  ['शेयर', 'stock stocks share'],
  ['बाज़ार बाजार bazaar bazar', 'market'],
  ['नौकरी naukri', 'job jobs career hiring'],
  ['करियर', 'career'],
  ['किताब kitab kitaab', 'book books reading'],
  ['पढ़ाई padhai', 'study learning'],
  ['शिक्षा shiksha', 'education'],
  ['सेहत sehat स्वास्थ्य', 'health fitness'],
  ['व्यायाम कसरत kasrat vyayam', 'exercise workout'],
  ['फ़िटनेस फिटनेस', 'fitness'],
  ['नींद neend nind', 'sleep'],
  ['खाना भोजन khana', 'food nutrition diet'],
  ['डिज़ाइन डिजाइन', 'design'],
  ['डिज़ाइनर', 'designer'],
  ['प्रोग्रामिंग', 'programming code'],
  ['कोडिंग', 'coding code'],
  ['मार्केटिंग', 'marketing'],
  ['विज्ञान', 'science'],
  ['तकनीक टेक्नोलॉजी', 'tech technology'],
  ['राजनीति', 'politics'],
  ['ख़बर खबर ख़बरें न्यूज़ khabar', 'news'],
  ['खेल khel', 'sport sports'],
  ['फ़िल्म फिल्म', 'film movie'],
  ['संगीत गाना gaana gana gane', 'music song'],
  ['यात्रा yatra safar', 'travel trip'],
  ['व्यापार बिज़नेस कारोबार vyapar dhandha', 'business'],
  ['कंपनी', 'company'],
  ['फंडिंग', 'funding fundraising'],
  ['फंडरेजिंग फंडरेज़िंग', 'fundraising'],
  ['एआई आर्टिफिशियल', 'ai artificial'],
  ['क्रिप्टो', 'crypto'],
  ['बिटकॉइन', 'bitcoin'],
  ['डेटा', 'data'],
  ['ऐप', 'app apps'],
  ['टूल टूल्स', 'tool tools'],
  ['लेखन', 'writing'],
  ['उत्पादकता प्रोडक्टिविटी', 'productivity'],
  ['सलाह टिप्स', 'tip tips advice'],
  ['मीम मीम्स', 'meme memes'],
  ['प्रोडक्ट', 'product'],
  ['विकास ग्रोथ', 'growth'],
  ['सीखना सीख seekhna sikhna', 'learn lesson'],
  ['भारत इंडिया', 'india'],
  ['tarika tareeka tarike tareeke', 'method tip'],
  // Names and everyday Indian terms people search for in either script.
  ['विराट', 'virat'],
  ['कोहली', 'kohli'],
  ['रोहित', 'rohit'],
  ['धोनी', 'dhoni'],
  ['आईपीएल', 'ipl'],
  ['शतक', 'century hundred'],
  ['विकेट', 'wicket'],
  ['मैच', 'match'],
  ['एसआईपी', 'sip'],
  ['म्यूचुअल', 'mutual'],
  ['सेंसेक्स', 'sensex'],
  ['निफ्टी', 'nifty'],
  // Not "kar": it is far more often the verb (kar, karna, karo) than the tax.
  ['टैक्स', 'tax'],
  ['बजट', 'budget'],
  ['यूपीआई', 'upi'],
  ['एसएससी', 'ssc'],
  ['यूपीएससी', 'upsc'],
  ['परीक्षा pariksha', 'exam exams'],
  ['तैयारी taiyari tayari', 'preparation prep'],
  ['बॉलीवुड', 'bollywood'],
];

const SYNONYMS = (() => {
  const map = new Map<string, Set<string>>();
  const link = (from: string, to: string) => {
    if (from === to) return;
    let set = map.get(from);
    if (!set) map.set(from, (set = new Set()));
    set.add(to);
  };
  for (const [native, english] of SYNONYM_SOURCE) {
    const a = native.split(' ').map((w) => stem(normalizeText(w)));
    const b = english.split(' ').map((w) => stem(w));
    for (const x of a) for (const y of b) (link(x, y), link(y, x));
  }
  return map;
})();

/** Stems that mean the same as `stemmed` in the other script or language ("cricket" ↔ "क्रिकेट"). */
export function synonymsOf(stemmed: string): readonly string[] {
  const set = SYNONYMS.get(stemmed);
  return set ? [...set] : [];
}

/**
 * More words for library search only, where each counts only as a whole word (Ask matches stems and has its
 * own weights). The sound rules find many of the first group unaided, but only for a word typed in Latin
 * letters, and not where Hindi says it with another vowel (मानसून, पुलिस). Leave out words with a second,
 * common meaning in either language: "kar" (do, tax), सोना (gold, to sleep), ब्याज (interest).
 */
const SEARCH_SOURCE: Array<[string, string]> = [
  // English words as Hindi writes them, with the Hindi word where it is in everyday use.
  ['मानसून मॉनसून', 'monsoon'],
  ['इंटरव्यू साक्षात्कार', 'interview'],
  ['डॉक्टर', 'doctor'],
  ['हॉस्पिटल अस्पताल aspatal', 'hospital'],
  ['स्कूल विद्यालय', 'school'],
  ['कॉलेज', 'college'],
  ['यूनिवर्सिटी विश्वविद्यालय', 'university'],
  ['इंजीनियर', 'engineer'],
  ['इंजीनियरिंग', 'engineering'],
  ['टीचर शिक्षक अध्यापक shikshak', 'teacher'],
  ['स्टूडेंट छात्र छात्रा विद्यार्थी chhatra', 'student'],
  ['कंप्यूटर कम्प्यूटर', 'computer'],
  ['लैपटॉप', 'laptop'],
  ['मोबाइल', 'mobile'],
  ['फ़ोन', 'phone'],
  ['स्मार्टफोन', 'smartphone'],
  ['इंटरनेट', 'internet'],
  ['वेबसाइट', 'website'],
  ['सॉफ्टवेयर', 'software'],
  ['हार्डवेयर', 'hardware'],
  ['डेवलपर', 'developer'],
  ['वीडियो विडियो', 'video'],
  ['फोटो तस्वीर tasveer', 'photo'],
  ['कैमरा', 'camera'],
  ['पॉडकास्ट', 'podcast'],
  ['न्यूज़लेटर', 'newsletter'],
  ['ब्लॉग', 'blog'],
  ['थ्रेड', 'thread'],
  ['ऑफिस दफ्तर daftar', 'office'],
  ['मीटिंग बैठक', 'meeting'],
  ['मैनेजर', 'manager'],
  ['सैलरी वेतन तनख्वाह tankhwah', 'salary'],
  ['रिज्यूमे रेज्यूमे', 'resume'],
  ['इंटर्नशिप', 'internship'],
  ['रिमोट', 'remote'],
  ['फ्रीलांस', 'freelance'],
  ['फ्रीलांसर', 'freelancer'],
  ['क्लाइंट', 'client'],
  ['कस्टमर ग्राहक grahak', 'customer'],
  ['लोन कर्ज ऋण karz karza', 'loan'],
  ['बैंक', 'bank'],
  ['बैंकिंग', 'banking'],
  ['इंश्योरेंस बीमा bima beema', 'insurance'],
  ['क्रेडिट', 'credit'],
  ['फंड', 'fund'],
  ['गोल्ड', 'gold'],
  ['मार्केट', 'market'],
  ['इनकम आय आमदनी', 'income'],
  ['पेमेंट भुगतान', 'payment'],
  ['सब्सक्रिप्शन', 'subscription'],
  ['पेंशन', 'pension'],
  ['पेट्रोल', 'petrol'],
  ['ट्रेन रेलगाड़ी', 'train'],
  ['मेट्रो', 'metro'],
  ['टिकट', 'ticket'],
  ['फ्लाइट', 'flight'],
  ['होटल', 'hotel'],
  ['रेस्टोरेंट रेस्तरां', 'restaurant'],
  ['रेसिपी', 'recipe'],
  ['कॉफ़ी', 'coffee'],
  ['प्रोटीन', 'protein'],
  ['डाइट', 'diet'],
  ['योग योगा', 'yoga'],
  ['जिम', 'gym'],
  ['एक्टर अभिनेता', 'actor'],
  ['टीम', 'team'],
  ['कैप्टन कप्तान kaptan', 'captain'],
  ['प्लेयर खिलाड़ी khiladi', 'player'],
  ['साइंस', 'science'],
  ['एग्जाम', 'exam'],
  ['रिजल्ट परिणाम नतीजा नतीजे natija', 'result'],
  ['कोर्स', 'course'],
  ['कोचिंग', 'coaching'],
  ['पाइथन', 'python'],
  ['जावास्क्रिप्ट', 'javascript'],
  ['चैटजीपीटी', 'chatgpt'],
  ['रोबोट', 'robot'],
  ['क्लाउड', 'cloud'],
  ['इलेक्शन चुनाव chunav', 'election'],
  ['पुलिस', 'police'],
  ['ट्विटर', 'twitter'],
  ['यूट्यूब', 'youtube'],
  ['गूगल', 'google'],
  ['इंस्टाग्राम', 'instagram'],
  ['व्हाट्सएप व्हाट्सऐप वॉट्सऐप', 'whatsapp'],
  ['प्रोजेक्ट', 'project'],
  ['पर्सन', 'person'],
  // Everyday Hindi.
  ['पढ़ाई padhai', 'learn learning study'],
  ['सीखना sikhna seekhna', 'learning learn'],
  ['बारिश वर्षा baarish barish', 'rain'],
  ['मौसम mausam', 'weather'],
  ['पानी जल paani pani', 'water'],
  ['दूध doodh dudh', 'milk'],
  ['चाय chai', 'tea'],
  ['चीनी cheeni', 'sugar'],
  ['घर ghar', 'home house'],
  ['परिवार parivar', 'family'],
  ['दोस्त मित्र dost', 'friend'],
  ['बच्चा बच्चे bachcha bachche bachhe', 'child children kid'],
  ['सरकार sarkar sarkaar', 'government govt'],
  ['किसान kisan kisaan', 'farmer'],
  ['खेती कृषि kheti', 'farming agriculture'],
  ['दवा दवाई dava dawai', 'medicine'],
  ['बीमारी रोग bimari beemari', 'disease illness'],
  ['शहर shahar sheher', 'city'],
  ['गांव gaon', 'village'],
  ['देश desh', 'country'],
  ['दुनिया duniya', 'world'],
  ['बचत bachat', 'saving savings'],
  ['खर्च kharch kharcha', 'expense spending'],
  ['कीमत दाम keemat', 'price'],
  ['सुबह subah', 'morning'],
  ['इतिहास itihas itihaas', 'history'],
  ['कहानी kahani kahaani', 'story'],
  ['कविता kavita', 'poem poetry'],
  ['भाषा bhasha', 'language'],
  ['कानून kanoon', 'law'],
  ['अदालत न्यायालय adalat', 'court'],
  ['सड़क sadak', 'road'],
  ['समाचार samachar', 'news'],
  ['आदत aadat', 'habit'],
  // Cities by their old and new names.
  ['बेंगलुरु बेंगलूरु बैंगलोर bangalore', 'bengaluru'],
  ['मुंबई बॉम्बे बंबई bombay', 'mumbai'],
  ['गुड़गांव गुरुग्राम gurgaon', 'gurugram'],
  ['कोलकाता कलकत्ता calcutta', 'kolkata'],
  ['चेन्नई मद्रास madras', 'chennai'],
];

/** A way to write a word: any word made of `base` plus one of `tails`. */
export interface WordForm {
  base: string;
  tails: ReadonlySet<string>;
}

const PLURAL = new Set(['', 's', 'es']);
const PLURAL_Y = new Set(['y', 'ies']);
/** ख़बर → ख़बरें, ख़बरों; शिक्षा → शिक्षाओं (a final ा or ी is handled below). */
const HINDI_PLURAL = new Set(['', 'ें', 'ों', 'ां', 'ओं', 'एं']);
const HINDI_AA = new Set(['ा', 'े', 'ों', 'ाओं', 'ाएं']);
const HINDI_II = new Set(['ी', 'ियां', 'ियों']);

/** Hindi endings in Latin letters: kitaben, kitabein, kitabon; gaane, gaanon, bhashayen; kahaniyan, kahaniyon. */
const HINGLISH: Array<[end: RegExp, cut: number, tails: string[]]> = [
  // Four letters is too short for these: "dave" is a name, not a form of "dava".
  [/^.{4,}a$/, 1, ['a', 'e', 'on', 'aon', 'aen', 'ayen']],
  [/^.{3,}i$/, 0, ['', 'yan', 'yaan', 'yon']],
  [/^.{3,}[^aeiou]$/, 0, ['', 'en', 'ein', 'on']],
];
/** The Hindi words of the dictionary in Latin letters. Only these take the endings: "golden" is no form of "gold". */
const HINGLISH_FORMS = new Map<string, WordForm>();

function hinglishForm(w: string): WordForm {
  let form = HINGLISH_FORMS.get(w);
  if (!form) {
    const [, cut, tails] = HINGLISH.find(([end]) => end.test(w)) ?? [null, 0, ['']];
    const base = w.slice(0, w.length - cut);
    HINGLISH_FORMS.set(w, (form = { base, tails: new Set([...tails, ...[...PLURAL].map((s) => w.slice(base.length) + s)]) }));
  }
  return form;
}

/** A dictionary word with its plural and oblique forms. */
function wordForm(w: string): WordForm {
  const hinglish = HINGLISH_FORMS.get(w);
  if (hinglish) return hinglish;
  if (/^[a-z]/.test(w)) return w.length > 3 && w.endsWith('y') && !/[aeiou]y$/.test(w) ? { base: w.slice(0, -1), tails: PLURAL_Y } : { base: w, tails: PLURAL };
  if (w.length > 3 && w.endsWith('ा')) return { base: w.slice(0, -1), tails: HINDI_AA };
  if (w.length > 3 && w.endsWith('ी')) return { base: w.slice(0, -1), tails: HINDI_II };
  return { base: w, tails: HINDI_PLURAL };
}

/**
 * The dictionary for library search, by whole words as written. (Ask matches stems, where "exam"
 * reaching "example" is one weak signal among many; in a list of results it is a wrong one.)
 */
const EQUIVALENTS = (() => {
  const map = new Map<string, Set<string>>();
  const link = (from: string, to: string) => {
    let set = map.get(from);
    if (!set) map.set(from, (set = new Set()));
    set.add(to);
  };
  const latin = (w: string) => /^[a-z]/.test(w);
  for (const [native, english] of [...SYNONYM_SOURCE, ...SEARCH_SOURCE]) {
    // Posts and search words are folded, so the dictionary is too.
    const a = native.split(' ').map(foldText);
    const b = english.split(' ');
    for (const x of a) {
      for (const y of b) (link(x, y), link(y, x));
      // The same Hindi word in the other script, or spelt another way in Latin letters: "neend" ↔ नींद, "nind".
      for (const y of a) if (latin(x) || latin(y)) link(x, y);
      if (latin(x)) hinglishForm(x);
    }
  }
  // "kitaben" is looked up like "kitab", unless it is a word of its own here.
  for (const [w, { base, tails }] of HINGLISH_FORMS) {
    for (const tail of tails) if (!map.has(base + tail)) map.set(base + tail, map.get(w)!);
  }
  return map;
})();

/** Dictionary words `word` may be a form of: itself, its singular, or what it was built from. */
function* dictionaryForms(word: string): Generator<string> {
  yield word;
  if (/^[a-z]+$/.test(word)) {
    if (word.endsWith('ies')) yield `${word.slice(0, -3)}y`;
    if (word.endsWith('es')) yield word.slice(0, -2);
    if (word.endsWith('s')) yield word.slice(0, -1);
  } else {
    for (const s of ['ियों', 'ियां']) if (word.endsWith(s)) yield `${word.slice(0, -s.length)}ी`;
    for (const s of ['ों', 'े']) if (word.endsWith(s)) yield `${word.slice(0, -s.length)}ा`;
  }
  yield stem(word);
}

/** The same word in the other script, or in English for a Hindi one, from the dictionary. */
export function equivalentsOf(token: string): WordForm[] {
  for (const form of dictionaryForms(foldText(token))) {
    const found = EQUIVALENTS.get(form);
    if (!found) continue;
    const forms = [...found].map(wordForm);
    // "startup" already covers "startups".
    return forms.filter((f) => !forms.some((g) => g !== f && f.base.startsWith(g.base) && f.base !== g.base && g.tails.has(f.base.slice(g.base.length))));
  }
  return [];
}

const DEVA_CONSONANTS: Record<string, string> = {
  क: 'k', ख: 'k', ग: 'g', घ: 'g', ङ: 'n', च: 'c', छ: 'c', ज: 'j', झ: 'j', ञ: 'n', ट: 't', ठ: 't', ड: 'd', ढ: 'd', ण: 'n',
  त: 't', थ: 't', द: 'd', ध: 'd', न: 'n', प: 'p', फ: 'f', ब: 'b', भ: 'b', म: 'm', र: 'r', ल: 'l', व: 'v', श: 's', ष: 's', स: 's', 'ं': 'n',
};

/**
 * Consonant skeleton, so English loanwords match across scripts:
 * "cricket" ≈ "क्रिकेट" (krkt), "marketing" ≈ "मार्केटिंग" (mrktng).
 */
export function skeleton(token: string): string | null {
  let s: string;
  if (/^[a-z]+$/.test(token)) {
    if (token.length < 4) return null;
    s = token
      .replace(/ph/g, 'f')
      .replace(/ck/g, 'k')
      .replace(/sh/g, 's')
      .replace(/ch/g, 'C')
      .replace(/c(?=[eiy])/g, 's')
      .replace(/[cq]/g, 'k')
      .replace(/x/g, 'ks')
      .replace(/w/g, 'v')
      .replace(/z/g, 'j')
      .replace(/C/g, 'c')
      .replace(/[aeiouyh]/g, '');
  } else if (/^[ऀ-ॿ]+$/.test(token)) {
    s = '';
    for (const ch of token) s += DEVA_CONSONANTS[ch] ?? '';
  } else return null;
  s = s.replace(/(.)\1+/g, '$1');
  return s.length >= 3 ? s : null;
}

/* ------------------------------------------------- How a word sounds */

/**
 * A word as its consonants plus what is said before, between and after them. The consonants alone are the
 * same for "ukraine", "korean" and करना (k-r-n); the vowels tell them apart.
 */
export interface Sound {
  key: string;
  /** `key.length + 1` entries: the vowels as written for Latin (oo as U), the sets of letters that fit (`DEVA_VOWELS`) for Devanagari. */
  vowels: string[];
}

/** Devanagari vowel → the Latin letters it may be written with. `_` is the unwritten "a", which may also be silent. */
const DEVA_VOWELS: Record<string, string> = {
  अ: '_', आ: 'a', 'ा': 'a', इ: 'iey', ई: 'iey', 'ि': 'iey', 'ी': 'iey', उ: 'uU', ऊ: 'uU', 'ु': 'uU', 'ू': 'uU',
  ए: 'ea', ऐ: 'ea', 'े': 'ea', 'ै': 'ea', ऍ: 'ea', 'ॅ': 'ea', ऎ: 'ea', 'ॆ': 'ea', ओ: 'oU', औ: 'oua', 'ो': 'oU', 'ौ': 'oua', ऑ: 'oa', 'ॉ': 'oa', ऒ: 'oU', 'ॊ': 'oU',
};

function latinSound(word: string): Sound {
  const s = word
    .replace(/ph/g, 'f')
    .replace(/sh/g, 's')
    .replace(/ch/g, 'C')
    .replace(/ck/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/[cq]/g, 'k')
    .replace(/C/g, 'c')
    .replace(/x/g, 'ks')
    .replace(/w(?=[aeiouy])/g, 'v')
    .replace(/w/g, 'u')
    .replace(/z/g, 'j')
    .replace(/h/g, '')
    .replace(/y(?=[aeiou])/g, '')
    .replace(/oo/g, 'U');
  let key = '';
  const vowels = [''];
  for (const ch of s) {
    if ('aeiouyU'.includes(ch)) vowels[key.length] += ch;
    else if (ch !== key[key.length - 1] || vowels[key.length]) {
      key += ch;
      vowels.push('');
    }
  }
  return { key, vowels };
}

/** Case endings that say nothing about the word itself: किताबों and किताबें are किताब. */
const DEVA_ENDINGS: Array<[string, string]> = [['ियों', 'ी'], ['ियां', 'ी'], ['ाओं', 'ा'], ['ाएं', 'ा'], ['ों', ''], ['ें', '']];

function devaSound(word: string): Sound {
  let w = word;
  for (const [end, as] of DEVA_ENDINGS) {
    if (w.length > end.length + 1 && w.endsWith(end)) {
      w = w.slice(0, -end.length) + as;
      break;
    }
  }
  w = w.replace(/ज्ञ/g, 'ग').replace(/ं(?=[पफबभम])/g, 'म्').replace(/ं/g, 'न्');
  let key = '';
  const vowels = [''];
  const consonant = (c: string) => {
    if (c === key[key.length - 1] && !vowels[key.length]) return;
    key += c;
    vowels.push('');
  };
  for (let i = 0; i < w.length; i++) {
    const ch = w[i]!;
    const vowel = DEVA_VOWELS[ch];
    if (vowel) vowels[key.length] += ` ${vowel}`;
    else if (ch === 'ृ' || ch === 'ऋ') {
      consonant('r');
      vowels[key.length] += ' iu';
    } else if (ch >= 'क' && ch <= 'ह') {
      // ह and य are as good as silent in how these words are spelt in Latin letters.
      if (ch !== 'ह' && ch !== 'य' && DEVA_CONSONANTS[ch]) consonant(DEVA_CONSONANTS[ch]!);
      const next = w[i + 1];
      if (next === '्') i++;
      else if (next === 'ृ') continue;
      else if (!next || !DEVA_VOWELS[next] || (next >= 'अ' && next <= 'औ')) vowels[key.length] += ' _';
    }
  }
  return { key, vowels };
}

const sounds = new Map<string, Sound>();

/** How a Latin or Devanagari word sounds. Remembered, as the same words come up in every post. */
export function soundOf(word: string): Sound {
  let s = sounds.get(word);
  if (!s) {
    if (sounds.size > 50_000) sounds.clear();
    sounds.set(word, (s = /^[a-z]/.test(word) ? latinSound(word) : devaSound(word)));
  }
  return s;
}

/** The vowels actually written in a Devanagari slot, one set of letters each. */
const written = (deva: string) => deva.split(' ').filter((v) => v && v !== '_');

/** Do the vowels after consonant `i` (0: before the first) agree? Not for the end of the word. */
function vowelFits(latin: Sound, deva: Sound, i: number): boolean {
  const l = latin.vowels[i]!;
  const d = deva.vowels[i]!;
  const said = written(d);
  if (said.length) return l !== '' && [...l].some((v) => said.some((set) => set.includes(v)));
  // क्र: nothing is said between the two.
  if (!d) return l === '';
  // The unwritten vowel is silent or one short one, but a word never starts with a silent one: "stock" is not शतक.
  if (l === '') return i > 1 || latin.vowels[0] !== '';
  if (l === 'a' || l === 'e' || l === 'u') return true;
  const next = latin.key[i];
  const n = latin.key.length;
  // Spellings of that vowel in loanwords: doctor, network, python, content; search, journal; first, girl.
  if (l === 'o') return (next === 'r' && !latin.vowels[i + 1]) || next === 'n' || next === 'm' || (i === n - 1 && !latin.vowels[n]);
  if (l === 'ea' || l === 'ou') return next === 'r';
  return l === 'i' && next === 'r' && !latin.vowels[i + 1];
}

/** Can the Latin word be the Devanagari one? Both must have the same `key`. */
export function sameSound(latin: Sound, deva: Sound): boolean {
  const n = latin.key.length;
  const end = latin.vowels[n]!;
  const devaEnd = written(deva.vowels[n]!);
  // A word with two consonants says too little unless it ends in a vowel, as Hindi does (photo, gita, purana).
  if (n < 3 && (n < 2 || !/(?:[aiouU]|ee)$/.test(end) || !devaEnd.length)) return false;
  if (!latin.vowels[0] !== !deva.vowels[0]) return false;
  if (written(deva.vowels[0]!).length && !vowelFits(latin, deva, 0)) return false;
  for (let i = 1; i < n; i++) if (!vowelFits(latin, deva, i)) return false;
  // A written vowel at the end is always said, and is the last letter of the Latin word.
  if (devaEnd.length) return end !== '' && devaEnd[devaEnd.length - 1]!.includes(end[end.length - 1]!);
  // Without one there is nothing, a silent "e", or the old closing "a". Whoever writes that "a" (kerala → केरल)
  // writes the ones before it too: "karna" is करना, not कारण.
  if (end === 'a') return !deva.vowels.some((d, i) => i > 0 && i < n && d === ' _' && !latin.vowels[i]);
  return end === '' || end === 'e' || end === 'ue';
}

/** The ways each consonant of a `Sound` key is written in Latin letters. x is k and s. */
const SPELT: Record<string, string> = { k: '(?:[kcq]+|x)', s: '(?:s+|c|(?<=x))', c: 't?ch+', j: '[jz]+', f: '(?:f+|ph)', v: '[vw]' };

/**
 * Finds the Latin words that may be this Devanagari one (ट्रैक्टर → tractor), still to be checked with
 * `sameSound`. None for words with fewer than three consonants, which say too little.
 */
export function latinPattern(deva: Sound): RegExp | null {
  if (deva.key.length < 3) return null;
  const between = '[aeiouyhw]{0,4}';
  // No look-around and no "u" flag, which make this ten times slower: the caller checks where the word starts and ends.
  const start = deva.vowels[0] ? '\\b[aeiouyh]{1,4}' : '\\b';
  return new RegExp(start + [...deva.key].map((c) => SPELT[c] ?? `${c}+`).join(between) + between, 'g');
}

export function scriptOf(token: string): 'l' | 'd' | null {
  if (/^[a-z]+$/.test(token)) return 'l';
  if (/^[ऀ-ॿ]+$/.test(token)) return 'd';
  return null;
}
