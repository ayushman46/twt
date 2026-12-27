/** What this page has heard from X's timelines: kept in memory only, and forgotten when consent ends. */
import type { MainMessage } from '@/lib/bridge-protocol';
import type { SyncPage } from '@/lib/sync-frontier';
import type { Source } from '@/lib/types';

/** A timeline page X loaded in this tab. */
export interface LoadedPage extends SyncPage {
  source: Source;
  op: string;
  folderId?: string;
  /** Number of the X account it was read with. */
  account?: string;
  /** Posts left out because the user had removed them from twtdash. */
  skipped?: number;
  /** Posts in it that no earlier page had. */
  fresh: number;
  /** The same answer as an earlier one: nothing in it counts twice. */
  again?: boolean;
  /** Entries of posts that X no longer shows. */
  gone?: number;
}
type Asked = Extract<MainMessage, { kind: 'asked' }> & { at: number };
export type Failure = Extract<MainMessage, { kind: 'failed' }>;

interface Heard {
  /** Everything X loaded, from page load on, so pages that arrive before the run is claimed aren't missed. */
  pages: LoadedPage[];
  /** Timeline requests that failed and haven't been followed by a page of the same timeline. */
  failures: Failure[];
  /** Pages X has asked for that have not come yet. */
  waiting: Asked[];
  /** The posts seen so far, for each list. */
  seen: Map<string, Set<string>>;
  /** What X asked for, by name, for a report. */
  requests: Array<{ op: string; status: number; list?: string; embedded?: boolean }>;
  /** The names of the fields in an answer that could not be read, for a report. */
  shape: string[];
  /** X has locked the account until its owner does something there. */
  locked: boolean;
}

const nothing = (): Heard => ({ pages: [], failures: [], waiting: [], seen: new Map(), requests: [], shape: [], locked: false });
export const heard: Heard = nothing();
export const forgetHeard = () => void Object.assign(heard, nothing());
