/**
 * Labelled relevance set for library search: the demo library, the Indian-language posts it had until December 2026
 * (demo-india.ts in this folder) and the hand-written posts below. Most of those
 * are there to be mistaken for something else (करना for "ukraine", "chai" for "ai", "karna" for "tax").
 *
 * `rel` is what a person would call right for the query, judged by reading the posts, not by running
 * the search: the word itself, an inflection of it, or the same word in the other script.
 * Demo posts are written without their "demo-" prefix ("006", "en-01", "in-01"); the posts here start with "x-".
 */
import type { Bookmark } from '../../types';

export interface ExtraPost {
  id: string;
  text: string;
  lang?: string;
  tags?: string[];
  alt?: string;
  collections?: string[];
}

export const COLLECTIONS = [
  { id: 'c-ideas', name: 'Work ideas', emoji: '', color: '', createdAt: 0, order: 0 },
  { id: 'c-work', name: 'Work', emoji: '', color: '', createdAt: 0, order: 1 },
];

export const EXTRA: ExtraPost[] = [
  { id: 'x-karna', lang: 'hi', text: 'हमें रोज़ काम करना चाहिए' },
  { id: 'x-karne', lang: 'hi', text: 'घर का काम करने में समय लगता है' },
  { id: 'x-karen', lang: 'hi', text: 'कृपया इसे साझा करें' },
  { id: 'x-kaaran', lang: 'hi', text: 'देरी का कारण बारिश थी' },
  { id: 'x-patni', lang: 'hi', text: 'पति और पत्नी दोनों दफ़्तर जाते हैं' },
  { id: 'x-prati', lang: 'hi', text: 'किसान को प्रति एकड़ मदद मिली' },
  { id: 'x-mitra', lang: 'hi', text: 'मेरा मित्र कल आएगा' },
  { id: 'x-khiladi', lang: 'hi', text: 'देश का सबसे अच्छा खिलाड़ी' },
  { id: 'x-hinglish', text: 'Aaj kya karna hai, sab log mil ke karo' },
  { id: 'x-karnataka', text: 'Karnataka monsoon photos' },
  { id: 'x-new', text: 'A new way to plan your week' },
  { id: 'x-example', text: 'For example, use a timer' },
  { id: 'x-apple', text: 'Apple event recap' },
  { id: 'x-said', text: 'She said the chai trained her palate' },
  { id: 'x-ukraine', lang: 'hi', text: 'यूक्रेन पर आज की रिपोर्ट' },
  { id: 'x-cloud', lang: 'hi', text: 'क्लाउड पर बैकअप रखो' },
  { id: 'x-python', lang: 'hi', text: 'पाइथन से शुरुआत करो' },
  { id: 'x-kerala', lang: 'hi', text: 'केरल की बारिश' },
  { id: 'x-sachin', lang: 'hi', text: 'सचिन की पुरानी पारी' },
  { id: 'x-mumbai', lang: 'hi', text: 'मुंबई लोकल की भीड़' },
  { id: 'x-kitab', lang: 'hi', text: 'यह किताब पढ़ी, फिर दूसरी किताबों की सूची बनाई' },
  { id: 'x-khana', lang: 'hi', text: 'माँ के हाथ का खाना' },
  { id: 'x-neend', lang: 'hi', text: 'अच्छी नींद की आदत' },
  { id: 'x-naukri', text: 'Naukri badalne se pehle ye sochna' },
  { id: 'x-naukri-hi', lang: 'hi', text: 'सरकारी नौकरी के फ़ायदे' },
  { id: 'x-khabar', lang: 'hi', text: 'आज की ख़बर: मेट्रो का नया रूट' },
  { id: 'x-news', text: 'Local news roundup for Sunday' },
  { id: 'x-exam', text: 'Exam day checklist' },
  { id: 'x-pariksha', lang: 'hi', text: 'परीक्षा से पहले की रात' },
  { id: 'x-tax', text: 'Tax filing deadline is near' },
  { id: 'x-tax-hi', lang: 'hi', text: 'टैक्स बचाने के तरीके' },
  { id: 'x-cricket-hi', lang: 'hi', text: 'क्रिकेट मैच का आख़िरी ओवर' },
  { id: 'x-cricket', text: 'Cricket nets at 6am' },
  { id: 'x-photo', lang: 'hi', text: 'पुरानी फोटो मिली' },
  { id: 'x-video', lang: 'hi', text: 'वीडियो देखकर सीखो' },
  { id: 'x-fire', text: '🔥 street food in Indore' },
  { id: 'x-wow', text: 'wow🔥 what a finish' },
  { id: 'x-moon', text: 'Straight to the moon', tags: ['crypto'] },
  { id: 'x-dog', text: 'Morning walk', alt: 'golden retriever on a beach' },
  { id: 'x-newline', text: 'system\ndesign notes from yesterday' },
  { id: 'x-react', text: 'react tutorial for beginners' },
  { id: 'x-vue', text: 'vue tutorial for beginners' },
  { id: 'x-pytut', text: 'python tutorial for beginners' },
  { id: 'x-work', text: 'Quarterly goals', collections: ['c-work'] },
  { id: 'x-ideas', text: 'Side project list', collections: ['c-ideas'] },
  // Three more posts that were in the demo library until December 2026.
  { id: 'x-stablecoin', text: 'Stablecoin volume just passed Visa for the quarter. Whatever you think about crypto, payments rails are changing.', tags: ['stablecoins'] },
  { id: 'x-dsa', text: 'If you want to learn DSA properly and for free, this NPTEL course is gold. Lectures, assignments, and the certificate exam is cheap. Programming, Data Structures and Algorithms using Python', tags: ['dsa', 'free courses'] },
  { id: 'x-bengaluru', text: 'Hiring in Bengaluru: backend engineer, 2–5 yrs, Go + Postgres. Small team, real ownership. Apply below or DM me.', tags: ['hiring'] },
];

