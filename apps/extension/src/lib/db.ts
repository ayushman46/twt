import Dexie, { type EntityTable } from 'dexie';
import { DEFAULT_CATEGORIES } from '@twtdash/shared';
import type { PaperFacts } from './paper-facts';
import type { JournalPart } from './journal';
import type { Bookmark, Category, Collection, RecallCard, Source, SyncRun } from './types';

declare module './types' {
  interface Bookmark {
    /** Tags the AI added (also in `tags`). Unlike the user's own, they don't keep an un-bookmarked post. */
    aiTags?: string[];
  }
}

/** A post the user removed from twtdash while it stays saved on X: syncing must not bring it back. */
export interface Dismissed {
  /** Post id, or the mark of a deleted X folder's collection (see dismissed.ts) */
  id: string;
  sources: Source[];
  /** Its position in X's bookmarks; a newer one means it was bookmarked again. */
  sortIndex?: string;
  at: number;
}

/** Whether a link on the Shelf was read. No row: never marked, so not read. Taking the mark off keeps the row: when it was done decides which side wins in a restore. */
export interface LinkMark {
  /** The link's identity on the Shelf (`Resource.key`). */
  id: string;
  read: 0 | 1;
  at: number;
}

export class TwtdashDB extends Dexie {
  bookmarks!: EntityTable<Bookmark, 'id'>;
  categories!: EntityTable<Category, 'id'>;
  collections!: EntityTable<Collection, 'id'>;
  syncRuns!: EntityTable<SyncRun, 'id'>;
  recall!: EntityTable<RecallCard, 'id'>;
  dismissed!: EntityTable<Dismissed, 'id'>;
  linkMarks!: EntityTable<LinkMark, 'id'>;
  papers!: EntityTable<PaperFacts, 'id'>;
  journal!: EntityTable<JournalPart, 'seq'>;

  constructor() {
    super('twtdash');
    this.version(1).stores({
      bookmarks: 'id, savedAt, createdAt, author.handle, category, *tags, *collections, *sources, *facets, starred, archived, read',
      categories: 'id, order',
      collections: 'id, order, xFolderId',
      syncRuns: 'id, startedAt',
    });
    // v2: `updatedAt` powers incremental live updates; [archived+category] gives index-only counts.
    this.version(2).stores({
      bookmarks: 'id, savedAt, createdAt, updatedAt, author.handle, category, [archived+category], *tags, *collections, *sources, *facets, starred, archived, read',
    });
    // v3: spaced-repetition state for Recall, kept apart from bookmarks so reviews never touch library rows.
    this.version(3).stores({
      recall: 'id, due, state',
    });
    // v4: posts removed here but still saved on X. A new, empty table: no existing row is touched.
    this.version(4).stores({
      dismissed: 'id',
    });
    // v5: links marked read on the Shelf. A new, empty table: no existing row is touched.
    this.version(5).stores({
      linkMarks: 'id',
    });
    // v6: what Crossref and DataCite said about papers. A new, empty table: no existing row is touched.
    this.version(6).stores({
      papers: 'id',
    });
    // v7: large changes on their way to the posts (see ./journal). And two indexes less, which nothing looked anything up in:
    // most of the time it takes to change a post goes into its indexes.
    this.version(7).stores({
      journal: '++seq, op',
      bookmarks: 'id, savedAt, updatedAt, author.handle, category, [archived+category], *tags, *collections, *sources, starred, archived, read',
    });
  }
}

export const db = new TwtdashDB();

export function defaultCategories(): Category[] {
  return DEFAULT_CATEGORIES.map((c, i) => ({
    id: c.id,
    name: c.name,
    emoji: c.emoji,
    color: c.color,
    description: c.description,
    keywords: '',
    builtin: true,
    enabled: true,
    order: i,
  }));
}

/** Seed built-in categories and add any that shipped in a newer version. */
export async function ensureCategories(): Promise<void> {
  const existing = await db.categories.toArray();
  const have = new Set(existing.map((c) => c.id));
  const missing = defaultCategories().filter((c) => !have.has(c.id));
  if (missing.length) await db.categories.bulkAdd(missing);
}

export function uid(prefix = ''): string {
  const rnd = crypto.getRandomValues(new Uint32Array(2));
  return prefix + Date.now().toString(36) + rnd[0]!.toString(36) + rnd[1]!.toString(36).slice(0, 4);
}
