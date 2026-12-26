/**
 * Point-and-click filters. Each one is a chip that a click removes, and "Add" opens a list of names under its row. All
 * of it only edits the search text, so the field, the address and a link say the same; the typed operators live
 * under "Advanced search".
 */
import { Check, ChevronRight, Film, Images, Link2, Plus, StickyNote, X } from 'lucide-react';
import { useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { catName, tOr, useLocale, useT, type ExtraKey, type MessageKey } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { HAS_AI } from '@/lib/build';
import { OPERATOR_HELP, operatorCount, queryFilters, resolveByName, withFilter, withoutFilter, type FilterKey, type ParsedQuery, type QueryFilter } from '@/lib/query';
import { collectionWord, findNamed } from '@/lib/search-suggest';
import { foldLine } from '@/lib/search-text';
import { liveAuthors, useLibrary } from '@/hooks/library';
import { highlightCls, PopoverContent } from '@/components/ui/overlays';
import { Button, Input, Select, cn } from '@/components/ui/primitives';
import { SAVED_OPTIONS, chipCls, hasOperator, savedOperator, setOperator, toggleOperator, withoutFilters } from './filter-text';

const HAS: Array<{ op: string; label: MessageKey; icon?: ReactNode }> = [
  { op: 'has:image', label: 'facet.image', icon: <Images /> },
  { op: 'has:video', label: 'facet.video', icon: <Film /> },
  { op: 'has:link', label: 'facet.link', icon: <Link2 /> },
  { op: 'has:note', label: 'facet.note', icon: <StickyNote /> },
];
const STATUS: typeof HAS = [
  { op: 'is:unread', label: 'nav.unread' },
  { op: 'is:starred', label: 'nav.starred' },
  { op: '-has:tags', label: 'library.noTags' },
  { op: '-has:collection', label: 'library.notInCollection' },
];

interface Choice {
  id: string;
  name: string;
  /** Said after the name: an @handle. */
  hint?: string;
  count: number;
}
const named = (c: Choice) => ({ names: c.hint ? [c.name, c.hint.slice(1)] : [c.name], count: c.count });

/** Names shown at once. Typing finds the rest. */
const LISTED = 50;

/** Row: a label on the left, the controls beside it. */
function Row({ label, id, children }: { label: string; id?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(84px,0.4fr)_1fr] items-start gap-3">
      <span id={id} className="pt-1 text-[13px] text-fg-2 pointer-coarse:pt-2">
        {label}
      </span>
      {children}
    </div>
  );
}

/** A chosen filter: its name, and a press removes it. */
function Chip({ label, onRemove }: { label: string; onRemove: () => void }) {
  const t = useT();
  return (
    <button type="button" data-chip onClick={onRemove} aria-label={t('library.removeFilter', { name: label })} className={cn(chipCls(true), 'relative max-w-full min-w-0 pr-2 pointer-coarse:h-9 pointer-coarse:after:absolute pointer-coarse:after:-inset-y-1 pointer-coarse:after:inset-x-0')}>
      <span dir="auto" className="min-w-0 truncate">
        {label}
      </span>
      <X aria-hidden className="shrink-0" />
    </button>
  );
}

