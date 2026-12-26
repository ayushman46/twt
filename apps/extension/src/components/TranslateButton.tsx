import { TRANSLATE_LANGUAGES, type TranslateLanguageCode } from '@twtdash/shared';
import { Check, ChevronDown, Copy, Languages, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { aiReady, AiError } from '@/lib/ai-config';
import { HAS_PRO } from '@/lib/build';
import {
  AskError,
  browserLanguage,
  defaultTranslateTarget,
  ensureNvidiaAccess,
  getCachedTranslation,
  postLanguage,
  setCachedTranslation,
  translateText,
  translationKey,
} from '@/lib/ask';
import { proPrice } from '@/lib/pricing';
import { getLocale, rich, useT } from '@/i18n';
import { useSettings } from '@/hooks/data';
import { navigate } from '@/hooks/route';
import { announce } from '@/store/ui';
import { Menu, MenuContent, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuTrigger, Popover, PopoverAnchor, PopoverContent, Tip } from './ui/overlays';
import { Button, cn } from './ui/primitives';

const STORAGE_KEY = 'twtdash:translate-lang';

function remembered(): TranslateLanguageCode | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return TRANSLATE_LANGUAGES.some((l) => l.code === v) ? (v as TranslateLanguageCode) : null;
  } catch {
    return null;
  }
}

function remember(code: TranslateLanguageCode) {
  try {
    localStorage.setItem(STORAGE_KEY, code);
  } catch {
    /* ignore */
  }
}

const langOf = (code: TranslateLanguageCode) => TRANSLATE_LANGUAGES.find((l) => l.code === code)!;

/**
 * The reader's language: the one they chose for twtdash itself, else the
 * browser's. Someone using twtdash in Hindi gets "Translate to हिन्दी" first.
 */
function readerLanguage(): TranslateLanguageCode | null {
  const ui = getLocale();
  return ui !== 'en' && TRANSLATE_LANGUAGES.some((l) => l.code === ui) ? (ui as TranslateLanguageCode) : browserLanguage();
}

type State = { status: 'idle' } | { status: 'loading'; target: TranslateLanguageCode } | { status: 'done'; target: TranslateLanguageCode; text: string };

/**
 * Written in a language the app is not set to? Then Translate stands above the words. Someone who uses twtdash in Hindi
 * reads Hindi in Latin letters too, and Marathi and Hindi look the same here (both Devanagari).
 */
export function isForeign(text: string, locale: string): boolean {
  const lang = postLanguage(text);
  if (!lang || lang === locale) return false;
  return !((lang === 'hinglish' && locale === 'hi') || (lang === 'hi' && locale === 'mr'));
}

/**
 * Translate a post into English or an Indian language with the user's AI
 * (free NVIDIA key or Pro). Results are cached for the session.
 * Two siblings, the control and (when there is one) the translation, so a row can hold the one and give the other a line of its own.
 */
