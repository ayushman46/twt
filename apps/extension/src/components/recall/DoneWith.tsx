import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { announce } from '@/store/ui';
import { useT } from '@/i18n';
import { bringBack, doneWithPosts, undoBringBack } from '@/lib/recall';
import type { Bookmark } from '@/lib/types';
import { pushUndo, takeUndo } from '@/lib/undo';
import { postDir, postLang } from '../TweetText';
import { Dialog } from '../ui/overlays';
import { Button } from '../ui/primitives';
import { postLine } from './shared';

/** At first; "Show all" gives the rest. */
const FEW = 50;

/** Every post marked "Done with it", the latest first, and a way back into Recall for each. */
export function DoneWith({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('recall.groupDone')} description={t('recall.doneWithDesc')}>
      <List />
    </Dialog>
  );
}

/** A part of its own: it begins anew each time the dialog opens. */
function List() {
  const t = useT();
  /** As it was when the list was opened: a post brought back keeps its row, so nothing moves and the button under the finger is its Undo. */
  const [posts, setPosts] = useState<Bookmark[]>([]);
  const [all, setAll] = useState(false);
  /** Posts brought back since, each with its Undo. */
  const [back, setBack] = useState<ReadonlyMap<string, () => Promise<void | 0>>>(new Map());
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    doneWithPosts().then(
      (p) => alive && setPosts(p),
      (err) => {
        console.error('[twtdash] done with failed', err);
        if (alive) setFailed(true);
      },
    );
    return () => {
      alive = false;
    };
  }, []);
  const shown = all ? posts : posts.slice(0, FEW);

  const toggle = async (b: Bookmark) => {
    const undo = back.get(b.id);
    try {
      if (undo !== undefined) {
        if ((await undo()) === 0) return toast(t('ops.nothingToUndo'));
        return announce(t('recall.srUndid', { rating: t('recall.bringBack') }));
      }
      const before = await bringBack(b.id);
      if (!before) return;
      const label = t('recall.broughtBack');
      const run = async () => {
        const ok = await undoBringBack(before);
        setBack((m) => new Map([...m].filter(([id]) => id !== b.id)));
        return ok ? undefined : 0;
      };
      const entry = pushUndo({ label, ids: [b.id], run });
      // Its own way back: the shared list keeps only the latest thirty.
      setBack((m) =>
        new Map(m).set(b.id, () => {
          takeUndo(entry.id);
          return run();
        }),
      );
      announce(label);
    } catch (err) {
      console.error('[twtdash] bring back failed', err);
      toast.error(t(undo !== undefined ? 'recall.undoFailed' : 'recall.bringBackFailed'));
    }
  };

  if (failed)
    return (
      <p role="alert" className="text-[13px] leading-5 text-fg-2">
        {t('recall.doneListFailed')}
      </p>
    );
  return (
    <>
      <ul aria-label={t('recall.groupDone')} className="-mx-2 min-h-11">
        {shown.map((b) => {
          const is = back.has(b.id);
          const line = postLine(b);
          return (
            <li key={b.id} className="flex min-h-11 items-center gap-3 rounded-lg px-2 py-1">
              <span className="min-w-0 flex-1">
                <span lang={postLang(b.lang)} dir={postDir(b.lang)} className="block truncate text-[14px] leading-5 text-fg">
                  {line}
                </span>
                <span className="block truncate text-[12px] leading-4 text-muted">{is ? t('recall.broughtBack') : b.author.name || `@${b.author.handle}`}</span>
              </span>
              <Button size="sm" variant={is ? 'ghost' : undefined} className="shrink-0 max-sm:h-11" aria-label={is ? `${t('common.undo')}: ${line.slice(0, 60)}` : t('recall.bringBackPost', { post: line.slice(0, 60) })} onClick={() => void toggle(b)}>
                {is ? t('common.undo') : t('recall.bringBack')}
              </Button>
            </li>
          );
        })}
      </ul>
      {posts.length > shown.length ? (
        <Button size="sm" variant="ghost" className="mt-1 -ml-1 text-muted" onClick={() => setAll(true)}>
          {t('ask.showAll', { count: posts.length })}
        </Button>
      ) : null}
    </>
  );
}