/** The names of one kind, with a field over them. ↑/↓ move, Enter ticks and stays, Escape goes back to "Add". */
function Checklist({ label, choices, chosen, onToggle, onClose }: { label: string; choices: Choice[]; chosen: ReadonlySet<string>; onToggle: (c: Choice) => void; onClose: () => void }) {
  const t = useT();
  const id = useId();
  const [typed, setTyped] = useState('');
  const [at, setAt] = useState(0);
  const rows = useMemo(() => findNamed(choices, typed, named, LISTED), [choices, typed]);
  const current = Math.min(at, rows.length - 1);
  const list = useRef<HTMLUListElement>(null);
  const go = (i: number) => {
    setAt(i);
    list.current?.children[i]?.scrollIntoView({ block: 'nearest' });
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (rows.length) go((current + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (rows[current]) onToggle(rows[current]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };
  return (
    <div className="mt-1.5 rounded-lg border border-line p-1" data-checklist>
      <Input
        autoFocus
        role="combobox"
        aria-expanded
        aria-controls={`${id}-list`}
        aria-activedescendant={rows.length ? `${id}-${current}` : undefined}
        aria-autocomplete="list"
        aria-label={t('library.findIn', { name: label })}
        placeholder={t('library.typeName')}
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          setAt(0);
        }}
        onKeyDown={onKeyDown}
        autoComplete="off"
        spellCheck={false}
        className="h-8 border-transparent bg-transparent px-2 pointer-coarse:h-11 max-sm:text-[16px]"
      />
      <ul ref={list} id={`${id}-list`} role="listbox" aria-multiselectable aria-label={label} className="max-h-56 overflow-y-auto">
        {rows.map((c, i) => {
          const on = chosen.has(c.id);
          return (
            <li
              key={c.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={on}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setAt(i);
                onToggle(c);
              }}
              className={cn('relative flex h-8 cursor-default items-center gap-2 rounded-lg px-2 text-[13px] text-fg select-none hover:bg-hover active:bg-active pointer-coarse:h-11', highlightCls, i === current && 'bg-active before:opacity-100 forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-solid')}
            >
              <Check aria-hidden className={cn('size-3.5 shrink-0 text-accent', !on && 'invisible')} />
              <span dir="auto" className="min-w-0 grow truncate">
                {c.name}
                {c.hint ? <span className="text-muted"> {c.hint}</span> : null}
              </span>
              <span className="tabular shrink-0 text-[12px] text-muted">
                <span aria-hidden>{fmtNumber(c.count)}</span>
                <span className="sr-only">{t('common.posts', { count: c.count })}</span>
              </span>
            </li>
          );
        })}
      </ul>
      {rows.length ? null : (
        <p role="status" className="px-2 py-2 text-[13px] text-muted">
          {t('library.noNames')}
        </p>
      )}
    </div>
  );
}

interface GroupProps {
  label: string;
  filters: QueryFilter[];
  choices: Choice[];
  /** Two of them: posts with either, or with both. */
  either: boolean;
  /** The choice a filter stands for. undefined: a value typed by hand that names nothing exactly. */
  choiceOf: (f: QueryFilter) => Choice | undefined;
  onAdd: (c: Choice) => void;
  onRemove: (f: QueryFilter) => void;
}

function Group({ label, filters, choices, either, choiceOf, onAdd, onRemove }: GroupProps) {
  const t = useT();
  const labelId = useId();
  const [open, setOpen] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  const chosen = new Map(filters.flatMap((f) => (choiceOf(f) ? [[choiceOf(f)!.id, f] as const] : [])));
  return (
    <Row label={label} id={labelId}>
      <div role="group" aria-labelledby={labelId} className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {filters.map((f) => (
            <Chip
              key={f.start}
              label={choiceOf(f)?.name ?? f.value}
              onRemove={() => {
                onRemove(f);
                add.current?.focus();
              }}
            />
          ))}
          <button ref={add} type="button" aria-expanded={open} aria-label={t('library.addFilter', { name: label })} disabled={!choices.length} onClick={() => setOpen((o) => !o)} className={cn(chipCls(false), 'pointer-coarse:h-9 disabled:opacity-40')}>
            <Plus aria-hidden />
            {t('common.add')}
          </button>
          {filters.length > 1 ? <span className="text-[12px] text-muted">{t(either ? 'library.anyOfThese' : 'library.allOfThese')}</span> : null}
        </div>
        {open ? (
          <Checklist
            label={label}
            choices={choices}
            chosen={new Set(chosen.keys())}
            onToggle={(c) => (chosen.has(c.id) ? onRemove(chosen.get(c.id)!) : onAdd(c))}
            onClose={() => {
              setOpen(false);
              add.current?.focus();
            }}
          />
        ) : null}
      </div>
    </Row>
  );
}

interface FiltersProps {
  query: string;
  pq: ParsedQuery;
  setQuery: (q: string) => void;
  /** A row of the help was chosen (its `op`): the reader finishes it in the search box. */
  onPickOperator: (op: string) => void;
}

