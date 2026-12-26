import { AI_MODELS } from '@twtdash/shared';
import { useState, type ReactNode } from 'react';
import { useT } from '@/i18n';
import { useLibrary } from '@/hooks/library';
import { navigate } from '@/hooks/route';
import { aiReady } from '@/lib/ai-config';
import { HAS_AI, HAS_PRO } from '@/lib/build';
import type { SavedAnswer, Suggestion } from '@/lib/ask';
import { fmtShortDate } from '@/lib/format';
import type { Settings } from '@/lib/storage';
import { Button } from '../ui/primitives';

const ROW = '-mx-3 flex min-h-10 w-[calc(100%+24px)] items-baseline gap-4 rounded-lg px-3 py-2 text-left text-[15px] leading-[23px] text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active';

/** A way on, inside a line of quiet text. */
export const TEXT_LINK =
  'rounded font-medium text-fg-2 underline decoration-line-strong underline-offset-[3px] transition-colors duration-150 hover:text-fg hover:decoration-current';

function SearchedHere(_: { settings: Settings }) {
  const t = useT();
  return <p className="text-[13px] leading-5 text-muted">{t('ask.searchedHere')}</p>;
}

function WhoAnswers({ settings }: { settings: Settings }) {
  const t = useT();
  const ready = aiReady(settings);
  const pro = HAS_PRO && settings.ai.provider === 'pro';
  const model = AI_MODELS.find((m) => m.id === settings.ai.model)?.label ?? settings.ai.model;
  return (
    <p className="text-[13px] leading-5 text-muted">
      {ready ? `${pro ? t('ask.sentPro') : t('ask.sentNvidiaModel', { model })} ${t('ask.neverSent')}` : t('ask.searchedHere')}{' '}
      {ready ? null : (
        <button type="button" onClick={() => navigate('#/settings/ai')} className={TEXT_LINK}>
          {t('ask.turnOnAi')}
        </button>
      )}
    </p>
  );
}

/** What leaves this browser, and who answers. Said before the first question, not in a policy. */
export const PrivacyLine = HAS_AI ? WhoAnswers : SearchedHere;

function List({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="mt-8">
      <div className="flex min-h-7 items-center justify-between">
        <h3 className="text-[13px] font-medium text-muted">{title}</h3>
        {action}
      </div>
      <ul className="mt-1">{children}</ul>
    </section>
  );
}

/** Before the first question: the field in the middle of the page, a few ways in, and what you asked before. */
export function Start({ composer, settings, suggestions, recent, onPick, onRestore, onClear }: { composer: ReactNode; settings: Settings; suggestions: Suggestion[]; recent: SavedAnswer[]; onPick: (q: string) => void; onRestore: (s: SavedAnswer) => void; onClear: () => void }) {
  const t = useT();
  const lib = useLibrary();
  const [all, setAll] = useState(false);
  const shown = all ? recent : recent.slice(0, 4);
  return (
    <div className="my-auto py-8 sm:pb-[12vh]">
      <h2 className="text-page text-balance text-fg">{t('ask.startTitle', { count: lib.counts.total })}</h2>
      {/* The library's own count leaves archived posts out. */}
      {lib.counts.archived ? <p className="mt-1 text-[13px] leading-5 text-muted">{t('common.includesArchived', { count: lib.counts.archived })}</p> : null}
      <p className="mt-2 text-[15px] leading-[23px] text-muted">{HAS_AI && aiReady(settings) ? t('ask.startBody') : t('ask.startBodyLocal')}</p>
      <div className="mt-6">{composer}</div>
      <div className="mt-3">
        <PrivacyLine settings={settings} />
      </div>

      {recent.length ? (
        <List
          title={t('ask.recent')}
          action={
            <Button size="xs" variant="ghost" className="-mr-2.5 text-muted" onClick={onClear}>
              {t('ask.clear')}
            </Button>
          }
        >
          {shown.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => onRestore(s)} className={ROW}>
                <span dir="auto" className="min-w-0 flex-1 truncate">
                  {s.question}
                </span>
                <span className="shrink-0 text-[12px] text-muted tabular-nums">{fmtShortDate(s.at)}</span>
              </button>
            </li>
          ))}
          {recent.length > 4 ? (
            <li>
              <Button size="xs" variant="ghost" className="-ml-2.5 text-muted" onClick={() => setAll((v) => !v)}>
                {all ? t('sidebar.showFewer') : t('ask.showAll', { count: recent.length })}
              </Button>
            </li>
          ) : null}
        </List>
      ) : null}

      {suggestions.length ? (
        <List title={t('ask.tryAsking')}>
          {suggestions.slice(0, recent.length ? 3 : 5).map((s) => (
            <li key={s.text}>
              <button type="button" onClick={() => onPick(s.text)} className={ROW}>
                <span dir="auto" lang={s.lang === 'hi' ? 'hi' : s.lang === 'hinglish' ? 'hi-Latn' : 'en'} className="min-w-0 flex-1">
                  {s.text}
                </span>
              </button>
            </li>
          ))}
        </List>
      ) : null}
    </div>
  );
}
