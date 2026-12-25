/**
 * Tag entry with suggestions (ARIA combobox + listbox). Typing filters your existing tags, with
 * counts. Enter or Tab takes the highlighted row: an existing tag when what you typed is that tag
 * or the start of it, otherwise "Create #x" (typing "ag" never turns into #rag). ↑/↓ move to any
 * other row; a comma, or leaving the field, adds exactly what you typed. Escape closes the list, then
 * clears the field.
 */
import { Plus } from 'lucide-react';
import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useT } from '@/i18n';
import { normalizeTag } from '@/lib/actions';
import { draftTag, splitTags } from '@/lib/drafts';
import { fmtNumber } from '@/lib/format';
import { useLibrary } from '@/hooks/library';
import { cn } from './ui/primitives';

export interface TagOption {
  tag: string;
  count: number;
  create?: boolean;
}

/** Suggestions for `typed`: exact, then prefix, then substring matches (most used first), then "Create". */
export function tagOptions(all: Array<[string, number]>, typed: string, exclude: string[], limit = 6): TagOption[] {
  const v = normalizeTag(typed);
  const skip = new Set(exclude);
  const pool = all.filter(([tag]) => !skip.has(tag));
  if (!v) return pool.slice(0, limit).map(([tag, count]) => ({ tag, count }));
  const rank = (tag: string) => (tag === v ? 0 : tag.startsWith(v) ? 1 : tag.split(/[\s\-_/]/).some((w) => w.startsWith(v)) ? 2 : tag.includes(v) ? 3 : -1);
  const matches = pool
    .map(([tag, count]) => ({ tag, count, r: rank(tag) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, limit)
    .map(({ tag, count }) => ({ tag, count }));
  const exists = all.some(([tag]) => tag === v);
  return exists ? matches : [...matches, { tag: v, count: 0, create: true }];
}

/**
 * The row Enter takes when the arrow keys have not chosen one: the best existing tag if the typed
 * text is that tag or its beginning, else the "Create" row. A tag that only contains the text
 * somewhere inside ("ag" in #rag) is offered, never assumed. -1: nothing to highlight.
 */
export function defaultOption(options: TagOption[], typed: string): number {
  const v = normalizeTag(typed);
  if (!v) return -1;
  const first = options[0];
  if (first && !first.create && first.tag.startsWith(v)) return 0;
  return options.findIndex((o) => o.create);
}

interface Props {
  /** Tags to leave out (already on the post). */
  exclude: string[];
  onPick: (tag: string) => unknown;
  /** The post being tagged: a half-typed tag then survives a closed or reloaded tab. */
  draftFor?: string;
  /** The first Escape already closes whatever this is in: it cancels what was typed. */
  escapeCancels?: boolean;
  /** Backspace pressed in an empty field (remove the last tag). */
  onBackspaceEmpty?: () => void;
  label: string;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  autoFocus?: boolean;
  /** Where the suggestions open. */
  side?: 'bottom' | 'top';
  /** Finger-sized: 44px rows. */
  touch?: boolean;
}

export const TagCombobox = forwardRef<HTMLInputElement, Props>(function TagCombobox({ exclude, onPick, draftFor, escapeCancels, onBackspaceEmpty, label, placeholder, className, inputClassName, autoFocus, side = 'bottom', touch }, ref) {
  const t = useT();
  const { tags } = useLibrary();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current!);
  const [value, setValue] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const options = useMemo(() => tagOptions(tags, value, exclude), [tags, value, exclude]);
  const shown = open && options.length > 0;
  // With text typed, the row Enter will take is highlighted (see defaultOption). An empty field highlights nothing.
  const current = active >= 0 ? active : defaultOption(options, value);
  const optionId = (i: number) => `${listId}-o${i}`;

  /** What is in the field right now: leaving it can happen before the next render. */
  const typed = useRef('');
  const type = (text: string) => {
    typed.current = text;
    setValue(text);
    setActive(-1);
  };
  const add = (picked: string[]) => {
    type('');
    void Promise.all(picked.map((tag) => onPick(tag))).then(
      () => draftFor && !typed.current && draftTag(draftFor, ''),
      () => undefined,
    );
  };
  const pick = (o: TagOption | undefined) => o && add([o.tag]);
  const commitTyped = () => {
    if (typed.current.trim()) add(splitTags(typed.current));
  };
  const cancel = () => {
    type('');
    if (draftFor) draftTag(draftFor, '');
  };

  const latest = useRef({ commitTyped, cancel, escapeCancels: escapeCancels || !shown });
  latest.current = { commitTyped, cancel, escapeCancels: escapeCancels || !shown };
  useEffect(() => {
    // Escape cancels, and it has to say so before the panel or popover around the field takes the focus away.
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.target === input.current && latest.current.escapeCancels) latest.current.cancel();
    };
    window.addEventListener('keydown', onEscape, true);
    return () => {
      window.removeEventListener('keydown', onEscape, true);
      // Another post, or the panel closed, with no blur first.
      latest.current.commitTyped();
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Typing here never triggers the library's single-key shortcuts. Escape goes on once the list is closed: the panel then leaves the field.
    if (e.key !== 'Escape' || shown) e.stopPropagation();
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (!options.length) return;
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setActive((current + d + options.length) % options.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (shown && current >= 0) pick(options[current]);
      else if (value.trim()) commitTyped();
    } else if (e.key === 'Tab' && !e.shiftKey && shown && current >= 0 && value.trim()) {
      e.preventDefault();
      pick(options[current]);
    } else if (e.key === ',') {
      e.preventDefault();
      if (value.trim()) commitTyped();
    } else if (e.key === 'Backspace' && !value && !e.repeat) {
      // A fresh press only: holding the key to clear the field must not go on into the saved tags.
      onBackspaceEmpty?.();
    } else if (e.key === 'Escape') {
      if (shown) {
        e.preventDefault();
        setOpen(false);
        setActive(-1);
      }
    }
  };

  return (
    <div className={cn('relative', className)}>
      <div className={cn('flex items-center', touch ? 'h-11 gap-0.5' : 'h-7 gap-1.5')}>
        <Plus className={cn('shrink-0 text-muted', touch ? 'size-4' : 'size-3.5')} aria-hidden />
        <input
          ref={input}
          role="combobox"
          aria-label={label}
          aria-expanded={shown}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={shown && current >= 0 ? optionId(current) : undefined}
          autoFocus={autoFocus}
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(e) => {
            type(e.target.value);
            if (draftFor) draftTag(draftFor, e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            setOpen(false);
            // The field reads as a finished tag once it is left, so it is one. Not when only the window lost focus.
            if (document.activeElement !== input.current) commitTyped();
          }}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          className={cn(
            'h-7 w-40 rounded-md bg-transparent px-1 text-[13px] text-fg outline-none placeholder:text-faint focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-solid focus-visible:outline-accent',
            touch && 'h-9 w-auto min-w-0 flex-1 text-[15px]',
            inputClassName,
          )}
        />
      </div>
      <div
        id={listId}
        role="listbox"
        aria-label={t('tags.suggestions')}
        hidden={!shown}
        className={cn('absolute left-0 z-20 rounded-xl border border-line bg-panel p-1 shadow-pop', touch ? 'w-full' : 'w-64', side === 'top' ? 'bottom-8' : 'mt-1')}
      >
        {options.map((o, i) => (
          <div
            key={`${o.create ? '+' : ''}${o.tag}`}
            id={optionId(i)}
            role="option"
            aria-selected={i === current}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setActive(i)}
            onClick={() => pick(o)}
            className={cn(
              'relative flex cursor-default items-center gap-2 rounded-lg px-2.5 text-fg-2',
              touch ? 'h-11 text-[15px]' : 'h-8 text-[13px]',
              'before:pointer-events-none before:absolute before:inset-y-1.5 before:left-0 before:w-0.5 before:rounded-full before:bg-fg before:opacity-0',
              i === current && 'bg-active text-fg before:opacity-100 forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid',
            )}
          >
            {o.create ? (
              <>
                <Plus aria-hidden className="size-3.5 text-muted" />
                <span className="min-w-0 flex-1 truncate">{t('tags.create', { tag: o.tag })}</span>
              </>
            ) : (
              <>
                <span className="min-w-0 flex-1 truncate">#{o.tag}</span>
                <span className="text-[12px] text-muted tabular-nums">
                  <span aria-hidden>{fmtNumber(o.count)}</span>
                  <span className="sr-only">{t('common.posts', { count: o.count })}</span>
                </span>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
});
