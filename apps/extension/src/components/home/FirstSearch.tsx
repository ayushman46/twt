import { Search, X } from 'lucide-react';
import { useDeferredValue, useId, useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { bestPosts } from '@/lib/best-posts';
import { fmtNumber } from '@/lib/format';
import { parseQuery } from '@/lib/query';
import { useLibrary } from '@/hooks/library';
import { navigate, searchLibrary } from '@/hooks/route';
import { withLibraryAddress } from '@/lib/url-state';
import { highlightRegex } from '@/components/TweetText';
import { useUi } from '@/store/ui';
import { Button, cn } from '@/components/ui/primitives';
import type { FirstWord } from './first-find';
import { FoundPosts } from './FoundPosts';

/** Posts under the field. The Library has the rest. */
const FOUND = 5;

/**
 * What Home is for, in one field: finding a post. It is there on every visit.
 * `find`: once, right after the first import, it also says how and offers words from the person's own posts.
 */
export function FirstSearch({ count, ready, onSearch, find }: { count: number; /** The whole library is there: before that the number would tick up. */ ready: boolean; onSearch: () => void; find?: { /** Undefined until the whole library has been read. */ words: FirstWord[] | undefined; onClose: () => void } }) {
  const t = useT();
  const lib = useLibrary();
  const [q, setQ] = useState('');
  /** The list may be open: the focus is in the field, and Esc has not closed it. */
  const [open, setOpen] = useState(false);
  /** The row the arrow keys are on; -1 is the field itself. */
  const [at, setAt] = useState(-1);
  const typed = useDeferredValue(q);
  // One letter finds most of the library.
  const found = useMemo(() => (open && typed.trim().length > 1 ? bestPosts(typed, lib, FOUND) : undefined), [open, typed, lib]);
  const mark = useMemo(() => highlightRegex(parseQuery(typed).highlight), [typed]);
  const listId = useId();
  const listed = !!found && q.trim().length > 1;
  const rows = found?.posts.length ? found.posts.length + 1 : 0;
  const titleId = useId();
  const tryId = useId();
  const label = ready ? t('home.searchYours', { count: fmtNumber(count) }) : t('sidebar.search');
  const search = (text: string) => {
    if (!text.trim()) return;
    onSearch();
    // What "Show all" counts is what it opens: with nothing outside the Archive, the Archive.
    if (listed && found.archived && text === q) navigate(withLibraryAddress('#/library/archived', { q: text.trim(), sort: 'saved' }));
    else searchLibrary(text.trim());
  };
  const pick = (post?: string) => {
    setOpen(false);
    if (post) useUi.getState().openDetail(post);
    else search(q);
  };
  const form = (
    <form
      role="search"
      data-first-search
      className={cn('relative', find && 'mt-3')}
      onBlur={() => setOpen(false)}
      onSubmit={(e) => {
        e.preventDefault();
        // Enter pressed before the rows caught up with the typing means the search.
        if (listed && typed === q && at >= 0 && at < rows) pick(found.posts[at]?.id);
        else pick();
      }}
    >
      <label className="relative block">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" />
        <input
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
            setAt(-1);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !listed) return;
            if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows) {
              e.preventDefault();
              // Round through the field, as in the address bar.
              setAt(((at + 1 + (e.key === 'ArrowDown' ? 1 : -1) + rows + 1) % (rows + 1)) - 1);
            } else if (e.key === 'Escape') {
              // The first Esc puts the list away and keeps the words.
              e.preventDefault();
              e.stopPropagation();
              setOpen(false);
            }
          }}
          role="combobox"
          aria-expanded={listed}
          aria-controls={listed ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={listed && at >= 0 && at < rows ? `${listId}-${at}` : undefined}
          aria-label={label}
          placeholder={label}
          enterKeyHint="search"
          autoComplete="off"
          className="h-11 w-full rounded-lg border border-line-strong bg-panel pr-11 pl-10 text-[16px] text-fg outline-none placeholder:text-muted focus:border-accent focus:shadow-[inset_0_0_0_1px_var(--accent)] sm:text-[15px] [&::-webkit-search-cancel-button]:hidden"
        />
      </label>
      {q ? (
        <button
          type="button"
          aria-label={t('library.clearSearch')}
          // The focus stays in the field.
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            setQ('');
            setAt(-1);
            e.currentTarget.form?.querySelector('input')?.focus();
          }}
          className="absolute top-1.5 right-1.5 grid size-8 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg"
        >
          <X aria-hidden className="size-4" />
        </button>
      ) : null}
      {listed ? <FoundPosts id={listId} found={found} typed={typed} mark={mark} at={at} onPick={pick} /> : null}
    </form>
  );
  // The field keeps its place in the tree: the help may come while someone is typing in it.
  return (
    <section data-first-find={find && ''} aria-labelledby={find && titleId} className="mt-5 max-w-[720px]">
      {find ? (
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={titleId} className="text-section text-fg">
              {t('home.findTitle')}
            </h2>
            <p className="mt-0.5 text-[13px] leading-5 text-pretty text-muted">{t('home.findHint')}</p>
          </div>
          <Button size="icon" variant="ghost" className="-mt-1 -mr-1 shrink-0" onClick={find.onClose} aria-label={t('home.findHide')} title={t('home.findHide')}>
            <X />
          </Button>
        </div>
      ) : null}
      {form}
      {find && !find.words ? <div aria-hidden className="mt-3 h-8 max-sm:h-19" /> : null}
      {find?.words?.length ? (
        <div role="group" aria-labelledby={tryId} className="mt-3 flex flex-wrap items-center gap-2">
          <span id={tryId} className="text-[13px] leading-5 text-muted">
            {t('home.findTry')}
          </span>
          {find.words.map((w) => (
            <Button key={w.q} size="sm" variant="outline" data-first-word={w.q} className="max-w-full min-w-0 max-sm:h-11" onClick={() => search(w.q)}>
              <span className="truncate">{w.person ? t('home.findBy', { name: w.label }) : w.label}</span>
            </Button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
