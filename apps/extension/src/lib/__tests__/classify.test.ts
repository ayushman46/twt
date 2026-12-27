import { describe, expect, it } from 'vitest';
import { classifyTweet, compileCategories, inferFromAuthor } from '../classify';
import { defaultCategories } from '../db';
import { normalizeTweet } from '../parse';
import type { Category, TweetData } from '../types';
import { aiTweet, cardTweet, devTweetWrapped, noteTweet } from './fixtures';

const cats = defaultCategories();
const compiled = compileCategories(cats);

function post(text: string, extra: Partial<TweetData> = {}): TweetData {
  return {
    id: '1',
    url: '',
    text,
    lang: 'en',
    createdAt: 0,
    author: { id: '1', name: 'A', handle: 'a', avatar: '', verified: false },
    media: [],
    links: [],
    hashtags: [],
    mentions: [],
    metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
    isReply: false,
    isNote: false,
    ...extra,
  };
}

const cat = (t: TweetData, list = compiled) => classifyTweet(t, list).category;

describe('rule-based categorizer', () => {
  it('sorts the fixture posts sensibly', () => {
    expect(cat(normalizeTweet(aiTweet)!)).toBe('ai');
    expect(cat(normalizeTweet(devTweetWrapped)!)).toBe('dev');
    expect(cat(normalizeTweet(noteTweet)!)).toBe('startups');
    expect(cat(normalizeTweet(cardTweet)!)).toBe('design');
  });

  it.each([
    ['Bitcoin just broke $100k, ETH and Solana following. Onchain volume is wild', 'crypto'],
    ['The Fed held interest rates; S&P 500 and Nasdaq rallied on the inflation print', 'finance'],
    ['My morning routine: no phone, deep work for 3 hours, then journaling. Discipline > motivation', 'productivity'],
    ["We're hiring senior engineers — fully remote, great salary. DM me your resume", 'career'],
    ['Zone 2 cardio, creatine and 8 hours of sleep did more for my longevity than any supplement stack', 'health'],
    ['NASA and SpaceX confirm Starship will carry the new telescope', 'science'],
    ['20 free tools that will save you hours: a chrome extension list for every workflow', 'tools'],
    ['Breaking: Senate passes the immigration bill after a long election-year fight', 'news'],
    ['lmao this meme is so unhinged 💀', 'humor'],
    ['The best album of the year and the movie soundtrack is incredible. Netflix please renew', 'culture'],
    ['Copywriting tip: your headline is 80% of your conversion rate. Hooks matter for distribution', 'marketing'],
    ['A free course + reading list to learn system design step by step', 'learning'],
  ])('%s → %s', (text, expected) => {
    expect(cat(post(text))).toBe(expected);
  });

  it('respects word boundaries ("said" is not AI, "pain" is not AI)', () => {
    expect(cat(post('She said the pain was gone after the trail run'))).not.toBe('ai');
  });

  it('files food talk under culture and small-merchant growth under marketing, not crypto', () => {
    expect(cat(post('Lucknow mein best chaat kahan milti hai?'))).toBe('culture');
    expect(cat(post('We onboarded 400 kirana owners via WhatsApp: a shared ledger of credit, no app download. Repeat customers doubled.'))).not.toBe('crypto');
  });

  it('uses linked domains', () => {
    expect(cat(post('look at this', { links: [{ url: 'https://github.com/x/y', display: 'github.com/x/y', domain: 'github.com' }] }))).toBe('dev');
  });

  it('falls back to "other" for posts with no signal', () => {
    expect(cat(post('ok'))).toBe('other');
  });

  it('honours custom categories and user keywords', () => {
    const custom: Category = { id: 'cat_climb', name: 'Climbing', emoji: '🧗', color: '#000', description: '', keywords: 'bouldering, crag, belay', builtin: false, enabled: true, order: 99 };
    const list = compileCategories([...cats, custom]);
    expect(cat(post('Finally sent my first V5 at the crag, bouldering season is here'), list)).toBe('cat_climb');
  });

  it('skips disabled categories', () => {
    const list = compileCategories(cats.map((c) => (c.id === 'crypto' ? { ...c, enabled: false } : c)));
    expect(cat(post('Bitcoin and Ethereum are pumping, defi summer'), list)).not.toBe('crypto');
  });
});

describe('words with a second meaning', () => {
  it('"viral" alone is not marketing: news, maps and fevers are viral too', () => {
    expect(cat(post('Fact check: the viral map of closed wells is from 2019, not this week.'))).not.toBe('marketing');
    expect(cat(post('That viral photo of the bridge is fake'))).not.toBe('marketing');
    expect(cat(post('How to go viral: write better hooks'))).toBe('marketing');
    expect(cat(post('A viral reel brought us 900 followers'))).toBe('marketing');
  });

  it.each([
    // "Share this" is not a stock tip.
    ['इस पोस्ट को ज्यादा से ज्यादा शेयर करें', 'other'],
    ['इस वीडियो को शेयर करें और पेज को फॉलो करें', 'other'],
    ['मैंने अपना अनुभव शेयर किया है', 'other'],
    ['ही पोस्ट सर्वांना शेअर करा', 'other'],
    ['शेयर 5% गिरा, निवेशक परेशान', 'finance'],
    ['इस शेयर की कीमत एक साल में दोगुनी हुई', 'finance'],
    // A sip of something is not a Systematic Investment Plan.
    ['Had a sip of filter coffee and watched the rain in Bengaluru', 'other'],
    ['ek sip chai aur baarish', 'other'],
    ['Take a sip of water before every meeting', 'other'],
    ['My SIP completed five years today', 'finance'],
    ['Started a monthly sip of 5000 last year', 'finance'],
    // Admitted to hospital, not recruited.
    ['सड़क हादसे के बाद घायलों को अस्पताल में भर्ती कराया गया', ['health', 'news']],
    ['मां को अस्पताल में भर्ती कराया है, दुआ कीजिए', 'health'],
    ['पुलिस भर्ती का फॉर्म आज से शुरू', 'career'],
  ])('%s → %s', (text, expected) => {
    expect([expected].flat()).toContain(cat(post(text)));
  });
});

