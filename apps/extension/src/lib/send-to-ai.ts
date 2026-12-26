import { toast } from 'sonner';
import { t } from '@/i18n';
import { useUi } from '@/store/ui';
import type { Bookmark } from './types';

/**
 * A person asked for these posts to be sorted by AI. Nothing is sent yet: SendToAiDialog says how many go and to whom.
 * `force`: also posts the AI has sorted before.
 */
export function askToSort(posts: Pick<Bookmark, 'id' | 'partial'>[], force = true) {
  const ui = useUi.getState();
  if (ui.ai.running) return void toast(t('app.aiBusy'));
  // Posts that are not fully here are never sent (lib/ai.ts): they do not count.
  const ids = posts.filter((b) => !b.partial).map((b) => b.id);
  if (!ids.length) return void toast(t('app.aiNotReady'));
  ui.setSending({ ids, force });
}

/** The answer was yes. Called inside the click: the browser may still have to ask for access. */
export function sendAsked(send: (ids: string[], force: boolean) => void) {
  const { sending, ai } = useUi.getState();
  if (!sending) return;
  // Automatic sorting may have started while the dialog was open.
  if (ai.running) return void toast(t('app.aiBusy'));
  send(sending.ids, sending.force);
}
