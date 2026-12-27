/**
 * Pictures of the sample posts. They ship with twtdash (public/demo, drawn by scripts/generate-demo-images.mjs):
 * looking at sample data must not send a request to anyone.
 */
import { db } from './db';

/** How the ids of sample posts begin. */
export const DEMO_PREFIX = 'demo-';

/** "<post>-<n>": the n-th photo of a post in demo.ts. "card-<post>": its link preview. "in-…": see below. */
export const DEMO_PICTURES: Record<string, string> = {
  'card-0': 'evals',
  '7-0': 'type',
  '8-0': 'palette',
  '8-1': 'contrast',
  '9-0': 'motion',
  '10-0': 'site-1',
  '10-1': 'site-2',
  '10-2': 'site-3',
  '10-3': 'site-4',
  'card-14': 'launch',
  '19-0': 'earnings',
  '26-0': 'run',
  '29-0': 'stars',
  'card-31': 'quantum',
  'card-33': 'roadmap',
  '35-0': 'feature',
  '38-0': 'tools',
  'card-42': 'network',
  'card-43': 'code',
  'card-45': 'channels',
  'card-46': 'dashboard',
  // Of posts that are sample posts no more: libraries made before December 2026 still show these three.
  'in-9-0': 'chai',
  'in-9-1': 'spices',
  'in-11-0': 'record',
};

export const demoPicture = (key: string) => `/demo/${DEMO_PICTURES[key] ?? 'palette'}.webp`;

/** Earlier versions loaded these pictures from picsum.photos. */
const REMOTE = /^https:\/\/picsum\.photos\/seed\/twtdash-((?:in-|card-)?\d+(?:-\d+)?)\//;
const local = (url: string) => {
  const key = REMOTE.exec(url)?.[1];
  return key ? demoPicture(key) : url;
};

/** Sample posts an earlier version added: use the bundled pictures. */
export async function localizeDemoPictures(): Promise<void> {
  await db.bookmarks
    .where('id')
    .startsWith('demo-')
    .modify((b) => {
      if (!b.media.some((m) => REMOTE.test(m.url)) && !REMOTE.test(b.card?.image ?? '')) return;
      b.media = b.media.map((m) => ({ ...m, url: local(m.url) }));
      if (b.card?.image) b.card = { ...b.card, image: local(b.card.image) };
      b.updatedAt = Date.now();
    });
}
