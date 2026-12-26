import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { HAS_PRO } from '@/lib/build';
import { useT } from '@/i18n';
import { AI_SCOPE_KEY, aiReady, aiScope, chooseAiScope, noteAiProvider, requestAiAccess, type AiScope } from '@/lib/ai-config';
import { isSyncActive, type AiProvider, type Settings } from '@/lib/storage';
import { useSyncState } from '@/hooks/data';
import { useLibrary } from '@/hooks/library';
import { Dialog } from './ui/overlays';
import { Button } from './ui/primitives';

export interface AiScopeState {
  /** What automatic sorting may send; undefined until the person has said. */
  choice?: AiScope['choice'];
  /** How many posts to ask about now; null when there is nothing to ask. */
  waiting: number | null;
  choose: (choice: AiScope['choice']) => void;
}

/** Turning AI on doesn't mean "send everything I ever saved": that is asked once, for each way of using AI. */
export function useAiScope(settings: Settings, loaded: boolean): AiScopeState {
  const lib = useLibrary();
  const syncing = isSyncActive(useSyncState());
  const { provider, autoRun } = settings.ai;
  const [scope, setScope] = useState(aiScope);
  const counted = !lib.loading && !lib.partial;

  useEffect(() => {
    if (!loaded || (provider !== 'off' && !counted)) return;
    noteAiProvider(settings, lib.bookmarks.some((b) => b.aiAt));
    setScope(aiScope());
  }, [loaded, provider, counted]); // eslint-disable-line react-hooks/exhaustive-deps

  // Answered in another tab.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === AI_SCOPE_KEY && setScope(aiScope());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const choose = useCallback(
    (choice: AiScope['choice']) => {
      chooseAiScope(provider, choice);
      setScope(aiScope());
    },
    [provider],
  );

  const choice = scope.for === provider ? scope.choice : undefined;
  // During a sync the number would still be growing: ask when it is done. Nothing is sent before.
  const open = loaded && counted && !syncing && autoRun && aiReady(settings) && scope.for === provider && !choice && lib.bookmarks.length > 0;
  const waiting = useMemo(() => (open ? lib.bookmarks.reduce((n, b) => (b.aiAt || b.partial ? n : n + 1), 0) : null), [open, lib.bookmarks]);
  // Nothing older is waiting, so there is nothing to ask.
  useEffect(() => {
    if (waiting === 0) choose('new');
  }, [waiting, choose]);

  return { choice, waiting: waiting || null, choose };
}

/** Closing it is no answer: nothing is sent on its own, and it asks again the next time twtdash is opened. */
export function AiScopeDialog({ scope, provider }: { scope: AiScopeState; provider: AiProvider }) {
  const t = useT();
  const [closedFor, setClosedFor] = useState<AiProvider | null>(null);
  // Turned off and on again: that is a new question.
  useEffect(() => setClosedFor(null), [provider]);
  const count = scope.waiting ?? 0;
  const all = async () => {
    // Usually granted already. After an update from 1.2.2 it may not be, and then nothing would be sent.
    if (await requestAiAccess(provider)) scope.choose('all');
    else toast.error(t(HAS_PRO && provider === 'pro' ? 'ask.error.consent' : 'ask.error.permission'));
  };
  const who = HAS_PRO && provider === 'pro' ? t('settings.whoPro') : 'NVIDIA';
  return (
    <Dialog
      open={!!count && closedFor !== provider}
      onOpenChange={(open) => !open && setClosedFor(provider)}
      title={t('app.aiScopeTitle', { count })}
      description={t('app.aiScopeBody', { count, who })}
      className="max-w-md"
      footer={
        <>
          <Button variant="outline" className="max-sm:w-full sm:ml-auto" onClick={() => scope.choose('new')}>
            {t('app.aiScopeNew')}
          </Button>
          <Button variant="primary" className="max-sm:w-full" onClick={() => void all()}>
            {t('app.aiScopeAll', { count })}
          </Button>
        </>
      }
    >
      <p className="text-[13px] leading-5 text-muted">{t('app.aiScopeNote')}</p>
    </Dialog>
  );
}
