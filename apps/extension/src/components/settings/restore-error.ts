import { toast } from 'sonner';
import { t } from '@/i18n/core';
import { DamagedBackupError, type BackupDamage, type ImportResult } from '@/lib/export';
import { fmtNumber } from '@/lib/format';
import { undoButton } from '@/lib/library-ops';
import { navigate } from '@/hooks/route';

/** What was left out of a damaged backup: kinds and counts, links of the posts, and whether the end is missing. */
function skipped(d: BackupDamage): string {
  const parts = [
    d.bookmarks ? t('settings.skippedPosts', { count: d.bookmarks }) : null,
    d.collections ? t('settings.importedCollections', { count: d.collections }) : null,
    d.categories ? t('settings.skippedCategories', { count: d.categories }) : null,
    d.recall ? t('settings.skippedRecall', { count: d.recall }) : null,
    d.dismissed ? t('settings.skippedRemoved', { count: d.dismissed }) : null,
    d.linkMarks ? t('settings.skippedLinkMarks', { count: d.linkMarks }) : null,
  ].filter(Boolean);
  const links = d.links.slice(0, 3).map((l) => l.replace(/^https?:\/\//, ''));
  if (d.links.length > links.length) links.push('…');
  return [parts.length ? t('settings.importSkipped', { what: parts.join(', ') }) : null, links.length ? links.join(', ') : null, d.cut ? t('settings.importCutRest') : null].filter(Boolean).join(' ');
}

async function restoreRest(err: DamagedBackupError) {
  let r: ImportResult;
  try {
    r = await err.restoreReadable();
  } catch (e) {
    return toastRestoreError(e);
  }
  toast.success(t('settings.importedCounts', { added: fmtNumber(r.added), updated: fmtNumber(r.updated) }), { description: [skipped(err.damage), r.joinedNotes ? t('settings.joinedNotes', { count: r.joinedNotes }) : null].filter(Boolean).join(' '), duration: 60_000, action: undoButton(r.undoId) });
  // The empty screens that offer a restore have done their job.
  if (location.hash.startsWith('#/welcome')) navigate('#/home');
}

/**
 * A refused backup: that it was refused, then why. importJson has changed nothing by then. A damaged one
 * can still be restored without the parts that cannot be read.
 */
export function toastRestoreError(err: unknown) {
  const damaged = err instanceof DamagedBackupError ? err : null;
  const why = err instanceof Error && err.message ? err.message : t('common.importFailed');
  toast.error(t('settings.importRefused'), {
    description: damaged?.readable ? `${why} ${t('settings.importReadable', { count: damaged.readable })}` : why,
    // Time to read it and decide.
    duration: damaged ? 60_000 : 10_000,
    ...(damaged ? { action: { label: t('settings.restoreRest'), onClick: () => void restoreRest(damaged) } } : {}),
  });
}
