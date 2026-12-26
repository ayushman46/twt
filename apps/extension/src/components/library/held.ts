/**
 * Posts that were unread when you opened them stay in Unread while you are there. Reading one would otherwise
 * take it out of the list under your hands: no position, no Next, and J and K start again somewhere else.
 *
 * Only the reader marking a post as read on its own holds it. Reading it by hand (R, a button), archiving or
 * removing it takes it out at once, as asked.
 */
import type { Bookmark } from '@/lib/types';

/** The reader marks a post as read 900ms after it opened (DetailPanel). Sooner than this, somebody pressed a button. */
const BY_ITSELF_MS = 880;
/** A post left that moment is still being written. */
const LATE_MS = 3000;
const NONE: ReadonlySet<string> = new Set();

interface Visit {
  id: string;
  from: number;
  to?: number;
  unread: boolean;
  /** It can still turn read by itself: that happens once per visit. */
  waiting: boolean;
}

export class HeldPosts {
  private key = '';
  private held: ReadonlySet<string> = NONE;
  private visits: Visit[] = [];

  /**
   * The posts to go on listing. Call it whenever the list is worked out: `key` names the list (another one starts
   * empty; null: this list does not lose posts by reading them) and `openId` is the post in the reader.
   */
  settle(byId: ReadonlyMap<string, Pick<Bookmark, 'read'>>, key: string | null, openId: string | null, now = Date.now()): ReadonlySet<string> {
    if (key === null) {
      this.clear();
      this.visits = [];
      return this.held;
    }
    if (key !== this.key) {
      this.clear();
      this.key = key;
    }
    const last = this.visits.at(-1);
    if (last && last.to === undefined && last.id !== openId) last.to = now;
    if (openId && (last?.id !== openId || last.to !== undefined)) {
      const b = byId.get(openId);
      if (b) this.visits.push({ id: openId, from: now, unread: !b.read, waiting: !b.read });
    }
    this.visits = this.visits.filter((v) => v.to === undefined || now - v.to < LATE_MS);

    const next = new Set(this.held);
    for (const id of this.held) {
      const b = byId.get(id);
      // Unread again: it is listed for what it is, and reading it once more is a decision. One that is gone may come back with Undo.
      if (b && !b.read) next.delete(id);
    }
    for (const v of this.visits) {
      const b = byId.get(v.id);
      if (!b) continue;
      if (v.unread && b.read) {
        if (v.waiting && (v.to ?? now) - v.from >= BY_ITSELF_MS) next.add(v.id);
        v.waiting = false;
      }
      v.unread = !b.read;
    }
    if (next.size !== this.held.size || [...next].some((id) => !this.held.has(id))) this.held = next;
    return this.held;
  }

  /** These posts are about to be marked as read by hand: they leave. */
  byHand(ids: Iterable<string>) {
    const set = new Set(ids);
    for (const v of this.visits) if (set.has(v.id)) v.waiting = false;
  }

  /** Everything read leaves the list ("Mark all as read"). */
  clear() {
    if (this.held.size) this.held = NONE;
  }
}
