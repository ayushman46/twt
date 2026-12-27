import type { useT } from '@/i18n';
import type { Correction } from '@/lib/scan-search';

/** One sentence when the posts are not quite what was typed: some of the words, another spelling, or related words. The same wherever posts are searched for. */
export function closeNote(t: ReturnType<typeof useT>, { partial, corrections, related }: { partial: boolean; corrections: Correction[]; related: Correction[] }): string {
  const typed = (list: Correction[]) => list.map((c) => c.typed).join(', ');
  return [
    corrections.length ? t('library.corrected', { typed: typed(corrections), used: corrections.flatMap((c) => c.used.slice(0, 2)).join(', ') }) : '',
    related.length
      ? t(partial ? 'library.relatedSome' : 'library.related', { typed: typed(related), used: [...new Set(related.flatMap((c) => c.used.slice(0, 2)))].slice(0, 4).join(', ') })
      : partial && !corrections.length
        ? t('library.partialMatch')
        : '',
  ]
    .filter(Boolean)
    .join(' ');
}