export function extraBookmark(x: ExtraPost, i: number): Bookmark {
  return {
    id: x.id,
    url: `https://example.com/${x.id}`,
    text: x.text,
    lang: x.lang ?? 'en',
    createdAt: Date.UTC(2024, 0, 1 + i),
    author: { id: 'x', name: 'Zz Fixture', handle: 'zz_fixture', avatar: '', verified: false },
    media: x.alt ? [{ type: 'photo', url: 'https://example.com/p.jpg', width: 1, height: 1, alt: x.alt }] : [],
    links: [],
    hashtags: [],
    mentions: [],
    metrics: { likes: 1, retweets: 0, replies: 0, quotes: 0, views: 1, bookmarks: 0 },
    isReply: false,
    isNote: false,
    sources: ['bookmark'],
    savedAt: Date.UTC(2024, 0, 1 + i),
    capturedAt: 0,
    updatedAt: 1,
    category: 'other',
    categorySource: 'rule',
    tags: x.tags ?? [],
    collections: x.collections ?? [],
    starred: 0,
    archived: 0,
    read: 1,
    note: '',
    facets: x.alt ? ['media', 'image'] : [],
  };
}

export type QueryKind = 'english' | 'hindi' | 'hinglish' | 'handle' | 'operator' | 'typo';

export interface LabelledQuery {
  q: string;
  kind: QueryKind;
  rel: string[];
  /** Of `rel`, the posts that use the word exactly as typed: these must come first. */
  first?: string[];
}

const L = (kind: QueryKind, q: string, rel: string, first?: string): LabelledQuery => ({ kind, q, rel: rel.split(' ').filter(Boolean), first: first?.split(' ') });

const MAYA = '001 002 003 040 043 049';
const PRIYA = '008 009 010 011 041';
const DAN = '004 005 006 007 039 044 052';