/** Its lists of names are made only while it is open. */
export function FiltersPopover({ onCloseAutoFocus, ...props }: FiltersProps & { onCloseAutoFocus?: (e: Event) => void }) {
  const t = useT();
  const [advanced, setAdvanced] = useState(false);
  return (
    <PopoverContent
      align="end"
      aria-label={t('library.filters')}
      onCloseAutoFocus={onCloseAutoFocus}
      // Escape in an open list of names closes that list first. Radix hears the key before the list does.
      onEscapeKeyDown={(e) => document.activeElement?.closest('[data-checklist]') && e.preventDefault()}
      className="max-h-[min(80vh,var(--radix-popover-content-available-height))] w-[min(420px,calc(100vw-24px))] overflow-y-auto p-4"
    >
      <Filters {...props} advanced={advanced} setAdvanced={setAdvanced} />
    </PopoverContent>
  );
}

function Filters({ query, pq, setQuery, onPickOperator, advanced, setAdvanced }: FiltersProps & { advanced: boolean; setAdvanced: (on: boolean) => void }) {
  const t = useT();
  const locale = useLocale();
  const { categories, collections, tags, authors, counts } = useLibrary();
  const advancedId = useId();
  const advancedButton = useId();
  const savedId = useId();
  const hasId = useId();
  const statusId = useId();
  const otherId = useId();
  const saved = savedOperator(query);
  const cleared = withoutFilters(pq);
  const active = operatorCount(pq) > 0 && cleared !== query.trim();

  const choices = useMemo(
    () => ({
      cat: categories.filter((c) => c.enabled).map((c): Choice => ({ id: c.id, name: catName(c), count: counts.categories.get(c.id) ?? 0 })),
      in: collections.map((c): Choice => ({ id: c.id, name: c.name, count: counts.collections.get(c.id) ?? 0 })),
      tag: tags.map(([name, count]): Choice => ({ id: name, name: `#${name}`, count })),
      from: liveAuthors(authors).map((a): Choice => ({ id: a.handle.toLowerCase(), name: a.name || `@${a.handle}`, hint: a.name ? `@${a.handle}` : undefined, count: a.count })),
    }),
    [categories, collections, tags, authors, counts, locale], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const all = queryFilters(query);
  // What the rows above it cannot say has a row of its own, as it was typed: `-tag:x`, `after:30d`, a side of an OR.
  const plain = (key: FilterKey) => all.filter((f) => f.key === key && !f.neg && !f.either);
  const shownAbove = new Set([...plain('cat'), ...plain('in'), ...plain('tag'), ...plain('from'), ...all.filter((f) => !f.either && !f.neg && f.key === 'saved')]);
  const toggles = new Set([...HAS, ...STATUS].map((x) => x.op));
  const other = all.filter((f) => !shownAbove.has(f) && !toggles.has(query.slice(f.start, f.end).toLowerCase()));

  const remove = (f: QueryFilter) => setQuery(withoutFilter(query, f));
  const group = (key: 'cat' | 'in' | 'tag' | 'from', label: string, either: boolean, choiceOf: GroupProps['choiceOf'], onAdd: GroupProps['onAdd']) => (
    <Group key={key} label={label} filters={plain(key)} choices={choices[key]} either={either} choiceOf={choiceOf} onAdd={onAdd} onRemove={remove} />
  );
  const chips = (list: typeof HAS, labelledBy: string) => (
    <div role="group" aria-labelledby={labelledBy} className="flex flex-wrap gap-1.5">
      {list.map((f) => {
        const on = hasOperator(query, f.op);
        return (
          <button key={f.op} type="button" aria-pressed={on} onClick={() => setQuery(toggleOperator(query, f.op))} className={cn(chipCls(on), 'pointer-coarse:h-9')}>
            {f.icon}
            {t(f.label)}
          </button>
        );
      })}
    </div>
  );

  return (
    <>
      <div className="space-y-3">
        {group('cat', t('common.category'), true, (f) => choices.cat.find((c) => c.id === resolveByName(f.value, categories)?.id), (c) => setQuery(withFilter(query, 'cat', c.id)))}
        {/* Quoted, it is that tag and not every tag that starts with it. */}
        {group('tag', t('common.tag'), false, (f) => (f.quoted ? choices.tag.find((c) => foldLine(c.id) === foldLine(f.value)) : undefined), (c) => setQuery(withFilter(query, 'tag', c.id, { exact: true })))}
        {group('in', t('common.collection'), false, (f) => choices.in.find((c) => c.id === resolveByName(f.value, collections)?.id), (c) => setQuery(withFilter(query, 'in', collectionWord(c, collections))))}
        {group('from', t('library.filterAuthor'), true, (f) => (f.quoted ? choices.from.find((c) => c.id === f.value.toLowerCase()) : undefined), (c) => setQuery(withFilter(query, 'from', c.id, { exact: true })))}
        <div className="grid grid-cols-[minmax(84px,0.4fr)_1fr] items-center gap-3">
          <label htmlFor={savedId} className="truncate text-[13px] text-fg-2">
            {t('library.filterSaved')}
          </label>
          <Select id={savedId} size="sm" value={saved} onChange={(e) => setQuery(setOperator(query, ['saved', 'saved_after'], e.target.value || null))} wrapperClassName="w-full" className={saved ? 'border-accent text-fg' : 'text-fg-2'}>
            {SAVED_OPTIONS.map((o) => (
              <option key={o.value} value={o.value === 'any' ? '' : o.value}>
                {t(o.label)}
              </option>
            ))}
            {/* A date or period typed by hand (saved:2026-01-01, saved:2w) stays selectable. */}
            {saved && !SAVED_OPTIONS.some((o) => o.value === saved) ? <option value={saved}>{t('library.saved.custom', { when: saved })}</option> : null}
          </Select>
        </div>
        <Row label={t('library.filterHas')} id={hasId}>
          {chips(HAS, hasId)}
        </Row>
        <Row label={t('library.filterStatus')} id={statusId}>
          {chips(STATUS, statusId)}
        </Row>
        {other.length ? (
          <Row label={t('library.filterOther')} id={otherId}>
            <div role="group" aria-labelledby={otherId} className="flex flex-wrap gap-1.5">
              {other.map((f) => (
                <Chip
                  key={f.start}
                  label={query.slice(f.start, f.end)}
                  onRemove={() => {
                    remove(f);
                    // Its button is gone, and with the last one the whole row: the keyboard goes to the next button that stays.
                    document.getElementById(advancedButton)?.focus();
                  }}
                />
              ))}
            </div>
          </Row>
        ) : null}
      </div>

      <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
        <button
          id={advancedButton}
          type="button"
          aria-expanded={advanced}
          aria-controls={advancedId}
          onClick={() => setAdvanced(!advanced)}
          className="-ml-1.5 inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[13px] font-medium text-fg-2 hover:bg-hover hover:text-fg active:bg-active pointer-coarse:h-11"
        >
          <ChevronRight aria-hidden className={cn('size-3.5 transition-transform motion-reduce:transition-none', advanced && 'rotate-90')} />
          {t('library.advanced')}
        </button>
        {active ? (
          <Button size="xs" variant="ghost" onClick={() => setQuery(cleared)}>
            {t('library.clearFilters')}
          </Button>
        ) : null}
      </div>
      <div id={advancedId} hidden={!advanced} className="mt-2">
        <p className="px-1.5 pb-1.5 text-[12px] text-muted">{t('library.operatorsHint')}</p>
        {OPERATOR_HELP.map((o) => (
          <button key={o.op} type="button" onClick={() => onPickOperator(o.op)} className="flex w-full items-center gap-3 rounded-lg px-1.5 py-1.5 text-left hover:bg-hover active:bg-active">
            <code className="w-36 shrink-0 truncate font-mono text-[12px] text-fg">{o.example}</code>
            <span className="min-w-0 text-[12px] text-muted">{tOr(`op.${o.op}` as ExtraKey, o.description).replace(HAS_AI ? '' : ', summary', '')}</span>
          </button>
        ))}
      </div>
    </>
  );
}
