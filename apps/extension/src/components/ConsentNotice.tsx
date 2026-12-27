import { useMemo } from 'react';
import { useT } from '@/i18n';
import { HAS_AI } from '@/lib/build';
import { consentPutOffItem, giveConsent } from '@/lib/consent';
import { DEMO_PREFIX } from '@/lib/demo';
import { requestXAccess } from '@/lib/x-access';
import { useSettings } from '@/hooks/data';
import { useLibrary } from '@/hooks/library';
import { navigate, useRoute } from '@/hooks/route';
import { useNeedsConsent, useSyncSnapshot } from '@/hooks/sync';
import { TEXT_LINK } from './home/styles';
import { startSync } from './SyncControl';
import { Button } from './ui/primitives';

/**
 * What twtdash reads on X and where it goes: what pressing the button named in it agrees to. Saving likes may still be on from
 * before (an update, "Delete everything" without the settings, a backup): agreeing starts that again too, so the text says so.
 */
export function useConsentText(): string {
  const t = useT();
  const [{ captureLikes }] = useSettings();
  const key = HAS_AI ? (captureLikes ? 'consent.textLikes' : 'consent.text') : captureLikes ? 'consent.textLikesNoAi' : 'consent.textNoAi';
  return t(key, { button: t('welcome.sync') });
}

/** The button under that text: agree, and start. */
export async function agreeAndSync() {
  // Before anything else is waited for: Firefox forgets the click then.
  await requestXAccess();
  await giveConsent();
  await startSync('bookmark', 'quick', true);
}

/**
 * For a library from before twtdash asked: nothing new is saved until its owner has read this once and agreed.
 * Not on the welcome screen, which says the same, and not for sample posts alone. Home has the text and the button that
 * agrees, side by side; the other pages one line that leads there.
 */
export function ConsentNotice() {
  const t = useT();
  const text = useConsentText();
  const needed = useNeedsConsent();
  const { consentPutOff } = useSyncSnapshot();
  const { page } = useRoute();
  const { bookmarks } = useLibrary();
  const own = useMemo(() => bookmarks.some((b) => !b.id.startsWith(DEMO_PREFIX)), [bookmarks]);
  if (!needed || consentPutOff || !own || page === 'welcome') return null;
  const notNow = () => void consentPutOffItem.setValue(true);
  if (page !== 'home') {
    return (
      <p data-consent-notice className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-1 py-1 text-[13px] leading-5 text-muted">
        <span className="text-fg-2">{t('consent.title')}</span>
        <button type="button" className={TEXT_LINK} onClick={() => navigate('#/home')}>
          {t('consent.read')}
        </button>
        <button type="button" className={TEXT_LINK} onClick={notNow}>
          {t('consent.notNow')}
        </button>
      </p>
    );
  }
  return (
    <section data-consent-notice aria-labelledby="consent-title" className="my-2 rounded-xl bg-tile p-4">
      <h2 id="consent-title" className="text-[13px] leading-5 font-medium text-fg">
        {t('consent.title')}
      </h2>
      <p id="consent-text" className="mt-1 max-w-[78ch] whitespace-pre-line text-[13px] leading-5 text-pretty text-fg-2">
        {text}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" variant="primary" aria-describedby="consent-text" onClick={() => void agreeAndSync()}>
          {t('welcome.sync')}
        </Button>
        <Button size="sm" variant="ghost" onClick={notNow}>
          {t('consent.notNow')}
        </Button>
      </div>
    </section>
  );
}
