import { ASK_LIMITS } from '@twtdash/shared';
import { ArrowUp, Square } from 'lucide-react';
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { rich, useT } from '@/i18n';
import { Tip } from '../ui/overlays';
import { Kbd, cn } from '../ui/primitives';
import { VoiceSearchButton } from '../VoiceSearchButton';

const kbd = (s: string) => <Kbd spoken>{s}</Kbd>;

const PHONE = '(max-width: 639px)';
const subscribePhone = (on: () => void) => {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener('change', on);
  return () => mq.removeEventListener('change', on);
};

/** On a phone the 32px controls take a 44px touch: 12px apart, 6px more on every side. The voice menu's button is 44px itself, and must not make the field taller. */
const TOUCH = "max-md:relative max-md:after:absolute max-md:after:-inset-1.5 max-md:after:content-['']";
const VOICE_TOUCH = "max-md:gap-3 pointer-coarse:[&_span>button]:-my-1.5 max-md:[&_button]:relative max-md:[&_button]:after:absolute max-md:[&_button]:after:-inset-1.5 max-md:[&_button]:after:content-['']";

/** The question field. `hero`: alone in the middle of the page; otherwise docked under the conversation, one line that grows. */
export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  busy,
  hero,
  inputRef,
}: {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  busy: boolean;
  hero?: boolean;
  inputRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const t = useT();
  const valueRef = useRef(value);
  valueRef.current = value;
  const baseRef = useRef('');
  const [listening, setListening] = useState(false);
  const phone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, hero ? 220 : 180)}px`;
  }, [value, hero, phone, inputRef]);

  const canSend = !!value.trim() && !busy;
  const count =
    value.length > ASK_LIMITS.questionChars * 0.8 ? (
      <span className="text-[12px] text-muted tabular-nums">
        {value.length}/{ASK_LIMITS.questionChars}
      </span>
    ) : null;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (canSend) onSubmit();
      }}
      className={cn(
        'relative rounded-xl border border-line-strong bg-panel transition-[border-color,box-shadow] duration-150 ease-out focus-within:border-accent focus-within:shadow-[inset_0_0_0_1px_var(--accent)]',
        listening && 'border-accent',
        !hero && 'flex items-end',
      )}
    >
      <label htmlFor="ask-input" className="sr-only">
        {t('ask.inputLabel')}
      </label>
      <textarea
        id="ask-input"
        ref={inputRef}
        rows={1}
        dir="auto"
        value={value}
        maxLength={ASK_LIMITS.questionChars}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && busy) {
            e.preventDefault();
            e.stopPropagation();
            onStop();
          }
          // Don't send while an input method (Hindi, Tamil… keyboards) is still composing.
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault();
            if (canSend) onSubmit();
          }
        }}
        placeholder={listening ? t('ask.listening') : t(!hero && phone ? 'ask.placeholderShort' : 'ask.placeholder')}
        className={cn(
          'block resize-none bg-transparent text-[15px] leading-[23px] text-fg outline-none placeholder:text-muted',
          hero ? 'min-h-[64px] w-full px-4 pt-3.5' : 'min-h-12 min-w-0 flex-1 py-3 pr-2 pl-4 placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap placeholder-shown:overflow-hidden placeholder-shown:text-ellipsis placeholder-shown:whitespace-nowrap',
        )}
      />
      {!hero && count ? <div className="pointer-events-none absolute right-3 bottom-12">{count}</div> : null}
      <div className={cn('flex items-center gap-2 px-2 pb-2', !hero && 'shrink-0 pl-0 max-md:gap-3')}>
        <VoiceSearchButton
          className={VOICE_TOUCH}
          purpose={t('ask.speak')}
          disabled={busy}
          onListeningChange={(on) => {
            setListening(on);
            if (on) baseRef.current = valueRef.current.trim() ? `${valueRef.current.trimEnd()} ` : '';
          }}
          onResult={(text) => {
            onChange((baseRef.current + text).slice(0, ASK_LIMITS.questionChars));
            inputRef.current?.focus();
          }}
        />
        <div className="ml-auto flex items-center gap-2.5">
          {!hero ? null : count ? (
            count
          ) : (
            <span className="kbd-hint hidden items-center gap-1 text-[12px] text-muted sm:inline-flex">
              {rich(t('ask.enterToAsk'), { k: kbd })}
              <span className="mx-1 text-line-strong">·</span>
              {rich(t('ask.shiftEnter'), { k: kbd })}
            </span>
          )}
          {busy ? (
            <Tip label={t('ask.stop')} shortcut="Esc">
              <button
                type="button"
                onClick={onStop}
                aria-label={t('ask.stopGenerating')}
                className={cn('grid size-8 place-items-center rounded-lg bg-ink text-ink-fg transition-colors duration-150 hover:bg-ink-hover', TOUCH)}
              >
                <Square className="size-3 fill-current" />
              </button>
            </Tip>
          ) : (
            <Tip label={t('ask.ask')} shortcut="↵">
              <button
                type="submit"
                disabled={!canSend}
                aria-label={t('ask.ask')}
                className={cn(
                  'grid size-8 place-items-center rounded-lg transition-colors duration-150 disabled:pointer-events-none',
                  canSend ? 'btn-brand' : 'bg-hover text-faint',
                  TOUCH,
                )}
              >
                <ArrowUp className="size-4" strokeWidth={2} />
              </button>
            </Tip>
          )}
        </div>
      </div>
    </form>
  );
}