export const QUERIES: LabelledQuery[] = [
  // English words and phrases
  L('english', 'llm', '001 043 044'),
  L('english', 'agents', '002 040'),
  L('english', 'ai', '002 040'),
  L('english', 'rag', '003'),
  L('english', 'react', '005 x-react'),
  L('english', 'rust', '006'),
  L('english', 'postgres', '006 051 x-bengaluru'),
  L('english', 'system design', '007 041 x-newline'),
  L('english', 'interview', '007 050 en-04'),
  L('english', 'typography', '008'),
  L('english', 'figma', '009'),
  L('english', 'saas', '011 047 en-06'),
  L('english', 'pricing', '013'),
  L('english', 'retention', '014 in-04 en-06'),
  L('english', 'newsletter', '017 046'),
  L('english', 'emergency fund', '019 021'),
  L('english', 'stablecoin', 'x-stablecoin'),
  L('english', 'crypto', '022 x-stablecoin x-moon'),
  L('english', 'bitcoin', '023'),
  L('english', 'habit', '024 031 in-06 x-neend', '031'),
  L('english', 'deep work', '025'),
  L('english', 'protein', '029'),
  L('english', 'telescope', '030'),
  L('english', 'quantum computing', '032'),
  L('english', 'books', '033 in-07 x-kitab', '033 in-07'),
  L('english', 'free course', '034 x-dsa'),
  L('english', 'transformer', '043 045'),
  L('english', 'podcast', '050'),
  L('english', 'hiring', '038 051 x-bengaluru x-naukri x-naukri-hi', '038 051 x-bengaluru'),
  L('english', 'product hunt', '015 047'),
  L('english', 'tutorial', 'x-react x-vue x-pytut'),
  L('english', 'bengaluru', 'x-bengaluru in-11'),
  L('english', 'golden retriever', 'x-dog'),
  L('english', 'cold email', '042'),
  L('english', 'design systems', '041'),
  L('english', 'typog', '008'),
  L('english', 'newsl', '017 046'),
  L('english', 'stable coin', 'x-stablecoin'),
  L('english', '#agents', '002'),
  L('english', '🔥', 'x-fire x-wow'),
  L('english', '🧵', '011'),
  // English words that only look like something in the library
  L('english', 'ukraine', 'x-ukraine'),
  L('english', 'korean', ''),
  L('english', 'quran', ''),
  L('english', 'corona', ''),
  L('english', 'cloud', 'x-cloud'),
  L('english', 'claude', ''),
  L('english', 'mother', ''),
  L('english', 'party', ''),
  L('english', 'python', '044 048 x-dsa x-pytut x-python', '044 048 x-dsa x-pytut'),
  L('english', 'tax', 'x-tax x-tax-hi', 'x-tax'),
  L('english', 'news', 'x-news x-khabar', 'x-news'),
  L('english', 'new', '009 022 en-06 030 031 045 046 x-new'),
  L('english', 'exam', 'x-dsa x-exam x-pariksha', 'x-dsa x-exam'),
  L('english', 'cricket', 'in-01 x-cricket x-cricket-hi', 'in-01 x-cricket'),
  L('english', 'video', '044 x-video', '044'),
  L('english', 'sleep', '028 x-neend', '028'),
  L('english', 'kerala', 'x-kerala'),
  L('english', 'mumbai', 'x-mumbai'),
  L('english', 'sachin', 'x-sachin'),
  L('english', 'photo', 'x-photo x-karnataka'),
  // Hindi
  L('hindi', 'क्रिकेट', 'x-cricket-hi x-cricket in-01', 'x-cricket-hi'),
  L('hindi', 'मैच', 'x-cricket-hi'),
  L('hindi', 'चाय', 'in-10 in-08 x-said', 'in-10'),
  L('hindi', 'अदरक', 'in-10'),
  L('hindi', 'खिलाड़ी', 'in-01 x-khiladi'),
  L('hindi', 'बारिश', 'x-kaaran x-kerala'),
  L('hindi', 'किताब', 'x-kitab 033 in-07', 'x-kitab'),
  L('hindi', 'ख़बर', 'x-khabar x-news', 'x-khabar'),
  L('hindi', 'खबर', 'x-khabar x-news', 'x-khabar'),
  L('hindi', 'परीक्षा', 'x-pariksha x-exam x-dsa', 'x-pariksha'),
  L('hindi', 'नौकरी', 'x-naukri-hi x-naukri 038 040 051 x-bengaluru', 'x-naukri-hi'),
  L('hindi', 'नींद', 'x-neend 028', 'x-neend'),
  L('hindi', 'टैक्स', 'x-tax-hi x-tax', 'x-tax-hi'),
  L('hindi', 'ऐप', '010 039 005 in-04'),
  L('hindi', 'एआई', '002 040'),
  L('hindi', 'यूपीएससी', 'in-03'),
  L('hindi', 'तैयारी', 'in-03'),
  L('hindi', 'एसआईपी', 'in-02'),
  L('hindi', 'निवेश', '019 en-12'),
  L('hindi', 'फ़िल्म', 'in-05'),
  L('hindi', 'संगीत', 'in-12'),
  L('hindi', 'मुंबई लोकल', 'x-mumbai'),
  L('hindi', 'काम', 'x-karna x-karne'),
  L('hindi', 'पत्नी', 'x-patni'),
  L('hindi', 'भारत', ''),
  L('hindi', 'सुबह दो घंटे', 'in-03'),
  // Hinglish
  L('hinglish', 'chai', 'in-08 in-10 x-said'),
  L('hinglish', 'karna', 'x-hinglish x-karna x-karne', 'x-hinglish'),
  L('hinglish', 'khabar', 'x-khabar x-news'),
  L('hinglish', 'kitab', 'x-kitab 033 in-07'),
  L('hinglish', 'naukri', 'x-naukri x-naukri-hi 038 040 051 x-bengaluru', 'x-naukri'),
  L('hinglish', 'neend', 'x-neend 028'),
  L('hinglish', 'khana', 'x-khana 029 x-fire'),
  L('hinglish', 'pariksha', 'x-pariksha x-exam x-dsa'),
  L('hinglish', 'taiyari', 'in-03'),
  L('hinglish', 'khiladi', 'in-01 x-khiladi'),
  L('hinglish', 'barish', 'x-kaaran x-kerala'),
  L('hinglish', 'adrak', 'in-10'),
  L('hinglish', 'kisan', 'x-prati'),
  L('hinglish', 'mitra', 'x-mitra in-07', 'in-07'),
  // "mein" is only "in": every post about a bug is right, the one with those very words first.
  L('hinglish', 'mein bug', 'in-08 036 005', 'in-08'),
  L('hinglish', 'fayda', 'in-02 x-naukri-hi', 'in-02'),
  L('hinglish', 'ghar', 'in-11 x-karne'),
  L('hinglish', 'sarkari naukri', 'x-naukri-hi'),
  // Handles and names
  L('handle', '@mayabuilds', MAYA),
  L('handle', 'maya', MAYA),
  L('handle', 'maya chen', MAYA),
  L('handle', '@priyadesigns', PRIYA),
  L('handle', 'devdan_codes', DAN),
  L('handle', 'dan ortiz', DAN),
  L('handle', '@demo_sipnotes', 'in-02'),
  L('handle', 'from:mayabuilds', MAYA),
  L('handle', 'from:dan', DAN),
  L('handle', 'from:"Dan Ortiz"', DAN),
  L('handle', 'from:@priya', PRIYA),
  L('handle', 'from:mayabuilds agents', '002 040'),
  // Operators
  L('operator', 'tag:llm', '043 044'),
  L('operator', '"system design"', '007 x-newline'),
  L('operator', '"golden retriever"', 'x-dog'),
  L('operator', '"emergency fund"', '019 021'),
  L('operator', '"ai"', '002 040'),
  L('operator', 'tutorial react OR vue', 'x-react x-vue'),
  L('operator', 'react OR vue tutorial', 'x-react x-vue'),
  L('operator', 'figma OR telescope', '009 030'),
  L('operator', 'crypto -tag:crypto', '022 x-stablecoin'),
  L('operator', 'tutorial -python', 'x-react x-vue'),
  L('operator', 'crypto -crypto', ''),
  L('operator', 'chai -ai', 'in-08 in-10 x-said'),
  L('operator', 'react -domain:overreacted.io', 'x-react'),
  L('operator', 'chai -lang:hi', 'in-08 x-said'),
  L('operator', 'in:Work', 'x-work'),
  L('operator', 'in:"Work ideas"', 'x-ideas'),
  L('operator', 'is:quote', '040'),
  L('operator', 'has:video', '010'),
  L('operator', 'domain:arxiv.org', '003 043 045'),
  L('operator', 'lang:ta', 'in-06'),
  L('operator', 'tag:llm OR tag:rag', '003 043 044'),
  L('operator', 'from:mayabuilds OR telescope', `${MAYA} 030`),
  L('operator', 'llm -is:quote', '001 043 044'),
  // Typos: one slip in a word that is nowhere in the library as typed
  L('typo', 'typograhy', '008'),
  L('typo', 'pyhton', '044 048 x-dsa x-pytut x-python'),
  L('typo', 'telescpoe', '030'),
  L('typo', 'newsleter', '017 046'),
  L('typo', 'protien', '029'),
  L('typo', 'desing systems', '041'),
  L('typo', 'copywritting', '016'),
  L('typo', 'recat tutorial', 'x-react'),
  L('typo', 'quantam', '032'),
  L('typo', 'bangaluru', 'x-bengaluru in-11'),
  L('typo', 'emergancy', '019 021'),
  L('typo', 'etherium', '023'),
  L('typo', 'mayabuids', MAYA),
  L('typo', 'inteview', '007 050 en-04'),
  L('typo', 'zzzqqqxx', ''),
];

