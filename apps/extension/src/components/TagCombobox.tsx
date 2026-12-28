/**
 * Tag entry with suggestions (ARIA combobox + listbox). Typing filters your existing tags, with
 * counts. Enter adds exactly what you typed, or the row you moved to with ↑/↓ or picked with the mouse:
 * never one you did not choose. So does a comma. Enter in the empty field is "done" (`onDone`).
 * Leaving the field adds the text only if it is a tag you already have; anything else waits there as a
 * draft. Escape drops it.
 */
import { Check, Minus, Plus } from 'lucide-react';
import { forwardRef, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useT } from '@/i18n';
import { normalizeTag } from '@/lib/actions';
import { draftTag, onTagDrafts, splitTags, tagDraft } from '@/lib/drafts';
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
  // A list ("ai, agents") is several tags, which Enter adds: one row would make a single tag of it.
  return exists || typed.includes(',') ? matches : [...matches, { tag: v, count: 0, create: true }];
}

/**
 * The row Enter takes when the arrow keys have not chosen one: the best existing tag if the typed
 * text is that tag, else the "Create" row. A longer tag ("agents" for "ag") is offered, never
 * assumed. -1: nothing to highlight.
 */
export function defaultOption(options: TagOption[], typed: string): number {
  const v = normalizeTag(typed);
  if (!v || typed.includes(',')) return -1;
  return options.findIndex((o) => o.tag === v);
}

/** Set once someone has added a tag with Enter: the line that explains it is not needed again. */
const LEARNED = 'twtdash:tag-enter';
const learned = () => {
  try {
    return localStorage.getItem(LEARNED) === '1';
  } catch {
    return true;
  }
};

interface Props {
  /** Tags to leave out (already on the post). */
  exclude: string[];
  /** `created`: no post had this tag yet. */
  onPick: (tag: string, created: boolean) => unknown;
  /** The post being tagged: a half-typed tag then waits in its field, also after a closed or reloaded tab. */
  draftFor?: string;
  /** Not now: what is typed waits in the field, as its post is gone for the moment. */
  hold?: boolean;
  /** Enter in the empty field. */
  onDone?: () => void;
  /** Backspace pressed in an empty field (remove the last tag). */
  onBackspaceEmpty?: () => void;
  label: string;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  autoFocus?: boolean;
  /** Where the suggestions open. */
  side?: 'bottom' | 'top';
  /** Finger-sized: 44px rows, and a button that adds. */
  touch?: boolean;
  /**
   * Several posts are tagged at once: how many of them have each tag. Their tags come first, and choosing one that all
   * have takes it off. Typing a tag only ever adds it.
   */
  among?: { counts: ReadonlyMap<string, number>; total: number; onRemove: (tag: string) => void };
}

