import { Search, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useT } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { searchLibrary } from '@/hooks/route';
import { Button } from '@/components/ui/primitives';
import type { FirstWord } from './first-find';

/**
 * For the first visits: what this is for, in one field. It goes after the first search (HomeView remembers).
 * `find`: once, right after the first import, it also says how and offers words from the person's own posts.
 */
export function FirstSearch({ count, ready, onSearch, find }: { count: number; /** The whole library is there: before that the number would tick up. */ ready: boolean; onSearch: () => void; find?: { /** Undefined until the whole library has been read. */ words: FirstWord[] | undefined; onClose: () => void } }) {
  const t = useT();
  const [q, setQ] = useState('');
  const titleId = useId();
  const tryId = useId();
  const label = ready ? t('home.searchYours', { count: fmtNumber(count) }) : t('sidebar.search');
  const search = (text: string) => {
    if (!text.trim()) return;
    onSearch();
    searchLibrary(text.trim());
  };
  const form = (
    <form
      role="search"
      data-first-search
      className={find && 'mt-3'}
      onSubmit={(e) => {
        e.preventDefault();
        search(q);
      }}
    >
      <label className="relative block">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" />
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          aria-label={label}
          placeholder={label}
          enterKeyHint="search"
          autoComplete="off"
          className="h-11 w-full rounded-lg border border-line-strong bg-panel pr-3 pl-10 text-[16px] text-fg outline-none placeholder:text-muted focus:border-accent focus:shadow-[inset_0_0_0_1px_var(--accent)] sm:text-[15px]"
        />
      </label>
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
