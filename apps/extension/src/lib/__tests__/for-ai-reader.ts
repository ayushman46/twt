/** For the tests of "for an AI app": a strict reader of the file, and a post to put in it. */
import type { Bookmark } from '../types';

const FIELDS = { link: 'link', author: 'author', posted: 'posted', saved: 'saved', category: 'category', 'my tags': 'tags', 'my collections': 'collections', 'my note': 'note' } as const;
type Field = (typeof FIELDS)[keyof typeof FIELDS];
export type ReadPost = { number: number; text: string } & Partial<Record<Field, string>>;

/** Refuses a file with any line it doesn't know, a field said twice, or no end. */
export function readForAi(file: string): ReadPost[] {
  const start = file.indexOf('\n## Post 1\n');
  const lines = file.slice(start < 0 ? file.indexOf('\nEnd of the saved posts.') + 1 : start + 1).split('\n');
  const posts: Array<Omit<ReadPost, 'text'> & { text: string[] }> = [];
  let ended = false;
  for (const line of lines) {
    const post = posts.at(-1);
    const heading = /^## Post (\d+)$/.exec(line);
    const [, name = '', value = ''] = /^- ((?:my )?[a-z]+): (.*)$/.exec(line) ?? [];
    const field = FIELDS[name as keyof typeof FIELDS] as Field | undefined;
    if (ended && line) throw new Error('Text after the end');
    else if (heading && Number(heading[1]) === posts.length + 1) posts.push({ number: posts.length + 1, text: [] });
    else if (post && !post.text.length && field && !(field in post)) post[field] = value;
    else if (post && /^>( |$)/.test(line)) post.text.push(line.slice(2));
    else if (line === 'End of the saved posts.') ended = true;
    else if (line) throw new Error(`Unknown line: ${line.slice(0, 80)}`);
  }
  if (!ended) throw new Error('The file is not complete');
  return posts.map((p) => ({ ...p, text: p.text.join('\n') }));
}

export function forAiPost(id: string, patch: Partial<Bookmark> = {}): Bookmark {
  return {
    id, url: `https://x.com/priya_example/status/${id}`, text: `Post ${id}`, lang: 'en', createdAt: 1_790_000_000_000,
    author: { id: 'u1', handle: 'priya_example', name: 'Priya Example', avatar: '', verified: false },
    metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
    media: [], links: [], hashtags: [], mentions: [], isReply: false, isNote: false, sources: ['bookmark'],
    savedAt: 1_790_000_000_000, capturedAt: 1_790_000_000_000, updatedAt: 1_790_000_000_000,
    category: 'dev', categorySource: 'rule', tags: [], collections: [], starred: 0, archived: 0, read: 0, note: '', facets: [], ...patch,
  };
}
