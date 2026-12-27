import { useEffect } from 'react';
import { useT } from '@/i18n';
import { HAS_PRO } from '@/lib/build';
import { sendAsked } from '@/lib/send-to-ai';
import { useSettings } from '@/hooks/data';
import { useUi } from '@/store/ui';
import { ConfirmDialog } from './settings/parts';

/** Before posts go to an AI service: how many, to whom, and a yes. Opened by `askToSort`. */
export function SendToAiDialog({ onSend }: { onSend: (ids: string[], force: boolean) => void }) {
  const t = useT();
  const [settings, , loaded] = useSettings();
  const sending = useUi((s) => s.sending);
  const setSending = useUi((s) => s.setSending);
  // Left with Back while it was open: it must not come up again with the next visit.
  useEffect(() => () => setSending(null), [setSending]);
  if (!sending || !loaded) return null;
  const count = sending.ids.length;
  const who = HAS_PRO && settings.ai.provider === 'pro' ? t('settings.whoPro') : 'NVIDIA';
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && setSending(null)}
      title={t('app.aiScopeTitle', { count })}
      body={`${t('settings.rerunSends', { count, who })} ${t('settings.rerunBody')} ${t('app.aiNoUndo')}`}
      confirmLabel={t('app.aiScopeAll', { count })}
      onConfirm={() => sendAsked(onSend)}
    />
  );
}
