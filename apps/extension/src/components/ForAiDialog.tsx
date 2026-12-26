import { Check, ClipboardCopy, FileText } from 'lucide-react';
import { useId } from 'react';
import { useT } from '@/i18n';
import { numberFormat } from '@/i18n/core';
import { LARGE_FILE } from '@/lib/for-ai';
import type { Bookmark } from '@/lib/types';
import { closeForAi, copyForAi, openForAi, retryForAi, saveForAi, setForAiOwn, useForAi } from '@/store/for-ai';
import { Dialog, MenuItem } from './ui/overlays';
import { Button, cn } from './ui/primitives';

/** Menu rows a finger can hit, as in the post's own menu. */
const ROW = 'pointer-coarse:h-11';

/** "Copy for an AI app" and "Save a file for an AI app…", for a menu that exports posts. */
export function ForAiMenuItems({ posts, icons }: { posts: readonly Bookmark[]; icons?: boolean }) {
  const t = useT();
  return (
    <>
      <MenuItem className={ROW} disabled={!posts.length} onSelect={() => void copyForAi(posts)}>
        {icons ? <ClipboardCopy /> : null} {t('forAi.copy')}
      </MenuItem>
      <MenuItem className={ROW} disabled={!posts.length} onSelect={() => void openForAi(posts)}>
        {icons ? <FileText /> : null} {t('forAi.save')}
      </MenuItem>
    </>
  );
}

/** 151,900 bytes → "151.9 kB" */
function sizeText(bytes: number): string {
  const mb = bytes >= 999_950;
  return numberFormat({ style: 'unit', unit: mb ? 'megabyte' : 'kilobyte', maximumFractionDigits: 1 }).format(bytes / (mb ? 1e6 : 1e3));
}

/** Says what goes into the file and who gets it, before it is saved. Rendered once, by the dashboard shell. */
export function ForAiDialog() {
  const t = useT();
  const { open, own, phase, done, total, file } = useForAi();
  const ownId = useId();
  const labelId = useId();
  const hintId = useId();
  const statusId = useId();
  const failed = phase === 'failed';
  const canSave = phase === 'ready' && !!file?.included;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && closeForAi()}
      title={t('forAi.title')}
      description={t('forAi.desc')}
      footer={
        <>
          <Button variant="ghost" className="ml-auto" onClick={closeForAi}>
            {t('common.cancel')}
          </Button>
          {/* aria-disabled, not disabled: it comes back by itself, and must not drop the focus meanwhile. */}
          <Button variant="primary" aria-disabled={!failed && !canSave} aria-describedby={statusId} className={cn(!failed && !canSave && 'opacity-50')} onClick={failed ? () => void retryForAi() : saveForAi}>
            {failed ? t('app.screenErrorRetry') : t('forAi.saveFile')}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-[13px] leading-5 text-fg-2">
        <label htmlFor={ownId} className="flex cursor-pointer items-start gap-3 rounded-lg bg-tile px-3 py-3">
          <span className="relative mt-0.5 grid size-4 shrink-0 place-items-center">
            <input
              data-autofocus
              id={ownId}
              type="checkbox"
              checked={own}
              // The label around it has the hint in it too: that is a description, not part of the name.
              aria-labelledby={labelId}
              aria-describedby={hintId}
              onChange={(e) => void setForAiOwn(e.target.checked)}
              className="peer absolute inset-0 m-0 size-4 cursor-pointer appearance-none rounded-[4px] border border-line-strong bg-panel transition-colors checked:border-transparent checked:bg-accent-fill forced-colors:appearance-auto"
            />
            <Check aria-hidden strokeWidth={2.5} className="pointer-events-none relative size-3 text-accent-fill-fg opacity-0 peer-checked:opacity-100 forced-colors:hidden" />
          </span>
          <span className="min-w-0">
            <span id={labelId} className="block font-medium text-fg">
              {t('forAi.own')}
            </span>
            <span id={hintId} className="block text-muted">
              {t('forAi.ownHint')}
            </span>
          </span>
        </label>
        <div>
          {/* Read out once when it starts and once when it is done; the running count is only for the eye. */}
          <p id={statusId} role={failed ? 'alert' : 'status'} className={cn('font-medium tabular-nums', failed ? 'text-bad' : 'text-fg')}>
            {failed ? t('export.failed') : file ? t('forAi.size', { count: file.included, size: sizeText(file.bytes) }) : t('forAi.preparing')}
            {file && file.included < file.total ? <span className="block font-normal text-fg-2">{t('forAi.part', { count: file.included, total: file.total })}</span> : null}
            {file?.archived ? <span className="block font-normal text-fg-2">{t('common.includesArchived', { count: file.archived })}</span> : null}
          </p>
          {phase === 'preparing' && done ? (
            <p aria-hidden className="text-muted tabular-nums">
              {t('forAi.progress', { done, total })}
            </p>
          ) : null}
          {file && file.bytes > LARGE_FILE ? <p className="mt-1 text-fg-2">{t('forAi.large')}</p> : null}
        </div>
        <p>{t('forAi.whoGets')}</p>
        <p>{t('forAi.careful')}</p>
      </div>
    </Dialog>
  );
}
