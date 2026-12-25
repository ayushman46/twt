import { FlaskConical } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { useT } from '@/i18n';
import { announce } from '@/store/ui';
import { SyncButton } from '../SyncControl';
import { Button } from '../ui/primitives';

/** What an empty library can do about it: sync (the screen's one ink button), or look around with sample posts. */
export function EmptyLibraryActions() {
  const t = useT();
  const [loading, setLoading] = useState(false);
  const explore = async () => {
    setLoading(true);
    try {
      const { loadDemoLibrary } = await import('@/lib/demo');
      const n = await loadDemoLibrary();
      announce(t('welcome.demoLoaded', { count: n })); // the banner on every page says it to the eye
    } catch {
      toast.error(t('wrapped.demoFailed'));
    } finally {
      setLoading(false);
    }
  };
  return (
    <>
      <SyncButton size="md" />
      <Button variant="ghost" size="md" loading={loading} onClick={() => void explore()}>
        {!loading ? <FlaskConical /> : null} {t('welcome.demo')}
      </Button>
    </>
  );
}
