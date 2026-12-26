/**
 * What the home page needs to draw search results: the shape of a post, and
 * which words to mark. The posts and the search itself (posts.ts, search.ts)
 * are fetched after the page has loaded; this is all of it that comes first.
 */
export interface DemoPost {
  id: string;
  name: string;
  handle: string;
  /** BCP 47 tag of the text ("hi-Latn" is Hinglish). */
  lang: string;
  category: string;
  text: string;
  tags: string[];
  /** Title of the linked page, shown under the post. */
  title?: string;
  /** Searched like the extension does, not shown: the link's description and address. */
  more?: string;
  /** The post's first picture in the app: a file in public/media/demo, copied from apps/extension/public/demo. */
  image?: string;
}

export interface Term {
  text: string;
  /** Words in the posts that are the same word in the other language or script. */
  alts: string[];
}

export const WORD = /[\p{L}\p{M}\p{N}]/u;

/** Lower case, and Hindi spelling variants folded (ज़ = ज, हाँ = हां, हिन्दी = हिंदी). */
export function fold(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u200c\u200d\u2060\ufeff\u00ad\u093c\u09bc\u0a3c]/g, "")
    .replace(/[\u200b\u0964\u0965]/g, " ")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\u0901/g, "\u0902")
    .replace(/[\u0966-\u096f]/g, (d) => String(d.charCodeAt(0) - 0x966))
    .replace(/[\u0919\u091e\u0923\u0928\u092e]\u094d(?=[\u0915-\u0939])/g, "\u0902");
}

/** Splits text into runs, marking the words that match any of the terms. */
export function markWords(text: string, terms: Term[]): Array<{ text: string; hit: boolean }> {
  if (!terms.length) return [{ text, hit: false }];
  const out: Array<{ text: string; hit: boolean }> = [];
  for (const run of text.split(/([\p{L}\p{M}\p{N}]+)/u)) {
    if (!run) continue;
    const word = fold(run);
    const hit =
      WORD.test(run) &&
      terms.some((t) => {
        const typed = t.text.replace(/^[#@$]/, "");
        return (typed.length > 3 ? word.includes(typed) : word.startsWith(typed)) || t.alts.includes(word);
      });
    const last = out.at(-1);
    if (last && last.hit === hit) last.text += run;
    else out.push({ text: run, hit });
  }
  return out;
}
