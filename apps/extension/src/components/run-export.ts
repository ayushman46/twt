import { toast } from 'sonner';
import { t } from '@/i18n';

/** The names of the exports of some posts. Files may be passed on: when the posts have private notes, the names say whether those go along. */
export function exportLabels(noted: boolean, include: boolean) {
  const notes = noted && include;
  return {
    list: t(notes ? 'copyList.copyWithNotes' : 'copyList.copy'),
    md: t(notes ? 'export.mdWithNotes' : 'common.exportMd'),
    csv: t(notes ? 'export.csvWithNotes' : 'common.exportCsv'),
    obsidian: t(notes ? 'export.obsidianWithNotes' : 'export.obsidian'),
    // A backup that leaves something out always says so.
    json: t(notes ? 'export.jsonWithNotes' : noted ? 'export.jsonWithoutNotes' : 'common.exportJson'),
  };
}

/** Run an export or a copy; when it fails, say so in a plain sentence. */
export async function runExport(job: () => Promise<unknown>): Promise<void> {
  try {
    await job();
  } catch (err) {
    console.error('[twtdash] export failed', err);
    toast.error(t('export.failed'));
  }
}
