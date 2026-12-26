import { toast } from 'sonner';
import { t } from '@/i18n';

/** Run an export or a copy; when it fails, say so in a plain sentence. */
export async function runExport(job: () => Promise<unknown>): Promise<void> {
  try {
    await job();
  } catch (err) {
    console.error('[twtdash] export failed', err);
    toast.error(t('export.failed'));
  }
}
