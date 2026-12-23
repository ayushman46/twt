/**
 * Matching across Hindi (Devanagari), Hinglish and English, shared by library
 * search (scan-search) and Ask: a dictionary of common words in both scripts,
 * light stemming, and consonant "skeletons" for loanwords and names.
 */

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
  if (w.length <= 3) return w;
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
  ['नींद neend', 'sleep'],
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
  ['संगीत गाना gaana', 'music song'],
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
  ['टैक्स kar', 'tax'],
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

export function scriptOf(token: string): 'l' | 'd' | null {
  if (/^[a-z]+$/.test(token)) return 'l';
  if (/^[ऀ-ॿ]+$/.test(token)) return 'd';
  return null;
}
