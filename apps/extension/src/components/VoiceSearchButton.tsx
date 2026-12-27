import { ChevronDown, Mic } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getLocale, t, useLocale, useT } from '@/i18n';
import { Menu, MenuContent, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuTrigger, Tip } from './ui/overlays';
import { cn } from './ui/primitives';

/**
 * Voice input via the Web Speech API (Chrome, Edge, Safari). Renders nothing
 * where it's unsupported (Firefox). Chrome sends the audio to its own speech
 * service, so it needs a connection.
 */

export interface VoiceLanguage {
  code: string;
  name: string;
  native: string;
  /** Tiny label shown next to the mic. */
  short: string;
}

export const VOICE_LANGUAGES: VoiceLanguage[] = [
  { code: 'en-IN', name: 'English', native: 'English', short: 'EN' },
  { code: 'hi-IN', name: 'Hindi', native: 'हिन्दी', short: 'हि' },
  { code: 'bn-IN', name: 'Bengali', native: 'বাংলা', short: 'বা' },
  { code: 'ta-IN', name: 'Tamil', native: 'தமிழ்', short: 'த' },
  { code: 'te-IN', name: 'Telugu', native: 'తెలుగు', short: 'తె' },
  { code: 'mr-IN', name: 'Marathi', native: 'मराठी', short: 'म' },
  { code: 'gu-IN', name: 'Gujarati', native: 'ગુજરાતી', short: 'ગુ' },
  { code: 'kn-IN', name: 'Kannada', native: 'ಕನ್ನಡ', short: 'ಕ' },
  { code: 'ml-IN', name: 'Malayalam', native: 'മലയാളം', short: 'മ' },
  { code: 'pa-IN', name: 'Punjabi', native: 'ਪੰਜਾਬੀ', short: 'ਪੰ' },
  { code: 'ur-IN', name: 'Urdu', native: 'اردو', short: 'ار' },
];

const STORAGE_KEY = 'twtdash:voice-lang';

const ENGLISH = ['en-US', 'en-GB', 'en-AU', 'en-CA', 'en-IN', 'en-NZ', 'en-ZA'];
/** What the speech service is told: for English, the reader's own kind of it. A browser may say "en-DE", which no service knows. */
export function speechLang(code: string, languages: readonly string[]): string {
  if (code !== 'en-IN') return code;
  for (const l of languages) {
    const own = ENGLISH.find((e) => e.toLowerCase() === l.toLowerCase());
    if (own) return own;
  }
  return 'en-US';
}

interface RecognitionResultList {
  length: number;
  [index: number]: { isFinal: boolean; 0: { transcript: string } };
}

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { results: RecognitionResultList }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type RecognitionCtor = new () => RecognitionLike;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function isVoiceSupported(): boolean {
  return recognitionCtor() !== null;
}

/** The voice language the reader picked from the menu, if any. */
function savedLanguage(): string | null {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved && VOICE_LANGUAGES.some((l) => l.code === saved) ? saved : null;
  } catch {
    return null; // storage blocked
  }
}

/** Until they pick one: the language chosen for twtdash itself (Hindi UI → speak Hindi), then the browser's own list. */
function defaultLanguage(ui: string): string {
  for (const pref of [...(ui === 'en' ? [] : [ui]), ...(typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : [])]) {
    const base = pref.toLowerCase().split('-')[0];
    const hit = VOICE_LANGUAGES.find((l) => l.code.startsWith(`${base}-`));
    if (hit) return hit.code;
  }
  return 'en-IN';
}

/** A voice language's name for UI text: English names in English, otherwise its own ("தமிழ்"). */
const langName = (l: VoiceLanguage) => (getLocale() === 'en' ? l.name : l.native);

const blocked = () => toast.error(t('voice.blocked'), { description: t('voice.blockedHelp') });
const noMic = () => toast.error(t('voice.noMic'), { description: t('voice.noMicHelp') });

/**
 * Ask for the microphone up front. In an extension tab this reliably shows
 * the browser's permission prompt, which speech recognition alone sometimes
 * skips (it then fails with "not-allowed").
 */
async function ensureMicrophone(): Promise<boolean> {
  try {
    const status = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    if (status?.state === 'granted') return true;
    if (status?.state === 'denied') {
      blocked();
      return false;
    }
  } catch {
    /* permissions API without "microphone": just try */
  }
  if (!navigator.mediaDevices?.getUserMedia) return true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    for (const track of stream.getTracks()) track.stop();
    return true;
  } catch (err) {
    const name = (err as { name?: string }).name;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      blocked();
      return false;
    }
    if (name === 'NotFoundError') {
      noMic();
      return false;
    }
    return true; // let speech recognition report anything else
  }
}

function reportError(error: string, language: VoiceLanguage) {
  switch (error) {
    case 'aborted':
      return;
    case 'no-speech':
      toast(t('voice.noSpeech'), { description: t('voice.noSpeechHelp', { language: langName(language) }) });
      return;
    case 'not-allowed':
      blocked();
      return;
    case 'service-not-allowed':
      toast.error(t('voice.unavailable'), { description: t('voice.unavailableHelp') });
      return;
    case 'audio-capture':
      noMic();
      return;
    case 'network':
      toast.error(t('voice.offline'), { description: t('voice.offlineHelp') });
      return;
    case 'language-not-supported':
      toast.error(t('voice.unsupported', { language: langName(language) }), { description: t('voice.unsupportedHelp') });
      return;
    default:
      toast.error(t('voice.failed'), { description: t('voice.failedHelp') });
  }
}

