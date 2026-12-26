/**
 * "Read" for the links on the Shelf. It belongs to the link, not to the posts that shared it: a post counts as read once
 * it was opened, which says nothing about the article behind it. Only the person marks a link; opening one does not.
 */
import { toast } from 'sonner';
import { t } from '@/i18n/core';
import { db, type LinkMark } from './db';
import { inOrder, record } from './library-ops';

/** Later than what is there, also when a clock was set back: in a restore the later mark wins. */
const after = (row: LinkMark | undefined) => Math.max(Date.now(), (row?.at ?? 0) + 1);

/** Marks these links and returns the rows that really changed. */
export function markLinks(keys: readonly string[], read: 0 | 1): Promise<LinkMark[]> {
  return db.transaction('rw', db.linkMarks, async () => {
    const ids = [...new Set(keys)];
    const rows = await db.linkMarks.bulkGet(ids);
    const next = ids.flatMap((id, i) => ((rows[i]?.read ?? 0) === read ? [] : [{ id, read, at: after(rows[i]) }]));
    await db.linkMarks.bulkPut(next);
    return next;
  });
}

/** Takes back what `markLinks` returned, except where something else marked the link since. */
export function unmarkLinks(done: readonly LinkMark[]): Promise<number> {
  return db.transaction('rw', db.linkMarks, async () => {
    const rows = await db.linkMarks.bulkGet(done.map((m) => m.id));
    const next = done.flatMap((m, i): LinkMark[] => (rows[i]?.at === m.at && rows[i].read === m.read ? [{ id: m.id, read: m.read ? 0 : 1, at: after(rows[i]) }] : []));
    await db.linkMarks.bulkPut(next);
    return next.length;
  });
}

export const readKeys = async (): Promise<ReadonlySet<string>> => new Set((await db.linkMarks.toArray()).filter((m) => m.read).map((m) => m.id));

/** As the person does it, with Undo by Z or Ctrl+Z. `gone`: the links leave the list, so a toast says where they went. */
export function readLinks(keys: readonly string[], read: boolean, { gone = false, onUndone }: { gone?: boolean; onUndone?: (keys: string[]) => void } = {}): Promise<void> {
  return inOrder(async () => {
    let done: LinkMark[];
    try {
      done = await markLinks(keys, read ? 1 : 0);
    } catch (err) {
      console.error('[twtdash] links not marked', err);
      toast.error(t('ops.changeFailed'));
      return;
    }
    if (!done.length) return;
    const run = async () => {
      const n = await unmarkLinks(done);
      if (n) onUndone?.(done.map((m) => m.id));
      return n;
    };
    record(t(read ? 'shelf.linksRead' : 'shelf.linksUnread', { count: done.length }), [], run, { toast: gone || done.length > 1 });
  });
}
