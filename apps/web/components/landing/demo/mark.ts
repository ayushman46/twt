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
  /** Words in the posts that stand for it: its other forms, the same word in the other language or script, or its right spelling. */
  alts: string[];
}

const SPLIT = /([\p{L}\p{M}\p{N}]+)/u;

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
    .replace(/[\u0919\u091e\u0923\u0928\u092e]\u094d(?=[\u0915-\u0918\u091a-\u091d\u091f-\u0922\u0924-\u0927\u092a-\u092d])|\u0928\u094d(?=[\u0936-\u0938])/g, "\u0902");
}

/** Splits text into runs, marking the words that match any of the terms. */
export function markWords(text: string, terms: Term[]): Array<{ text: string; hit: boolean }> {
  if (!terms.length) return [{ text, hit: false }];
  /** Words at the odd places, what stands between them at the even ones. */
  const runs = text.split(SPLIT);
  const words = runs.map(fold);
  const hits = new Set<number>();
  for (const { text: whole, alts } of terms) {
    const typed = whole.replace(/^[#@$]/, "");
    for (let i = 1; i < runs.length; i += 2) if (typed.length > 3 ? words[i]!.includes(typed) : words[i]!.startsWith(typed)) hits.add(i);
    for (const alt of [typed, ...alts]) {
      // "cheat sheet", "fine-tuned": all of its words in a row, with what is between them.
      const parts = alt.split(SPLIT).filter((_, k) => k % 2);
      if (!parts.length) continue;
      for (let i = 1; i < runs.length; i += 2) if (parts.every((part, k) => words[i + 2 * k] === part)) for (let k = 0; k < parts.length * 2 - 1; k++) hits.add(i + k);
    }
  }
  const out: Array<{ text: string; hit: boolean }> = [];
  runs.forEach((run, i) => {
    if (!run) return;
    const hit = hits.has(i);
    const last = out.at(-1);
    if (last && last.hit === hit) last.text += run;
    else out.push({ text: run, hit });
  });
  return out;
}