export const TagCombobox = forwardRef<HTMLInputElement, Props>(function TagCombobox({ exclude, onPick, draftFor, hold, onDone, onBackspaceEmpty, label, placeholder, className, inputClassName, autoFocus, side = 'bottom', touch, among }, ref) {
  const t = useT();
  const { allTags: tags } = useLibrary();
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current!);
  const [value, setValue] = useState(() => tagDraft(draftFor));
  const [focused, setFocused] = useState(false);
  const [teach, setTeach] = useState(() => !learned());
  const hintId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  // In the order they had when the field opened: a row must not move from under the finger that has just changed it.
  const [theirs] = useState(() => (among ? [...among.counts].sort((a, b) => b[1] - a[1]).map(([tag]) => tag) : []).slice(0, 6));
  const options = useMemo<TagOption[]>(() => {
    if (!theirs.length || normalizeTag(value)) return tagOptions(tags, value, exclude);
    const all = new Map(tags);
    return [...theirs.map((tag) => ({ tag, count: all.get(tag) ?? 0 })), ...tagOptions(tags, '', [...exclude, ...theirs], 6 - theirs.length)];
  }, [tags, value, exclude, theirs]);
  const shown = open && options.length > 0;
  // With text typed, the row Enter will take is highlighted (see defaultOption). An empty field highlights nothing.
  // `active` is a row someone moved to with the arrow keys; the mouse only points.
  const current = active >= 0 ? active : defaultOption(options, value);
  const optionId = (i: number) => `${listId}-o${i}`;

  /** What is in the field right now: leaving it can happen before the next render. */
  const typed = useRef(value);
  const entered = useRef(false);
  /** Someone is in the field. Words that only wait in it are not settled when the post is left. */
  const editing = useRef(false);
  const type = (text: string) => {
    typed.current = text;
    setValue(text);
    setActive(-1);
  };
  const add = (picked: string[]) => {
    if (hold) return;
    type('');
    void Promise.all(picked.map((tag) => onPick(tag, !tags.some(([x]) => x === tag)))).then(
      () => draftFor && !typed.current && draftTag(draftFor, ''),
      () => undefined,
    );
  };
  const pick = (o: TagOption | undefined) => {
    if (!o) return;
    if (!among || among.counts.get(o.tag) !== among.total) return add([o.tag]);
    type('');
    among.onRemove(o.tag);
  };
  const commitTyped = () => {
    if (typed.current.trim()) add(splitTags(typed.current));
  };
  const cancel = () => {
    type('');
    setOpen(false);
    if (draftFor) draftTag(draftFor, '');
  };
  /** The field is left: a tag you have is meant as one, half a word is not. */
  const settle = () => {
    const words = splitTags(typed.current);
    if (words.length && words.every((w) => tags.some(([x]) => x === w))) add(words);
  };
  const enter = () => {
    entered.current = true;
    if (shown && active >= 0) pick(options[active]);
    else if (typed.current.trim()) commitTyped();
    else onDone?.();
  };

  const left = () => {
    // The post was closed or changed meanwhile, which has settled it.
    if (!editing.current) return;
    setOpen(false);
    setActive(-1);
    // Not when only the window lost focus.
    if (document.activeElement === input.current) return;
    setFocused(false);
    editing.current = false;
    settle();
    if (!entered.current) return;
    setTeach(false);
    try {
      localStorage.setItem(LEARNED, '1');
    } catch {
      /* storage blocked: the line shows again next time */
    }
  };

  const latest = useRef({ settle, cancel, left });
  latest.current = { settle, cancel, left };
  useEffect(() => {
    // Escape cancels, and it has to say so before the panel or popover around the field takes the focus away.
    const onEscape = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && e.target === input.current) latest.current.cancel();
    };
    window.addEventListener('keydown', onEscape, true);
    // The words of a page that was closed or reloaded arrive a moment after this one has started.
    const off = onTagDrafts(() => !typed.current.trim() && type(tagDraft(draftFor)));
    return () => {
      window.removeEventListener('keydown', onEscape, true);
      off();
      // Another post, or the panel closed, with no blur first.
      if (!editing.current) return;
      editing.current = false;
      latest.current.settle();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // Typing here never triggers the library's single-key shortcuts. Escape goes on: whatever this is in then leaves the field.
    if (e.key !== 'Escape') e.stopPropagation();
    // An input method (Hindi typed in Latin letters) takes Enter and the arrows for its own list first.
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      if (!options.length) return;
      const d = e.key === 'ArrowDown' ? 1 : -1;
      setActive((current + d + options.length) % options.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) enter();
    } else if (e.key === 'Tab' && !e.shiftKey && shown && active >= 0) {
      e.preventDefault();
      pick(options[active]);
    } else if (e.key === ',') {
      e.preventDefault();
      if (value.trim()) commitTyped();
    } else if (e.key === 'Backspace' && !value && !e.repeat) {
      // A fresh press only: holding the key to clear the field must not go on into the saved tags.
      onBackspaceEmpty?.();
    }
  };

  // While it is new, and for words that were left waiting: why they are not a tag yet. On touch the button says so.
  const hint = !touch && ((teach && focused) || (!focused && !!value.trim()));

  return (
    <div className={className}>
      <div className="relative">
        <div className={cn('flex items-center', touch ? 'h-11 gap-0.5' : 'h-7 gap-1.5')}>
          <Plus className={cn('shrink-0 text-muted', touch ? 'size-4' : 'size-3.5')} aria-hidden />
          <input
            ref={input}
            role="combobox"
            aria-label={label}
            aria-expanded={shown}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-describedby={hint ? hintId : undefined}
            aria-activedescendant={shown && current >= 0 ? optionId(current) : undefined}
            autoFocus={autoFocus}
            autoComplete="off"
            enterKeyHint="done"
            spellCheck={false}
            value={value}
            onChange={(e) => {
              editing.current = true;
              type(e.target.value);
              if (draftFor) draftTag(draftFor, e.target.value);
              setOpen(true);
            }}
            onFocus={() => {
              editing.current = true;
              setFocused(true);
              // What the posts have is worth seeing before anything is typed.
              if (theirs.length) setOpen(true);
            }}
            // Not before the focus has arrived where it goes: a line or a row that leaves the page while nothing has it makes
            // the dialog around the field take the focus back, and Tab could never get past.
            onBlur={() => setTimeout(() => latest.current.left())}
            onKeyDown={onKeyDown}
            placeholder={placeholder}
            className={cn(
              'h-7 w-40 rounded-md bg-transparent px-1 text-[13px] text-fg outline-none placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-solid focus-visible:outline-accent',
              touch && 'h-9 w-auto min-w-0 flex-1 text-[15px]',
              inputClassName,
            )}
          />
          {touch && value.trim() ? (
            <button
              type="button"
              // The field keeps the focus, and the keyboard stays for the next tag.
              onPointerDown={(e) => e.preventDefault()}
              onMouseDown={(e) => e.preventDefault()}
              onClick={enter}
              className="h-11 min-w-11 shrink-0 rounded-lg px-3 text-[15px] font-medium text-fg active:bg-active"
            >
              {t('common.add')}
            </button>
          ) : null}
        </div>
        <div
          id={listId}
          role="listbox"
          aria-label={t('tags.suggestions')}
          hidden={!shown}
          className={cn('absolute left-0 z-20 rounded-xl border border-line bg-panel p-1 shadow-pop', touch ? 'w-full' : 'w-64', side === 'top' ? (touch ? 'bottom-12' : 'bottom-8') : 'mt-1')}
        >
          {options.map((o, i) => {
            const n = among?.counts.get(o.tag) ?? 0;
            return (
              <div
                key={`${o.create ? '+' : ''}${o.tag}`}
                id={optionId(i)}
                role="option"
                aria-selected={i === current}
                aria-checked={among && !o.create ? (n === among.total ? true : n ? 'mixed' : false) : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o)}
                className={cn(
                  'relative flex cursor-default items-center gap-2 rounded-lg px-2.5 text-fg-2 hover:bg-hover hover:text-fg',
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
                    {among && n ? (
                      <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-muted tabular-nums [&_svg]:size-4 [&_svg]:text-fg">
                        {n < among.total ? t('bulk.someOf', { n, total: among.total }) : null}
                        {n < among.total ? <Minus aria-hidden /> : <Check aria-hidden />}
                      </span>
                    ) : (
                      <span className="text-[12px] text-muted tabular-nums">
                        <span aria-hidden>{fmtNumber(o.count)}</span>
                        <span className="sr-only">{t('common.posts', { count: o.count })}</span>
                      </span>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {/* No width of its own, so it never pushes the field onto another line. The list covers it: it keeps its place, so nothing moves. */}
      {hint ? (
        <p id={hintId} className={cn('w-0 min-w-full px-1 pt-1.5 text-[12px] leading-[18px] text-muted', shown && side === 'bottom' && 'invisible')}>
          {t('tags.enterHint')}
        </p>
      ) : null}
    </div>
  );
});
