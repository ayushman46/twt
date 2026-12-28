export type Source = 'bookmark' | 'like';

/** Why a sync stopped or failed (shown to people as words, never as raw text). */
export type SyncReason = 'userStopped' | 'tabClosed' | 'browserClosed' | 'loggedOut' | 'noProfile' | 'rateLimited' | 'loadFailed' | 'couldNotOpen'
  /** X's answers are not in a form twtdash knows. */
  | 'xChanged'
  /** A part of the list went past twtdash. */
  | 'pageMissing'
  /** X opened, and its list never came. */
  | 'noList'
  /** X wants the user to confirm something first. */
  | 'locked'
  /** Something of X's own lay over the list. */
  | 'covered'
  | 'offline'
  /** The extension was updated during the sync. */
  | 'updated';

export interface Author {
  id: string;
  name: string;
  handle: string;
  avatar: string;
  verified: boolean;
  followers?: number;
}

export interface Media {
  type: 'photo' | 'video' | 'gif';
  url: string;
  width?: number;
  height?: number;
  alt?: string;
  videoUrl?: string;
  durationMs?: number;
}

export interface LinkRef {
  url: string;
  display: string;
  domain: string;
}

export interface LinkCard {
  url: string;
  title?: string;
  description?: string;
  image?: string;
  domain?: string;
}

export interface Poll {
  options: { label: string; votes: number }[];
  endsAt?: number;
}

export interface Article {
  title: string;
  preview?: string;
  cover?: string;
}

export interface QuotedTweet {
  id: string;
  url: string;
  text: string;
  createdAt: number;
  author: Author;
  media: Media[];
}

export interface Metrics {
  likes: number;
  retweets: number;
  replies: number;
  quotes: number;
  views: number;
  bookmarks: number;
}

/** A post as parsed from X's GraphQL responses. */
export interface TweetData {
  id: string;
  url: string;
  text: string;
  lang: string;
  createdAt: number;
  author: Author;
  media: Media[];
  links: LinkRef[];
  hashtags: string[];
  mentions: string[];
  card?: LinkCard;
  poll?: Poll;
  quoted?: QuotedTweet;
  article?: Article;
  metrics: Metrics;
  isReply: boolean;
  replyTo?: string;
  conversationId?: string;
  isNote: boolean;
}

export type Facet =
  | 'media'
  | 'image'
  | 'video'
  | 'gif'
  | 'link'
  | 'thread'
  | 'long'
  | 'article'
  | 'poll'
  | 'quote'
  | 'reply';

export type CategorySource = 'rule' | 'author' | 'ai' | 'user';

/** A post saved in the user's twtdash library. */
export interface Bookmark extends TweetData {
  sources: Source[];
  /** Best estimate of when the user saved it (bookmark time when X exposes it). */
  savedAt: number;
  /** `savedAt` only keeps X's order: when the user saved it is not known. Only
   *  set where the times themselves don't show it, on posts that were here before (see lib/saved-time). */
  savedAtGuess?: 1;
  capturedAt: number;
  updatedAt: number;
  /** The user's own last change here or on the device it came from; syncing, AI and restores leave it alone. */
  editedAt?: number;
  /** When the note's text was last changed by the user, and a checksum of that text (see lib/note-time). */
  noteAt?: number;
  noteSum?: number;
  sortIndex?: string;
  category: string;
  categorySource: CategorySource;
  tags: string[];
  summary?: string;
  aiAt?: number;
  collections: string[];
  starred: 0 | 1;
  archived: 0 | 1;
  read: 0 | 1;
  /** Filed as read by the first import, not opened here. Gone once it is opened, or marked by hand. */
  imported?: 1;
  note: string;
  facets: Facet[];
  /** Captured from the page without full data; refreshed on next sync. */
  partial?: boolean;
  /** Un-bookmarked on X but kept here because it has the user's notes, tags, star or collections. */
  removedFromX?: number;
}

export interface Category {
  id: string;
  name: string;
  emoji: string;
  color: string;
  description: string;
  /** Extra user keywords (comma separated) */
  keywords: string;
  builtin: boolean;
  enabled: boolean;
  order: number;
}

export interface Collection {
  id: string;
  name: string;
  /** Legacy: collections made before icons. New ones store `icon` and an empty emoji. */
  emoji: string;
  /** Icon id from components/CollectionGlyph (e.g. "rocket"). */
  icon?: string;
  color: string;
  description?: string;
  /** Linked X bookmark folder id, when imported from X Premium folders. */
  xFolderId?: string;
  /** The folder's name on X, as last seen. `name` follows it until the user picks their own. */
  xFolderName?: string;
  createdAt: number;
  order: number;
}

/** Spaced-repetition state for one saved post (see lib/recall.ts). */
export interface RecallCard {
  /** Bookmark id */
  id: string;
  /** Next time the post should resurface (ms epoch). */
  due: number;
  /** Current interval in days. */
  interval: number;
  /** SM-2 style ease factor. */
  ease: number;
  reps: number;
  lapses: number;
  state: 'new' | 'learning' | 'review' | 'done';
  lastReviewedAt?: number;
  /** Rating given at the last review. */
  lastRating?: 'again' | 'good' | 'mastered' | 'notUseful';
  /** When the post first entered Recall. */
  firstReviewedAt?: number;
  /** Lifetime number of ratings (reps reset on a lapse; this never does). */
  reviews?: number;
  /** Put off with "Read later" and not answered since: it goes before every other review. */
  postponed?: true;
}

export interface SyncRun {
  id: string;
  source: Source;
  mode: 'quick' | 'full';
  startedAt: number;
  finishedAt?: number;
  found: number;
  added: number;
  status: 'done' | 'stopped' | 'error';
  /** Why it stopped or failed. */
  reason?: SyncReason;
  /** Legacy English text from older versions. */
  message?: string;
  /** The run reached the end of the timeline. */
  ended?: boolean;
  /** That end was silence after a page that was not full: X did not say that there is no more. */
  quiet?: boolean;
  /** … and not in the way X's lists usually end: older posts may be missing. */
  doubt?: boolean;
  /** Posts X showed that could not be read. */
  unread?: number;
  /** What a developer needs to know about the run (see ./sync-report): no content of anybody. */
  report?: string;
}