/**
 * Written after the search rules were settled, and scored before any further tuning: closer to what a new query can expect
 * than `QUERIES`, whose mistakes were looked at while the rules were being written.
 */
export const UNSEEN: LabelledQuery[] = [
  L('english', 'color', '009'),
  L('english', 'audience', '018'),
  L('english', 'cardio', '027'),
  L('english', 'caffeine', '028'),
  L('english', 'shoes', '031'),
  L('english', 'visa', 'x-stablecoin'),
  L('english', 'guitar', '024'),
  L('english', 'remote designer', '038'),
  L('english', 'attention', '043 045'),
  L('english', 'laptop', '049'),
  L('english', 'checklist', '003 en-08 x-exam'),
  L('english', 'framework', '016'),
  L('english', 'whatsapp onboarding', 'in-04'),
  L('english', 'beginners', 'x-react x-vue x-pytut'),
  L('english', 'week', '012 027 051 x-new'),
  L('english', 'mode', ''),
  L('english', 'history podcast', '050'),
  L('english', 'report', 'x-ukraine'),
  L('english', 'metro', 'x-khabar'),
  L('english', 'local', 'in-08 x-news x-mumbai', 'in-08 x-news'),
  L('hindi', 'पानी', 'in-10'),
  L('hindi', 'मेट्रो', 'x-khabar'),
  L('hindi', 'रविवार', 'in-03'),
  L('hindi', 'दूध', 'in-10'),
  L('hindi', 'मॉक टेस्ट', 'in-03'),
  L('hindi', 'डिज़ाइन', '007 008 041 x-newline'),
  L('hindi', 'किसान', 'x-prati'),
  L('hindi', 'वीडियो', 'x-video 044', 'x-video'),
  L('hinglish', 'bhagwan', ''),
  L('hinglish', 'baarish', 'x-kaaran x-kerala'),
  L('hinglish', 'dost', 'x-mitra'),
  L('hinglish', 'doodh', 'in-10'),
  L('hinglish', 'backup', 'x-cloud'),
  L('hinglish', 'subah', 'in-03 028 x-dog'),
  L('hinglish', 'sarkari', 'x-naukri-hi'),
  L('hinglish', 'ilaichi', 'in-10'),
  L('operator', '"deep work"', '025'),
  L('operator', 'from:gracereads -tag:books', '034 035 048'),
  L('operator', 'domain:youtube.com', '043'),
  L('operator', 'has:poll', '021'),
  L('operator', 'from:leo_ships hiring', '038 051'),
  L('operator', 'has:note thesis', '035'),
  L('typo', 'algoritm', '018 x-dsa'),
  L('typo', 'portein', '029'),
  L('typo', 'caffiene', '028'),
  L('typo', 'guitr', '024'),
  L('typo', 'framwork', '016'),
  L('typo', 'benglauru', 'x-bengaluru in-11'),
  L('typo', 'stablecion', 'x-stablecoin'),
  L('typo', 'podcsat', '050'),
];

