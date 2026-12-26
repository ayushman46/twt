/** Reading and changing the filters inside a search: for the pills, the Filters popover and what the page says about them. */
import type { MessageKey } from '@/i18n';
import { operatorCount, queryFilters, withoutFilter, type ParsedQuery } from '@/lib/query';
import { cn } from '@/components/ui/primitives';

/** Presets of the Filters popover's "Saved" picker. Each one is the typed `saved:<value>` operator. */
export type SavedWithin = 'any' | '7d' | '30d' | '90d' | '1y';
export const SAVED_OPTIONS: Array<{ value: SavedWithin; label: MessageKey }> = [
  { value: 'any', label: 'library.saved.any' },
  { value: '7d', label: 'library.saved.7d' },
  { value: '30d', label: 'library.saved.30d' },
  { value: '90d', label: 'library.saved.90d' },
  { value: '1y', label: 'library.saved.1y' },
];

/** A toggle in the Filters popover: a hairline pill that takes the accent tint while it is on. */
export const chipCls = (on: boolean) =>
  cn(
    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors duration-150 [&_svg]:size-3.5',
    on ? 'border-transparent bg-accent-soft text-accent forced-colors:border-[Highlight]' : 'border-line-strong text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
  );

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const hasOperator = (query: string, op: string) => new RegExp(`(^|\\s)${escapeRe(op)}(?=\\s|$)`, 'i').test(query);

export function toggleOperator(query: string, op: string): string {
  const same = queryFilters(query).filter((f) => query.slice(f.start, f.end).toLowerCase() === op.toLowerCase());
  // From the end, so that what is left of the text keeps its place. An OR it was one side of goes with it.
  if (same.length) return same.reduceRight(withoutFilter, query);
  const re = new RegExp(`(^|\\s)${escapeRe(op)}(?=\\s|$)`, 'i');
  if (re.test(query)) return query.replace(re, ' ').replace(/\s+/g, ' ').trim();
  return `${query.trim()} ${op}`.trim();
}

/** The search with this operator begun at its end (`tag:`, `-`, `""`), for the reader to finish. `back`: how far before the end the typing goes on. */
export function beginOperator(query: string, op: string): { query: string; back: number } {
  const phrase = op.startsWith('"');
  const token = phrase ? '""' : op.startsWith('-') ? '-' : op;
  // A quote still open would take the operator in as more of its words.
  const open = (query.match(/"/g)?.length ?? 0) % 2 ? '"' : '';
  return { query: `${query.trim()}${open} ${token}`.trim(), back: phrase ? 1 : 0 };
}

/** The search without its `cat:` filters (not `-cat:`, nor one side of an OR), or only without those `drop` says. */
export function withoutCategories(query: string, drop: (value: string) => boolean = () => true): string {
  let q = query;
  // From the end, so that what is left of the text keeps its place.
  for (const f of queryFilters(query).reverse()) if (f.key === 'cat' && !f.neg && !f.either && drop(f.value)) q = withoutFilter(q, f);
  return q;
}

/** Replace every `key:value` for these keys with one new value (or none), where the first one stands. Not `-key:value`. Values with spaces are quoted. */
export function setOperator(query: string, keys: string[], value: string | null): string {
  const found = queryFilters(query).filter((f) => !f.neg && keys.includes(f.key));
  const [first, ...others] = found;
  if (!value) return found.reduceRight(withoutFilter, query).trim();
  const token = `${keys[0]}:${/\s/.test(value) ? `"${value}"` : value}`;
  if (!first) return `${query.trim()} ${token}`.trim();
  const rest = others.reduceRight(withoutFilter, query);
  return `${rest.slice(0, first.start)}${token}${rest.slice(first.end)}`.trim();
}

/** The raw value of the query's `saved:` operator ("7d", "2026-01-01"), or '' when there is none. */
export function savedOperator(query: string): string {
  const m = /(?:^|\s)saved(?:_after)?:(?:"([^"]*)"|(\S+))/i.exec(query);
  return (m?.[1] ?? m?.[2] ?? '').toLowerCase();
}

/** The query without its filters: every word and phrase stays, the hidden ones (-word, -"two words") too. */
export function withoutFilters(pq: ParsedQuery): string {
  const exclude = pq.exclude.map((w) => (pq.excludeExact.includes(w) ? `-"${w}"` : `-${w}`));
  // `"web apps" OR rust` is parsed apart from the plain words, but it is words all the same.
  const groups = pq.any.filter((group) => group.every((alt) => !operatorCount(alt))).map((group) => group.map((alt) => alt.raw).join(' OR '));
  return [pq.text, ...pq.phrases.map((p) => `"${p}"`), ...groups, ...exclude].join(' ').trim();
}