describe('scripts', () => {
  it.each([
    ['మా తండ్రి నాకు నేర్పిన విలువలు'], // Telugu "father" vs Kannada "team"
    ['ఆ తండ్రి కన్నీళ్లు'],
    ['जयंत पाटलांनी आज भेट घेतली'], // a surname vs Tamil "song"
    ['शीला जी को जन्मदिन की शुभकामनाएं'], // a name vs Malayalam "habit"
  ])('does not match a word of another language: %s', (text) => {
    expect(cat(post(text))).toBe('other');
  });

  it('does not file a place name under culture', () => {
    expect(cat(post('पाटलिपुत्र का इतिहास बहुत पुराना है'))).not.toBe('culture');
  });

  it.each(['क्रिकेट', 'ক্রিকেট', 'ક્રિકેટ', 'క్రికెట్', 'ಕ್ರಿಕೆಟ್', 'கிரிக்கெட்', 'ക്രിക്കറ്റ്'])('still shares loanwords across scripts: %s', (word) => {
    expect(cat(post(word))).toBe('sports');
  });

  it('still matches a word in its own script', () => {
    expect(cat(post('ನಮ್ಮ ತಂಡಕ್ಕೆ ಶುಭಾಶಯ'))).toBe('sports');
    expect(cat(post('இந்த பாடல் மிகவும் பிடிக்கும்'))).toBe('culture');
  });
});

it('leaves a post in "other" when two topics are level on weak signals', () => {
  const r = classifyTweet(post('hospital minister'), compiled);
  expect(r.scores).toMatchObject({ health: 2, news: 2 });
  expect(r.category).toBe('other');
});

describe('keywords in scripts outside the word class', () => {
  const list = (...keywords: string[]) => compileCategories(keywords.map((k, i) => ({ id: `k${i}`, name: `zzq${i}`, emoji: '', color: '#000', description: '', keywords: k, builtin: false, enabled: true, order: i })));
  it.each([
    ['кот', 'мой кот спит', true],
    ['кот', '«Кот», сказал он', true],
    ['кот', 'человек, который ушёл', false],
    ['кот', 'это скот', false],
    ['кот*', 'смешные коты', true],
    ['кот*', 'это скоты', false],
    ['футбол', 'матч футбола вечером', true],
    ['φως', 'το φως, εδώ', true],
    ['φως', 'μια φωςα', false],
    ['mỹ', 'nước mỹ hôm nay', true],
    ['كرة', 'مباراة الكرة، اليوم', true],
    ['كرة', 'وبالكرة يلعب', true],
    ['كرة', 'هذه فكرة جيدة', false],
    ['شعر', 'مشعرة', false],
    ['مدرسة', 'ذهبت لمدرسة قريبة', true],
    ['כלב', 'ראיתי את הכלב', true],
    ['כלב', 'הם כלבים', false],
    ['投資', '今日は投資信託を買った', true],
    ['c++', 'learning c++20', true],
  ])('%s in "%s": %s', (keyword, text, hit) => {
    expect(cat(post(text), list(keyword))).toBe(hit ? 'k0' : 'other');
  });

  it('keeps "кот" whole in one category while another has "кот*"', () => {
    const both = list('кот', 'кот*');
    expect(classifyTweet(post('коты'), both).scores).toEqual({ k1: 3.5 });
    expect(classifyTweet(post('кот'), both).scores).toEqual({ k0: 3.5, k1: 3.5 });
  });

  it('counts a word once when one category has it with and without "*"', () => {
    expect(classifyTweet(post('кот'), list('кот, кот*')).scores).toEqual({ k0: 3.5 });
    expect(classifyTweet(post('коты'), list('кот, кот*')).scores).toEqual({ k0: 3.5 });
  });

  it('a very long run of letters without spaces stays quick', () => {
    const compiled = list('кот*');
    const text = 'кот'.repeat(20_000);
    const began = performance.now();
    expect(classifyTweet(post(text), compiled).scores).toEqual({ k0: 3.5 });
    expect(performance.now() - began).toBeLessThan(1_000);
  });
});

describe('author affinity', () => {
  it('borrows the dominant category of an author', () => {
    const others = [
      { id: '1', category: 'design', categorySource: 'rule' as const },
      { id: '2', category: 'design', categorySource: 'rule' as const },
      { id: '3', category: 'dev', categorySource: 'rule' as const },
    ];
    expect(inferFromAuthor(others, 'x')).toBe('design');
    expect(inferFromAuthor(others.slice(0, 1), 'x')).toBeNull();
  });
});