export interface VoiceSearchButtonProps {
  /** Called with the transcript so far; `isFinal` once the browser has settled on it. */
  onResult: (text: string, isFinal: boolean) => void;
  /** BCP-47 code (e.g. "hi-IN"); otherwise the last choice, then the browser language. */
  lang?: string;
  onListeningChange?: (listening: boolean) => void;
  className?: string;
  disabled?: boolean;
  /** What the mic is for, used in the tooltip and aria text (e.g. "Speak your search", "Speak your question"). */
  purpose?: string;
}

export function VoiceSearchButton({ onResult, lang, onListeningChange, className, disabled, purpose }: VoiceSearchButtonProps) {
  const t = useT();
  const Recognition = useMemo(recognitionCtor, []);
  // Follows the UI language live (it loads a moment after the first paint) until the reader picks a voice language.
  const ui = useLocale();
  const [saved, setPicked] = useState(savedLanguage);
  const picked = saved ?? defaultLanguage(ui);
  const [listening, setListening] = useState(false);
  const [starting, setStarting] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const recRef = useRef<RecognitionLike | null>(null);
  const resultRef = useRef(onResult);
  resultRef.current = onResult;
  const listeningRef = useRef(onListeningChange);
  listeningRef.current = onListeningChange;

  const code = lang && VOICE_LANGUAGES.some((l) => l.code === lang) ? lang : picked;
  const language = VOICE_LANGUAGES.find((l) => l.code === code) ?? VOICE_LANGUAGES[0]!;
  const inUse = language;
  /** No dictation may begin: the question was sent, or the button is gone. */
  const offRef = useRef(disabled);
  offRef.current = disabled;

  useEffect(
    () => () => {
      offRef.current = true;
      recRef.current?.abort();
    },
    [],
  );
  // What was said has been sent: the rest of it must not come back into the field.
  useEffect(() => {
    const rec = recRef.current;
    if (!disabled || !rec) return;
    rec.onresult = null;
    rec.abort();
  }, [disabled]);
  useEffect(() => {
    listeningRef.current?.(listening);
  }, [listening]);

  if (!Recognition) return null;

  const choose = (next: string) => {
    setPicked(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
    // What was heard so far was heard in the wrong language: listen again in this one.
    const rec = recRef.current;
    if (rec) {
      rec.onresult = null;
      rec.abort();
      recRef.current = null;
    }
    void start(VOICE_LANGUAGES.find((l) => l.code === next));
  };

  const start = async (language: VoiceLanguage = inUse) => {
    if (recRef.current || starting) return;
    setStarting(true);
    const ok = await ensureMicrophone();
    setStarting(false);
    // The microphone prompt can stay open for a while.
    if (!ok || offRef.current) return;
    const rec = new Recognition();
    rec.lang = speechLang(language.code, navigator.languages ?? [navigator.language]);
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i]![0].transcript;
      const last = e.results[e.results.length - 1];
      resultRef.current(text.replace(/\s+/g, ' ').trim(), !!last?.isFinal);
    };
    rec.onerror = (e) => reportError(e.error, language);
    rec.onend = () => {
      // One that was replaced ends after the next has begun.
      if (recRef.current && recRef.current !== rec) return;
      recRef.current = null;
      setListening(false);
    };
    recRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      recRef.current = null;
      toast.error(t('voice.startFailed'), { description: t('voice.startFailedHelp') });
    }
  };

  const stop = () => recRef.current?.stop();

  return (
    <div className={cn('inline-flex items-center gap-0.5', className)}>
      <Tip label={listening ? t('voice.stopListening') : `${purpose ?? t('voice.speak')} · ${language.native}`}>
        <button
          type="button"
          onClick={() => (listening ? stop() : void start())}
          disabled={disabled || starting}
          aria-label={listening ? t('voice.stop') : t('voice.inputIn', { language: langName(language) })}
          className={cn(
            'touch-44 grid size-8 shrink-0 place-items-center rounded-lg transition-[background-color,color,transform] duration-150 ease-out active:scale-[0.96] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4',
            listening ? 'bg-accent-soft text-accent forced-colors:[forced-color-adjust:none] forced-colors:bg-[Highlight] forced-colors:text-[HighlightText]' : 'text-muted hover:bg-hover hover:text-fg active:bg-active',
          )}
        >
          {listening ? <Mic strokeWidth={1.75} className="animate-pulse" /> : <Mic strokeWidth={1.75} />}
        </button>
      </Tip>
      {/* The language matters once it listens, and then a wrong one shows. In a span: what a toolbar says about the size of its buttons is for the mic. */}
      <span className={listening || menuOpen ? '-ml-0.5 flex' : 'hidden'}>
        <Menu open={menuOpen} onOpenChange={setMenuOpen}>
          <Tip label={t('voice.languageIs', { language: langName(language) })}>
            <MenuTrigger asChild>
              <button
                type="button"
                disabled={disabled}
                aria-label={t('voice.languageIs', { language: langName(language) })}
                className="relative z-10 grid h-8 w-6 shrink-0 place-items-center rounded-md text-muted transition-[background-color,color] duration-150 ease-out hover:bg-hover hover:text-fg active:bg-active disabled:pointer-events-none disabled:opacity-50 data-[state=open]:bg-active data-[state=open]:text-fg pointer-coarse:h-11 pointer-coarse:w-8"
              >
                <ChevronDown className="size-3.5" />
              </button>
            </MenuTrigger>
          </Tip>
          <MenuContent align="start" className="w-60">
            <MenuLabel>{t('voice.language')}</MenuLabel>
            <MenuRadioGroup value={code} onValueChange={choose}>
              {VOICE_LANGUAGES.map((l) => (
                <MenuRadioItem key={l.code} value={l.code}>
                  <span className="font-medium" lang={l.code}>
                    {l.native}
                  </span>
                  {l.native !== l.name ? <span className="text-[12px] text-muted">{l.name}</span> : null}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuContent>
        </Menu>
      </span>
    </div>
  );
}
