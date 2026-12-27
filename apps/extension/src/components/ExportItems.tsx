import { ClipboardCopy } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { copyAsList, hasNotes } from '@/lib/copy-list';
import { exportCsv, exportJson, exportMarkdown, exportObsidian, type ExportContext } from '@/lib/export';
import type { Bookmark } from '@/lib/types';
import { copyForAi } from '@/store/for-ai';
import { ForAiMenuItems } from './ForAiDialog';
import { exportLabels, runExport } from './run-export';
import { MenuItem, MenuSeparator, MenuSub, MenuSubContent, MenuSubTrigger, MenuSwitchItem } from './ui/overlays';

/** Menu rows a finger can hit, as in the post's own menu. */
const ROW = 'pointer-coarse:h-11';

/** "Include my notes": a switch, there only when there are any, and off every time the menu opens. It stays open, so that the rows below say what they do now. */
function NotesItem({ on, set }: { on: boolean; set: (on: boolean) => void }) {
  const t = useT();
  return (
    <MenuSwitchItem className={ROW} checked={on} onCheckedChange={(v) => set(v === true)} onSelect={(e) => e.preventDefault()}>
      {t('export.includeNotes')}
    </MenuSwitchItem>
  );
}

/**
 * Everything a menu offers to take posts out of twtdash, for the posts of a view or a selection, in the order given.
 * They may be meant for someone else: whether the notes go along is a choice, and every row says what it holds.
 */
export function ExportItems({ posts, context, disabled }: { posts: readonly Bookmark[]; context?: ExportContext; disabled?: boolean }) {
  useT();
  const [notes, setNotes] = useState(false);
  const noted = useMemo(() => hasNotes(posts), [posts]);
  const names = exportLabels(noted, notes);
  const list = [...posts];
  const ctx = { ...context, notes };
  return (
    <>
      {noted && !disabled ? <NotesItem on={notes} set={setNotes} /> : null}
      <MenuItem className={ROW} disabled={disabled} onSelect={() => void runExport(() => copyAsList(list, { notes }))}>
        {names.list}
      </MenuItem>
      <MenuItem className={ROW} disabled={disabled} onSelect={() => void runExport(() => exportMarkdown(list, ctx))}>
        {names.md}
      </MenuItem>
      <MenuItem className={ROW} disabled={disabled} onSelect={() => void runExport(() => exportCsv(list, ctx))}>
        {names.csv}
      </MenuItem>
      <MenuItem className={ROW} disabled={disabled} onSelect={() => void runExport(() => exportObsidian(list, ctx))}>
        {names.obsidian}
      </MenuItem>
      <MenuItem className={ROW} disabled={disabled} onSelect={() => void runExport(() => exportJson(list, ctx))}>
        {names.json}
      </MenuItem>
      <MenuSeparator />
      <ForAiMenuItems posts={disabled ? [] : posts} />
    </>
  );
}

/** "Copy post" in a post's own menu: for a person to read, or for an AI app. */
export function CopyPostItems({ b }: { b: Bookmark }) {
  const t = useT();
  const [notes, setNotes] = useState(false);
  return (
    <MenuSub onOpenChange={() => setNotes(false)}>
      <MenuSubTrigger className={ROW}>
        <ClipboardCopy /> {t('copyList.post')}
      </MenuSubTrigger>
      <MenuSubContent className="w-max max-w-72 min-w-56">
        {b.note.trim() ? <NotesItem on={notes} set={setNotes} /> : null}
        <MenuItem className={ROW} onSelect={() => void runExport(() => copyAsList([b], { notes }))}>
          {t(notes ? 'copyList.oneWithNote' : 'copyList.one')}
        </MenuItem>
        <MenuItem className={ROW} onSelect={() => void copyForAi([b])}>
          {t('forAi.copy')}
        </MenuItem>
      </MenuSubContent>
    </MenuSub>
  );
}
