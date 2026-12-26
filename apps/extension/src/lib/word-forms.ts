/**
 * The other forms of an English word, for library search: restoring → restore, restored, restores; and the noun or verb
 * it goes with: contaminated → contamination. Rules plus the common irregular words, no list of the language, so some of what
 * comes out is no word at all ("restors"). That costs nothing, as only words that stand in a post are found.
 */

/** A way to write a word: any word made of `base` plus one of `tails`. */
export interface WordForm {
  base: string;
  tails: ReadonlySet<string>;
}

const list = (...lines: string[]) => new Set(lines.join(' ').split(' '));

/** They end like a form of another word and are none: "evening" is not from "even", "canvas" no plural. */
const NOT_ING = list('evening morning during nothing something anything everything wedding ceiling sibling pudding darling sterling herring offspring');
const NOT_ED = list('hundred embed sacred infrared biped naked wicked kindred');
const NOT_S = list(
  'news series species canvas atlas bias alias pandas christmas texas vegas kansas always perhaps towards besides afterwards sometimes whereas',
  'kubernetes postgres redis devops saas paas iaas james charles paris lens yes this thus plus versus chaos kudos ethos pathos asos windows sales',
);

/** Words whose forms no rule gives. The first of a line is the word itself. */
const IRREGULAR = `
be been being
begin began begun beginning
bind bound binding
break broke broken breaking
bring brought bringing
build built building
burn burnt burned burning
buy bought buying
catch caught catching
choose chose chosen choosing
come came coming
deal dealt dealing
dig dug digging
draw drew drawn drawing
dream dreamt dreamed dreaming
drink drank drunk drinking
drive drove driven driving
eat ate eaten eating
fall fell fallen falling
feed fed feeding
feel felt feeling
fight fought fighting
fly flew flown flying flies
focus focuses focused focusing focussed focussing focusses
forget forgot forgotten forgetting
forgive forgave forgiven forgiving
freeze froze frozen freezing
get got gotten getting
give gave given giving
go went gone going goes
grow grew grown growing
hide hid hidden hiding
hold held holding
keep kept keeping
know knew known knowing
lead led leading
learn learnt learned learning
lend lent lending
lose lost losing
make made making
mean meant meaning
meet met meeting
pay paid paying
ride rode ridden riding
ring rang rung ringing
rise rose risen rising
run ran running
say said saying
see seen seeing
seek sought seeking
sell sold selling
send sent sending
shake shook shaken shaking
shoot shot shooting
show showed shown showing
sing sang sung singing
sink sank sunk sinking
sleep slept sleeping
speak spoke spoken speaking
spell spelt spelled spelling
spend spent spending
stand stood standing
steal stole stolen stealing
stick stuck sticking
strike struck striking
swim swam swum swimming
take took taken taking
teach taught teaching
tell told telling
think thought thinking
throw threw thrown throwing
understand understood understanding
use used using
wake woke woken waking
wear wore worn wearing
win won winning
write wrote written writing
rewrite rewrote rewritten rewriting
die died dying
lie lied lying
tie tied tying
child children
person people
man men
woman women
foot feet
tooth teeth
mouse mice
life lives
wife wives
knife knives
shelf shelves
half halves
thief thieves
wolf wolves
analysis analyses
crisis crises
thesis theses
hypothesis hypotheses
diagnosis diagnoses
synthesis syntheses
basis bases
index indexes indices indexed indexing
matrix matrices matrixes
vertex vertices
appendix appendices
criterion criteria
phenomenon phenomena
`;

/** A word and those made from it that the rules of `derived` do not reach. */
const DERIVED = `
fail failure
sell sale sales
grow growth
choose choice
lose loss losses
maintain maintenance
analyse analyze analysis analyses analytics analyst analysts analytical
publish publication publisher
acquire acquisition
compete competition competitor competitors competitive
apply application applications applicant applicants
vary variation variations variant variants variety
rely reliable reliability reliance
believe belief beliefs
strong strength strengthen
long length
wide width
deep depth
high height
weigh weight
warm warmth
young youth
marry marriage
refer reference references
arrive arrival
approve approval approvals
refuse refusal
remove removal
propose proposal proposals
survive survival
deny denial
accurate accuracy
private privacy
secure security
mature maturity
diverse diversity
simple simplicity simplify
complex complexity
curious curiosity
generous generosity
able ability
real reality
explain explanation explanations
speak speech
advise advice
diagnose diagnosis diagnoses diagnostic
hypothesis hypothesise hypothesize
synthesis synthesise synthesize
behave behaviour behavior
receive receipt reception
retain retention
detain detention
attend attendance attention
persuade persuasion persuasive
write writer writers
invest investor investors
teach teacher teachers
manage manager managers
found founder founders
bake baker bakery
nutrition nutrient nutrients nutritious
photograph photography photographer
philosophy philosopher philosophical
psychology psychologist psychological
economy economic economics economist
history historic historical historian
politics political politician
theory theoretical
logic logical
statistics statistical statistician
`;

