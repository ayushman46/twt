import { Search } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { searchLibrary } from '@/hooks/route';

/** For the first visits: what this is for, in one field. It goes after the first search (HomeView remembers). */
export function FirstSearch({ count, ready, onSearch }: { count: number; /** The whole library is there: before that the number would tick up. */ ready: boolean; onSearch: () => void }) {
  const t = useT();
  const [q, setQ] = useState('');
  const label = ready ? t('home.searchYours', { count: fmtNumber(count) }) : t('sidebar.search');
  return (
    <form
      role="search"
      data-first-search
      className="mt-5 max-w-[720px]"
      onSubmit={(e) => {
        e.preventDefault();
        if (!q.trim()) return;
        onSearch();
        searchLibrary(q.trim());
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
}