export function TranslateButton({ text, postId, resultClassName }: { text: string; postId: string; resultClassName?: string }) {
  const t = useT();
  const [settings] = useSettings();
  const ready = aiReady(settings);
  const [target, setTarget] = useState<TranslateLanguageCode>(() => defaultTranslateTarget(text, remembered(), readerLanguage()));
  const [state, setState] = useState<State>({ status: 'idle' });
  const [shown, setShown] = useState(false);
  const [ctaOpen, setCtaOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // A different post: start fresh (and drop any request still in flight).
  useEffect(() => {
    setTarget(defaultTranslateTarget(text, remembered(), readerLanguage()));
    setState({ status: 'idle' });
    setShown(false);
    return () => abortRef.current?.abort();
  }, [postId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!text.trim()) return null;

  const run = (to: TranslateLanguageCode) => {
    if (!ready) {
      setCtaOpen(true);
      return;
    }
    const key = translationKey(postId, to, text);
    const cached = getCachedTranslation(key);
    if (cached) {
      setState({ status: 'done', target: to, text: cached });
      setShown(true);
      return;
    }
    // Starts the permission prompt (if any) while we're still inside the click.
    const access = ensureNvidiaAccess(settings);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setState({ status: 'loading', target: to });
    void (async () => {
      try {
        await access;
        const out = await translateText(text, to, settings, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setCachedTranslation(key, out);
        setState({ status: 'done', target: to, text: out });
        setShown(true);
        announce(t('translate.ready', { language: langOf(to).native }));
      } catch (err) {
        if (controller.signal.aborted) return;
        setState({ status: 'idle' });
        const code = err instanceof AiError ? err.code : undefined;
        // Our own errors carry a message id (shown in the UI language); anything else gets a plain sentence, never raw error text.
        toast.error(err instanceof AskError ? t(err.key, err.vars) : t('translate.failed'), {
          action: code === 'auth' || code === 'config' || code === 'license' ? { label: t('nav.settings'), onClick: () => navigate(HAS_PRO && code === 'license' ? '#/settings/plan' : '#/settings/ai') } : undefined,
        });
      }
    })();
  };

  const pick = (code: string) => {
    const to = code as TranslateLanguageCode;
    setTarget(to);
    remember(to);
    run(to);
  };

  const onMain = () => {
    if (state.status === 'loading') return;
    if (state.status === 'done' && state.target === target) {
      setShown((v) => !v);
      return;
    }
    run(target);
  };

  const source = postLanguage(text);
  const loading = state.status === 'loading';
  const done = state.status === 'done' ? state : null;
  const lang = langOf(done?.target ?? target);
  const mainLabel = loading ? t('translate.working') : done && done.target === target ? (shown ? t('translate.showOriginal') : t('translate.showTranslation')) : t('translate.to', { language: langOf(target).native });

  const copy = async () => {
    if (!done) return;
    try {
      await navigator.clipboard.writeText(done.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      toast.error(t('ask.copyFailed'));
    }
  };

  const control = (
    <div className="inline-flex max-w-full min-w-0 items-stretch">
      <button
        type="button"
        onClick={onMain}
        aria-busy={loading}
        className="inline-flex min-h-7 min-w-0 items-center gap-1.5 rounded-md px-1.5 text-left text-[13px] text-muted transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active pointer-coarse:min-h-11 [&_svg]:size-3.5 [&_svg]:shrink-0"
      >
        {loading ? <LoaderCircle aria-hidden className="animate-spin" strokeWidth={1.75} /> : null}
        <span className="min-w-0 truncate">{mainLabel}</span>
      </button>
      <Menu>
        <Tip label={t('translate.choose')}>
          <MenuTrigger asChild>
            <button
              type="button"
              aria-label={t('translate.chooseLabel')}
              className="inline-flex min-h-7 min-w-7 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-150 hover:bg-hover hover:text-fg active:bg-active pointer-coarse:min-h-11 pointer-coarse:min-w-11"
            >
              <ChevronDown className="size-3.5" strokeWidth={1.75} />
            </button>
          </MenuTrigger>
        </Tip>
        <MenuContent align="start" className="w-60">
          <MenuLabel>{t('translate.menu')}</MenuLabel>
          <MenuRadioGroup value={target} onValueChange={pick}>
            {TRANSLATE_LANGUAGES.filter((l) => l.code !== source).map((l) => (
              <MenuRadioItem key={l.code} value={l.code}>
                <span className="font-medium" lang={l.code === 'hinglish' ? 'hi-Latn' : l.code}>
                  {l.native}
                </span>
                {l.native !== l.name ? <span className="text-[12px] text-muted">{l.name}</span> : <span className="text-[12px] text-muted">{l.code === 'hinglish' ? t('translate.romanHindi') : ''}</span>}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
    </div>
  );

  return (
    <>
      {ready ? (
        <div className="-ml-1.5 inline-flex max-w-full">{control}</div>
      ) : (
        <Popover open={ctaOpen} onOpenChange={setCtaOpen}>
          <PopoverAnchor asChild>
            <div className="-ml-1.5 inline-flex max-w-full">{control}</div>
          </PopoverAnchor>
          <PopoverContent aria-label={t('translate.ctaTitle')} className="w-[min(300px,calc(100vw-24px))] p-4">
            <div className="text-section text-fg max-md:hidden">{t('translate.ctaTitle')}</div>
            <p className="mt-1.5 text-[13px] leading-relaxed text-muted">{t(HAS_PRO ? 'translate.ctaBody' : 'translate.ctaBodyKey')}</p>
            <div className="mt-3 flex flex-col gap-1.5">
              {HAS_PRO ? (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    setCtaOpen(false);
                    navigate('#/settings/plan');
                  }}
                >
                  {t('ask.tryPro', { price: proPrice().monthly })}
                </Button>
              ) : null}
              <Button
                size="sm"
                variant={HAS_PRO ? 'ghost' : 'primary'}
                onClick={() => {
                  setCtaOpen(false);
                  navigate('#/settings/ai?setup=nvidia');
                }}
              >
                {t('ask.useFreeKey')}
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      )}

      {done && shown ? (
        <div className={cn('mt-2 animate-fade-in rounded-xl bg-tile p-4', resultClassName)}>
          <div className="mb-2 flex items-center gap-1.5 text-[12px] text-muted">
            <Languages className="size-3.5 shrink-0" strokeWidth={1.75} />
            <span className="min-w-0">
              {rich(t('translate.by', { language: lang.native }), { l: (x) => <span lang={lang.code === 'hinglish' ? 'hi-Latn' : lang.code}>{x}</span> })}
            </span>
          </div>
          <p lang={lang.code === 'hinglish' ? 'hi-Latn' : lang.code} dir={lang.rtl ? 'rtl' : 'auto'} className="text-[15px] leading-[1.7] whitespace-pre-wrap text-fg">
            {done.text}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-1 [&_svg]:stroke-[1.75]">
            <Button size="xs" variant="ghost" onClick={() => setShown(false)}>
              {t('translate.showOriginal')}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => void copy()}>
              {copied ? <Check /> : <Copy />} {copied ? t('ask.copied') : t('ask.copy')}
            </Button>
            <span className="ml-auto text-[12px] text-muted">{t('translate.mistakes')}</span>
          </div>
        </div>
      ) : null}
    </>
  );
}