/** Words with another spelling in British or American English; the part that differs, wherever it stands in the word. */
const OUR = /(col|fav|behavi|hon|lab|neighb|hum|flav|harb|rum|sav|vap|endeav|arm|parl)(ou?)r(?!a$)/;
const SPELLINGS: Array<[string, string]> = [
  ['centre', 'center'], ['licenc', 'licens'], ['defence', 'defense'], ['offence', 'offense'], ['programme', 'program'], ['catalogue', 'catalog'], ['dialogue', 'dialog'],
  ['grey', 'gray'], ['judgement', 'judgment'], ['jewellery', 'jewelry'], ['aluminium', 'aluminum'], ['cosy', 'cozy'], ['sceptic', 'skeptic'], ['enrol', 'enroll'], ['fulfil', 'fulfill'],
  ['theatre', 'theater'], ['litre', 'liter'], ['fibre', 'fiber'], ['anaes', 'anes'], ['paed', 'ped'], ['cheque', 'check'], ['practis', 'practic'], ['ageing', 'aging'],
];

const byWord = (source: string) => {
  const map = new Map<string, string[]>();
  for (const line of source.trim().split('\n')) {
    const words = line.split(' ');
    for (const w of words) map.set(w, [...(map.get(w) ?? []), ...words]);
  }
  return map;
};
const IRREGULARS = byWord(IRREGULAR);
const DERIVEDS = byWord(DERIVED);

const VOWEL = /[aeiouy]/;
/** One syllable that ends consonant, vowel, consonant: "hop", "writ". Its last letter doubles, so "hoping" is from "hope". */
const HOP = /^[^aeiou]*[aeiouy][^aeiouwxy]$/;
const DOUBLED = /([bdfgklmnprtvz])\1$/;
/** Only these letters are doubled or not as the writer likes (travelling, focussed). "Copywritting" is a slip, not a form. */
const EITHER = /[lps]$/;

/** What `word` may be a form of, without its ending. `e`: with or without a final "e". */
function stems(word: string): string[] {
  let w = word;
  const out: string[] = [];
  if (w.length > 3 && w.endsWith('s') && !/(?:ss|us|is)$/.test(w) && !NOT_S.has(w)) {
    if (w.endsWith('ies') && w.length > 4) out.push(`${w.slice(0, -3)}y`, w.slice(0, -1));
    else {
      out.push(w.slice(0, -1));
      if (/(?:s|x|z|ch|sh)es$/.test(w)) out.push(w.slice(0, -2));
    }
    w = w.slice(0, -1);
  }
  const ing = w.endsWith('ing') && !NOT_ING.has(w);
  const ed = !ing && w.endsWith('ed') && !NOT_ED.has(w) && !/eed$/.test(w);
  if ((ing || ed) && w.length > 4) {
    const x = w.slice(0, ing ? -3 : -2);
    if (x.length > 2 && VOWEL.test(x)) {
      if (ed && x.endsWith('i')) out.push(`${x.slice(0, -1)}y`);
      else if (DOUBLED.test(x) && x.length > 3) {
        const single = x.slice(0, -1);
        // call(ing) and stuff(ing) keep both letters, shipp(ing) one; a longer word may do either: install, control.
        if (/(?:ll|ff|zz)$/.test(x)) out.push(x);
        if (!/(?:ff|zz)$/.test(x) && (x.length > 4 || !x.endsWith('ll'))) out.push(single);
      } else if (HOP.test(x)) out.push(`${x}e`);
      // "pasted" is not from "past", "used" not from "us".
      else if (x === 'past' || x === 'wast') out.push(`${x}e`);
      else out.push(x, `${x}e`);
    }
  }
  return out.length ? out : [word];
}