/**
 * The same word, or its everyday translation, in the other language or script. Each must find the other,
 * both ways round, ranked below a post with the word as typed and listed in `SearchHits.translated`.
 */
export const SAME_WORD: Array<[string, string]> = [
  // English words written in Devanagari.
  ['monsoon', 'मानसून'], ['monsoon', 'मॉनसून'], ['startup', 'स्टार्टअप'], ['interview', 'इंटरव्यू'], ['cricket', 'क्रिकेट'],
  ['doctor', 'डॉक्टर'], ['hospital', 'हॉस्पिटल'], ['school', 'स्कूल'], ['college', 'कॉलेज'], ['engineer', 'इंजीनियर'],
  ['computer', 'कंप्यूटर'], ['computer', 'कम्प्यूटर'], ['laptop', 'लैपटॉप'], ['mobile', 'मोबाइल'], ['internet', 'इंटरनेट'],
  ['website', 'वेबसाइट'], ['software', 'सॉफ्टवेयर'], ['video', 'वीडियो'], ['podcast', 'पॉडकास्ट'], ['office', 'ऑफिस'],
  ['meeting', 'मीटिंग'], ['manager', 'मैनेजर'], ['salary', 'सैलरी'], ['internship', 'इंटर्नशिप'], ['remote', 'रिमोट'],
  ['loan', 'लोन'], ['bank', 'बैंक'], ['insurance', 'इंश्योरेंस'], ['petrol', 'पेट्रोल'], ['train', 'ट्रेन'],
  ['metro', 'मेट्रो'], ['ticket', 'टिकट'], ['hotel', 'होटल'], ['restaurant', 'रेस्टोरेंट'], ['recipe', 'रेसिपी'],
  ['coffee', 'कॉफ़ी'], ['protein', 'प्रोटीन'], ['course', 'कोर्स'], ['coaching', 'कोचिंग'], ['python', 'पाइथन'],
  ['police', 'पुलिस'], ['election', 'इलेक्शन'], ['captain', 'कप्तान'], ['science', 'साइंस'], ['instagram', 'इंस्टाग्राम'],
  // Everyday Hindi words and their English equivalents.
  ['learn', 'पढ़ाई'], ['study', 'पढ़ाई'], ['learning', 'सीखना'], ['job', 'नौकरी'], ['money', 'पैसा'],
  ['book', 'किताबें'], ['rain', 'बारिश'], ['weather', 'मौसम'], ['water', 'पानी'], ['milk', 'दूध'],
  ['home', 'घर'], ['family', 'परिवार'], ['friend', 'दोस्त'], ['government', 'सरकार'], ['election', 'चुनाव'],
  ['farmer', 'किसान'], ['medicine', 'दवा'], ['teacher', 'शिक्षक'], ['student', 'छात्र'], ['salary', 'वेतन'],
  ['loan', 'कर्ज'], ['insurance', 'बीमा'], ['player', 'खिलाड़ी'], ['city', 'शहर'], ['village', 'गांव'],
  ['health', 'सेहत'], ['exam', 'परीक्षा'], ['result', 'परिणाम'], ['savings', 'बचत'], ['news', 'ख़बर'],
  // Hindi in Latin letters.
  ['baarish', 'बारिश'], ['barish', 'rain'], ['mausam', 'मौसम'], ['paani', 'पानी'], ['doodh', 'milk'],
  ['ghar', 'घर'], ['dost', 'दोस्त'], ['sarkar', 'सरकार'], ['chunav', 'election'], ['padhai', 'learn'],
  ['naukri', 'नौकरी'], ['kisan', 'किसान'], ['bachat', 'savings'], ['kitab', 'किताब'], ['subah', 'सुबह'],
];

