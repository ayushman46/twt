import { useId, type ReactNode } from 'react';
import { useT } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { RESOURCE_META, type Resource, type ResourceType } from '@/lib/resources';
import { withLibraryAddress } from '@/lib/url-state';
import { typeLabel } from '../ShelfWidget';
import { Button, cn } from '../ui/primitives';
import type { ShelfActions } from './PostsButton';
import { VirtualRows } from './VirtualRows';
import { COMPACT, FORMS, LoneItem } from './items';

/** Longer than this and the list is windowed; up to here plain CSS grid lets every cell take the height it needs. */
const WINDOW_AT = 60;
const keyOf = (r: Resource) => r.key;

/** The shelf's address: one kind or all of it, with the search as the library writes its own. */
export const shelfHref = (type: ResourceType | 'all', q = '') => withLibraryAddress(type === 'all' ? '#/shelf' : `#/shelf/${RESOURCE_META[type].slug}`, { q, sort: 'saved' });

/** A name and a count on the left (above, when narrow), the things on the right. `--shelf-top` is where the strip above ends. */
function Frame({ title, count, children }: { title: string; count: number; children: (titleId: string) => ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="grid gap-x-8 gap-y-4 @4xl:grid-cols-[152px_minmax(0,1fr)]">
      <div className="self-start @4xl:sticky @4xl:top-[calc(var(--shelf-top)+16px)]">
        <h2 id={id} className="text-title text-fg @max-4xl:inline">
          {title}
        </h2>
        <p className="text-[13px] leading-5 text-muted tabular-nums @max-4xl:ml-2 @max-4xl:inline">{fmtNumber(count)}</p>
      </div>
      <div className="min-w-0">{children(id)}</div>
    </section>
  );
}

/** The kinds with a single link share one section at the end, a line each. */
export function OneOfEach({ items, query, actions }: { items: readonly Resource[]; query: string; actions: ShelfActions }) {
  const t = useT();
  return (
    <Frame title={t('shelf.oneOfEach')} count={items.length}>
      {(id) => (
        <div role="list" aria-labelledby={id} data-one-of-each>
          {items.map((r) => (
            <div key={r.key} role="listitem">
              <LoneItem r={r} actions={actions} kind={typeLabel(r.type)} href={shelfHref(r.type, query)} />
            </div>
          ))}
        </div>
      )}
    </Frame>
  );
}

/** One kind. */
export function ShelfSection({ type, items, compact, whole, onAll, actions }: { type: ResourceType; items: readonly Resource[]; compact: boolean; /** The only kind on the page: show everything. */ whole: boolean; onAll: () => void; actions: ShelfActions }) {
  const t = useT();
  const form = compact ? COMPACT : FORMS[type];
  const { Item } = form;
  const shown = whole ? items : items.slice(0, form.peek);
  const cell = (r: Resource) => <Item r={r} actions={actions} />;
  const name = typeLabel(type);
  return (
    <Frame title={name} count={items.length}>
      {() => (
        <>
          <div className={form.around}>
            {shown.length > WINDOW_AT ? (
              <VirtualRows key={compact ? 'compact' : type} items={shown} getKey={keyOf} render={cell} minColWidth={form.min} height={form.height} gapX={form.gapX} gapY={form.gapY} label={name} />
            ) : (
              <div role="list" aria-label={name} className={cn('grid', form.grid)} style={{ columnGap: form.gapX, rowGap: form.gapY, gridTemplateColumns: form.grid ? undefined : `repeat(auto-fill, minmax(min(${form.min}px, 100%), 1fr))` }}>
                {shown.map((r) => (
                  <div key={r.key} role="listitem" className="min-w-0">
                    {cell(r)}
                  </div>
                ))}
              </div>
            )}
          </div>
          {shown.length < items.length ? (
            <Button size="sm" variant="ghost" onClick={onAll} className={cn('-ml-3 text-fg-2', form.gapY ? 'mt-4' : 'mt-1')} aria-label={t('shelf.showAllOf', { count: items.length, type: name })}>
              {t('ask.showAll', { count: items.length })}
            </Button>
          ) : null}
        </>
      )}
    </Frame>
  );
}