/** A word with its regular endings. `doubled`: it was seen with its last letter doubled. */
function inflect(w: string, doubled = false): string[] {
  if (w.endsWith('e')) {
    const x = w.slice(0, -1);
    // "the", "she": nothing is left to put an ending to.
    if (!VOWEL.test(x)) return [w];
    return w.endsWith('ee') ? [w, `${w}s`, `${w}d`, `${w}ing`] : [w, `${w}s`, `${w}d`, `${x}ing`];
  }
  if (/[^aeiou]y$/.test(w)) {
    const x = w.slice(0, -1);
    return [w, `${x}ies`, `${x}ied`, `${w}ing`];
  }
  const out = [w, /(?:s|x|z|ch|sh)$/.test(w) ? `${w}es` : `${w}s`, `${w}ed`, `${w}ing`];
  if (/[aeiou][bdfglmnprt]$/.test(w)) {
    const last = w[w.length - 1]!;
    // "pin" has no "pined", which is from "pine".
    if (HOP.test(w)) out.length = 2;
    out.push(`${w}${last}ed`, `${w}${last}ing`);
    if (doubled && !EITHER.test(w)) return [w, `${w}s`, ...out.slice(-2)];
  }
  return out;
}

/** The word in its other spellings (organise, organize; colour, color). Itself is not among them. */
function respell(w: string): string[] {
  const out: string[] = [];
  const m = w.length > 5 ? /^(.{3,})(i|y)([sz])(e|es|ed|ing|ation|ations|er|ers)$/.exec(w) : null;
  if (m) out.push(`${m[1]}${m[2]}${m[3] === 's' ? 'z' : 's'}${m[4]}`);
  const our = w.length > 4 ? OUR.exec(w) : null;
  if (our) out.push(w.slice(0, our.index) + our[1]! + (our[2] === 'ou' ? 'o' : 'ou') + w.slice(our.index + our[1]!.length + our[2]!.length));
  for (const [a, b] of SPELLINGS) {
    // The longer of the two first: "enroll" has "enrol" in it.
    const [long, short] = a.length > b.length ? [a, b] : [b, a];
    if (w.startsWith(long)) out.push(short + w.slice(long.length));
    else if (w.startsWith(short)) out.push(long + w.slice(short.length));
  }
  return out;
}

/** Is this a word of the lists above, or a form of one? Then it is hardly a slip for another. */
export const isListedWord = (word: string) => NOT_ING.has(word) || NOT_ED.has(word) || NOT_S.has(word) || [word, ...stems(word)].some((w) => IRREGULARS.has(w) || DERIVEDS.has(w));

const PLAIN = /^[a-z]{3,30}$/;
const spelt = (words: Iterable<string>) => {
  const all = new Set(words);
  for (const w of [...all]) for (const r of respell(w)) all.add(r);
  return all;
};

/** The word itself in all its forms: plural, past, -ing, and the other English spelling. */
function ownForms(word: string): Set<string> {
  const out = new Set<string>([word]);
  if (word === 'used') return spelt(IRREGULARS.get('use')!);
  for (const s of stems(word)) {
    const irregular = IRREGULARS.get(s) ?? IRREGULARS.get(word);
    if (irregular) for (const w of irregular) out.add(w);
    const own = irregular?.[0] ?? s;
    // Of an irregular word only the form with "s" is regular: "seed" is not from "see".
    for (const w of irregular ? inflect(own).slice(0, 2) : inflect(s, DOUBLED.test(word.replace(/(?:ing|ed)$/, '')) && !DOUBLED.test(s))) out.add(w);
  }
  return spelt(out);
}

/** Endings that turn one word into another of the same family, both ways. */
const ENDINGS: Array<[string, string]> = [
  ['ate', 'ation'], ['ate', 'ator'], ['ise', 'isation'], ['ize', 'ization'], ['ify', 'ification'], ['duce', 'duction'], ['scribe', 'scription'], ['mit', 'mission'],
  ['vert', 'version'], ['pand', 'pansion'], ['tend', 'tension'], ['pend', 'pension'], ['clude', 'clusion'], ['cide', 'cision'], ['vise', 'vision'], ['sume', 'sumption'],
  ['solve', 'solution'], ['ct', 'ction'], ['pt', 'ption'], ['ss', 'ssion'], ['est', 'estion'], ['ve', 'vation'], ['re', 'ration'], ['ment', 'mentation'], ['pt', 'ptation'],
  ['rm', 'rmation'], ['nt', 'ntation'], ['ll', 'llation'], ['l', 'llation'], ['it', 'itation'], ['ne', 'nation'], ['nd', 'ndation'],
  ['ble', 'bility'], ['ive', 'ivity'], ['ent', 'ence'], ['ent', 'ency'], ['ant', 'ance'],
  ['ge', 'gement'], ['re', 'rement'], ['ve', 'vement'], ['ce', 'cement'], ['ne', 'nement'], ['ss', 'ssment'], ['ee', 'eement'], ['p', 'pment'], ['y', 'yment'], ['t', 'tment'], ['l', 'lment'], ['n', 'nment'], ['tle', 'tlement'],
];
/** Pairs those endings make of words that have nothing to do with each other. */
const UNRELATED = list(
  'commit commission state station vacate vacation equate equation patient patience agent agency current currency emergent emergency present presence apart apartment depart department compart compartment',
  'found foundation comment commence product production pension pend tense tend attend attention content contention instant instance import importance basement moment element vision visit omit mission passion session portion',
);

