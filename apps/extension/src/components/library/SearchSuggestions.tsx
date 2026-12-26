/**
 * What the library's search field offers under it: your last searches while it is empty, then the people, tags, collections
 * and categories whose names you are typing, and the values of a filter after its colon. An ARIA combobox: the
 * keyboard stays in the field. Nothing is chosen until ↑/↓ choose it, so Enter still searches for what was typed.
 */
import { AtSign, Folder, Hash, History, LayoutGrid, SlidersHorizontal } from 'lucide-react';
import { useDeferredValue, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { catName, useLocale, useT, type MessageKey } from '@/i18n';
import { HAS_AI } from '@/lib/build';
import { fmtNumber } from '@/lib/format';
import type { Facet } from '@/lib/types';
import { withoutUnfinished } from '@/lib/query';
import { clearRecentSearches, recentSearches, rememberSearch, subscribeRecent } from '@/lib/recent-searches';
import { suggest, warmSuggestions, type Suggestion, type SuggestionKind, type SuggestSource } from '@/lib/search-suggest';
import { liveAuthors, useLibrary, type LibraryData } from '@/hooks/library';
import { highlightCls } from '@/components/ui/overlays';
import { Button, cn } from '@/components/ui/primitives';

const ICON: Record<SuggestionKind, ReactNode> = { recent: <History />, person: <AtSign />, tag: <Hash />, collection: <Folder />, category: <LayoutGrid />, value: <SlidersHorizontal /> };
const LABEL: Partial<Record<SuggestionKind, MessageKey>> = { person: 'library.suggest.person', tag: 'library.suggest.tag', collection: 'library.suggest.collection', category: 'library.suggest.category' };
const HAS: Facet[] = ['image', 'video', 'link', 'poll'];
const IS: Facet[] = ['thread', 'long', 'article', 'quote', 'reply'];

/** What the list offers after `has:`, `is:` and `saved:`. No more than MAX_ROWS of each, or the last ones are never seen. */
export function operatorValues(t: ReturnType<typeof useT>, counts: Pick<LibraryData['counts'], 'unread' | 'starred' | 'likes' | 'facets'>): SuggestSource['values'] {
  const facet = (f: Facet) => ({ value: f, name: t(`facet.${f}`), count: counts.facets.get(f) ?? 0 });
  return {
    has: [...HAS.map(facet), { value: 'note', name: t('facet.note') }, ...(HAS_AI ? [{ value: 'summary', name: t('card.aiSummary') }] : [])],
    is: [
      { value: 'unread', name: t('nav.unread'), count: counts.unread },
      { value: 'starred', name: t('nav.starred'), count: counts.starred },
      ...(counts.likes ? [{ value: 'liked', name: t('nav.likes'), count: counts.likes }] : []),
      ...IS.map(facet),
    ],
    saved: (['7d', '30d', '90d', '1y'] as const).map((value) => ({ value, name: t(`library.saved.${value}`) })),
  };
}

/** The names there are to suggest: new only when the library or the language is. */
function useSource(): SuggestSource {
  const t = useT();
  const locale = useLocale();
  const { authors, tags, collections, categories, counts } = useLibrary();
  return useMemo(() => {
    return {
      authors: liveAuthors(authors),
      tags,
      collections: collections.map((c) => ({ id: c.id, name: c.name, count: counts.collections.get(c.id) ?? 0 })),
      categories: categories.filter((c) => c.enabled).map((c) => ({ id: c.id, name: catName(c), count: counts.categories.get(c.id) ?? 0 })),
      values: operatorValues(t, counts),
    };
  }, [authors, tags, collections, categories, counts, locale]); // eslint-disable-line react-hooks/exhaustive-deps
}

interface Options {
  query: string;
  setQuery: (q: string) => void;
  /** Not on a phone: its field is short, and the keyboard covers what would open under it. */
  enabled: boolean;
  /** Posts the search has found: one that found none is not worth offering again. */
  found: number;
  input: RefObject<HTMLInputElement | null>;
}

/**
 * `field` goes on the input, `panel` right after it, and `onKey` first in its key handler (true: the key was used),
 * after the check for an input method that is still composing.
 * Leaving the field, as Enter and a click on a post do, keeps the search for next time.
 */
export function useSearchSuggestions({ query, setQuery, enabled, found, input }: Options) {
  const t = useT();
  const id = useId();
  const source = useSource();
  const recent = useSyncExternalStore(subscribeRecent, recentSearches);
  const [focused, setFocused] = useState(false);
  /** Closed by Escape, by a choice, or because the field already had a search in it when it was entered; the next letter opens it. */
  const [closed, setClosed] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => (enabled && focused ? warmSuggestions(source) : undefined), [enabled, focused, source]);
  // Behind the letters: a long list of names must not hold up the next key.
  const typed = useDeferredValue(query);
  const rows = useMemo(() => (enabled && focused && !closed ? suggest(typed, source, recent) : []), [enabled, focused, closed, typed, source, recent]);
  const open = rows.length > 0;
  const at = rows.findIndex((r) => r.id === active);
  const optionId = (i: number) => `${id}-${i}`;
  useEffect(() => {
    if (at >= 0) document.getElementById(optionId(at))?.scrollIntoView({ block: 'nearest' });
  }, [at]); // eslint-disable-line react-hooks/exhaustive-deps

  const take = (row: Suggestion) => {
    // The list may be one letter behind the field.
    const now = typed === query ? row : suggest(query, source, recent).find((r) => r.id === row.id);
    setActive(null);
    setClosed(row.kind === 'recent');
    if (now) setQuery(now.query);
  };

  /** The field, or the list with its button, is left for something else on the page (not for another window). */
  const leave = (e: FocusEvent<HTMLElement>) => {
    const to = e.relatedTarget as Node | null;
    if (document.activeElement === e.target || to === input.current || panelRef.current?.contains(to)) return;
    setFocused(false);
    setActive(null);
    const q = withoutUnfinished(query);
    if (enabled && found) rememberSearch(q);
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>): boolean => {
    if (!open) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      // Past either end the field itself is current again.
      const next = at + (e.key === 'ArrowDown' ? 1 : at < 0 ? rows.length : -1);
      setActive(rows[next]?.id ?? null);
      return true;
    }
    if ((e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) && at >= 0) {
      e.preventDefault();
      take(rows[at]!);
      return true;
    }
    if (e.key === 'Escape') {
      setClosed(true);
      setActive(null);
      // Over a search the first press closes the list and keeps the words; the next one clears them. (The browser clears a search field by itself.)
      if (query.trim()) {
        e.preventDefault();
        return true;
      }
    }
    return false;
  };

  const field = enabled
    ? {
        role: 'combobox',
        'aria-autocomplete': 'list' as const,
        'aria-expanded': open,
        'aria-controls': open ? `${id}-list` : undefined,
        'aria-activedescendant': open && at >= 0 ? optionId(at) : undefined,
      }
    : null;
  const listeners = {
    onFocus: () => {
      setFocused(true);
      // A search is there already: the results are what matters, not a list over them (a click on an author ends here too).
      setClosed(!!query.trim());
    },
    onInput: () => {
      setClosed(false);
      setActive(null);
    },
  };

  const recents = open && rows[0]!.kind === 'recent';
  const panel = open ? (
    <div
      ref={panelRef}
      data-suggestions
      onBlur={leave}
      // A press on a row must not take the keyboard out of the field.
      onMouseDown={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        input.current?.focus({ preventScroll: true });
        // After the focus, which opens it.
        setClosed(true);
      }}
      className="absolute top-full left-0 z-30 mt-1 max-h-[min(320px,60vh)] w-max max-w-[min(460px,calc(100vw-40px))] min-w-[max(100%,280px)] overflow-y-auto rounded-xl border border-line bg-panel p-1 shadow-pop"
    >
      {recents ? (
        <div className="flex h-8 items-center justify-between gap-3 pl-2.5">
          <span id={`${id}-title`} className="text-[12px] font-medium text-muted">
            {t('library.recentSearches')}
          </span>
          <Button
            size="xs"
            variant="ghost"
            aria-label={t('library.clearRecentLabel')}
            onClick={() => {
              clearRecentSearches();
              input.current?.focus({ preventScroll: true });
            }}
          >
            {t('library.clearRecent')}
          </Button>
        </div>
      ) : null}
      <ul id={`${id}-list`} role="listbox" aria-label={recents ? undefined : t('library.suggestions')} aria-labelledby={recents ? `${id}-title` : undefined}>
        {rows.map((r, i) => {
          const label = LABEL[r.kind];
          return (
            <li
              key={r.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === at}
              data-kind={r.kind}
              onClick={() => take(r)}
              className={cn(
                'relative flex h-8 cursor-default items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-fg select-none hover:bg-hover active:bg-active pointer-coarse:h-11 [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted',
                highlightCls,
                i === at && 'bg-active before:opacity-100 forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid',
              )}
            >
              <span aria-hidden className="contents">
                {ICON[r.kind]}
              </span>
              <span dir="auto" className="min-w-0 grow truncate">
                {label ? t(label, { name: r.label }) : r.label}
              </span>
              {r.count !== undefined ? (
                <span className="tabular shrink-0 text-[12px] text-muted">
                  <span aria-hidden>{fmtNumber(r.count)}</span>
                  <span className="sr-only">{t('common.posts', { count: r.count })}</span>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  ) : null;

  /** Show the list for what the field says now, also right after it got the focus. */
  const offer = () => setClosed(false);

  return { field, listeners, leave, onKey, offer, panel };
}