/** Words that share consonants, a stem or some letters and nothing else. Neither may find the other. */
export const FALSE_FRIENDS: Array<[string, string]> = [
  ['tax', 'करना'], ['tax', 'करो'], ['tax', 'करने'], ['tax', 'karna'], ['tax', 'karo'], ['tax', 'कर'],
  ['tax', 'तक'], ['tax', 'ताकि'], ['ukraine', 'करना'], ['korean', 'करना'], ['corner', 'करने'], ['karna', 'कारण'],
  ['karna', 'किरण'], ['corona', 'करना'], ['crane', 'कारण'], ['data', 'देता'], ['data', 'दादा'], ['date', 'देता'],
  ['stock', 'शतक'], ['steak', 'शतक'], ['monsoon', 'मनसा'], ['mansion', 'मानसून'], ['money', 'मन'], ['mine', 'मैंने'],
  ['learn', 'लड़ना'], ['loan', 'लेना'], ['lean', 'लेना'], ['line', 'लेना'], ['person', 'परेशान'], ['parson', 'परेशान'],
  ['market', 'मरकत'], ['sugar', 'सागर'], ['seminar', 'सम्मान'], ['simple', 'संभल'], ['sample', 'संभल'], ['bottle', 'बदल'],
  ['battle', 'बोतल'], ['global', 'गुलाब'], ['police', 'पिलास'], ['project', 'प्रजाति'], ['travel', 'तरावट'], ['total', 'टटोल'],
  ['cotton', 'कितना'], ['kitten', 'कितना'], ['mission', 'मौसम'], ['reason', 'रोशनी'], ['season', 'सुशांत'], ['degree', 'दुगुना'],
  ['ai', 'chai'], ['ai', 'said'], ['ai', 'trained'], ['news', 'नस'], ['khabar', 'खबरदार'], ['khel', 'खोल'],
  ['ghar', 'घोर'], ['pani', 'पन्ना'], ['train', 'तैरना'], ['bank', 'बेंगलुरु'], ['metro', 'मित्र'], ['doctor', 'दफ्तर'],
];
