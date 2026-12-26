import { toast } from 'sonner';
import { t } from '@/i18n';
import type { Bookmark } from '@/lib/types';

/** The names of the exports of these posts. Files may be passed on: when private notes go along, the name says so. */
export function exportLabels(posts: Pick<Bookmark, 'note'>[]) {
  const notes = posts.some((b) => b.note.trim());
  return {
    notion: t(notes ? 'export.copyNotionWithNotes' : 'export.copyNotion'),
    md: t(notes ? 'export.mdWithNotes' : 'common.exportMd'),
    csv: t(notes ? 'export.csvWithNotes' : 'common.exportCsv'),
    obsidian: t(notes ? 'export.obsidianWithNotes' : 'export.obsidian'),
    json: t(notes ? 'export.jsonWithNotes' : 'common.exportJson'),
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