/** Words of the same family that are not the word itself: contaminate → contamination, decide → decision. */
function kin(word: string): Set<string> {
  const out = new Set<string>();
  for (const s of new Set([...stems(word), word])) {
    for (const w of DERIVEDS.get(s) ?? []) for (const x of inflect(w)) out.add(x);
    if (s.length < 4 || UNRELATED.has(s)) continue;
    for (const [a, b] of ENDINGS) {
      const noun = !s.endsWith(b) && s.endsWith(a);
      const to = noun ? s.slice(0, -a.length) + b : s.endsWith(b) ? s.slice(0, -b.length) + a : '';
      if (to.length < 4 || UNRELATED.has(to)) continue;
      for (const w of noun ? [to, to.endsWith('y') ? `${to.slice(0, -1)}ies` : `${to}s`] : inflect(to)) out.add(w);
    }
  }
  return spelt(out);
}

/** Where the last word of "fine-tuned" starts. */
const lastWord = (w: string) => w.search(/[a-z]*$/);

/** The same words as `WordForm`s, so that those with a common start are found in one pass. A tail is letters only. */
export function pack(words: Iterable<string>): WordForm[] {
  const groups: string[][] = [];
  for (const w of [...words].sort()) {
    const last = groups[groups.length - 1];
    const from = lastWord(w) + 3;
    if (last && w.length >= from && lastWord(last[0]!) + 3 === from && last[0]!.slice(0, from) === w.slice(0, from)) last.push(w);
    else groups.push([w]);
  }
  return groups.map((g) => {
    let n = 0;
    // Sorted, so what the first and the last have in common all have.
    const [a, z] = [g[0]!, g[g.length - 1]!];
    while (n < a.length && a[n] === z[n]) n++;
    return { base: a.slice(0, n), tails: new Set(g.map((w) => w.slice(n))) };
  });
}

export interface Family {
  /** The word's own forms, and the words of its family, without those that start with the word as typed. */
  own: WordForm[];
  kin: WordForm[];
}
const NONE: Family = { own: [], kin: [] };
const families = new Map<string, Family>();

/** The last part of "fine-tuned" has forms, and its hyphen may be missing. */
const HYPHEN = /^([a-z0-9]+(?:-[a-z0-9]+)*)-([a-z]{2,})$/;
/** "co-founder" and "cofounder". */
const PREFIX = /^(co|pre|non|multi|anti|self)-?([a-z]{4,})$/;
const PREFIXED = list('founder founders founding launch launches order orders sale sales seed profit profits fiction tenant tenancy agent modal cloud line lingual task tasking trust virus dote hosted care taught esteem worker workers working author authors pilot living owner owners operative star');

/** Every form of one word, the word itself included; with `all` its whole family too. */
export function wordsOf(word: string, all = false): Set<string> {
  if (!PLAIN.test(word)) return new Set([word]);
  return all ? new Set([...ownForms(word), ...kin(word)]) : ownForms(word);
}

export function familyOf(token: string): Family {
  let f = families.get(token);
  if (f) return f;
  let own = new Set<string>();
  let rest = new Set<string>();
  const hyphen = HYPHEN.exec(token);
  if (hyphen) {
    const [, head, tail] = hyphen;
    const forms = tail!.length > 2 ? ownForms(tail!) : new Set([tail!, `${tail}s`]);
    for (const w of forms) {
      own.add(`${head}-${w}`);
      own.add(`${head} ${w}`);
      if (w.length + head!.length > 5) own.add(head + w);
    }
  } else if (PLAIN.test(token)) {
    own = ownForms(token);
    rest = kin(token);
    const m = PREFIX.exec(token);
    if (m && PREFIXED.has(m[2]!)) for (const w of ownForms(m[2]!)) (own.add(`${m[1]}-${w}`), own.add(`${m[1]} ${w}`));
  }
  const other = (w: string) => w.length > 2 && !w.startsWith(token);
  for (const w of own) rest.delete(w);
  f = own.size || rest.size ? { own: pack([...own].filter(other)), kin: pack([...rest].filter(other)) } : NONE;
  if (families.size > 5_000) families.clear();
  families.set(token, f);
  return f;
}
