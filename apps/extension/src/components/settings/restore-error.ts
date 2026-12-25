import { toast } from 'sonner';
import { t } from '@/i18n/core';

/** A refused backup: that it was refused, then why. importJson has changed nothing by then. */
export function toastRestoreError(err: unknown) {
  toast.error(t('settings.importRefused'), { description: err instanceof Error && err.message ? err.message : t('common.importFailed'), duration: 10_000 });
}
