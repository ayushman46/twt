import { useId, type ReactNode } from 'react';
import { t, useT } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { RESOURCE_META, type Resource, type ResourceType } from '@/lib/resources';
import { withLibraryAddress } from '@/lib/url-state';
import { typeLabel } from '../ShelfWidget';
import { CheckMark } from '../TweetCard';
import { Button, cn } from '../ui/primitives';
import type { ShelfActions } from './PostsButton';
import { VirtualRows } from './VirtualRows';
import { COMPACT, FORMS, LoneItem } from './items';

/** Longer than this and the list is windowed; up to here plain CSS grid lets every cell take the height it needs. */
const WINDOW_AT = 60;
const keyOf = (r: Resource) => r.key;

/** The shelf's address: one kind or all of it, with the search as the library writes its own. */
export function shelfHref(type: ResourceType | 'all', q = '', show: ShowRead = 'all'): string {
  const hash = withLibraryAddress(type === 'all' ? '#/shelf' : `#/shelf/${RESOURCE_META[type].slug}`, { q, sort: 'saved' });
  return show === 'all' ? hash : `${hash}${hash.includes('?') ? '&' : '?'}show=${show}`;
}

/** Which links by whether they were read. In the address as `show=unread`. */
export type ShowRead = 'all' | 'unread' | 'read';
export function showFrom(hash: string): ShowRead {
  const v = new URLSearchParams(hash.split('?')[1] ?? '').get('show');
  return v === 'unread' || v === 'read' ? v : 'all';
}

/** Links being picked for the bar at the bottom. */
export interface Picking {
  on: boolean;
  keys: ReadonlySet<string>;
  toggle: (key: string, range: boolean) => void;
}

/** How many of a kind stand on the page before "Show all". */
export const peekOf = (type: ResourceType, compact: boolean) => (compact ? COMPACT : FORMS[type]).peek;

/** One link's place on the page. While picking, all of it is one checkbox, and nothing under that can be opened by mistake. */
function Slot({ r, box, picking, children }: { r: Resource; /** Where the box lies on a picture. */ box?: string; picking: Picking; children: ReactNode }) {
  const checked = picking.on && picking.keys.has(r.key);
  return (
    <div data-link={r.key} className={cn('relative isolate h-full min-w-0 rounded-lg', checked && 'bg-accent-soft shadow-[0_0_0_6px_var(--accent-soft)]')}>
      <div inert={picking.on || undefined} className={cn('h-full', picking.on && !box && 'pl-9')}>
        {children}
      </div>
      {picking.on ? (
        <button type="button" role="checkbox" aria-checked={checked} aria-label={t('shelf.selectLink', { title: r.title })} onClick={(e) => picking.toggle(r.key, e.shiftKey)} className={cn('group/sel absolute inset-0 z-20 rounded-lg outline-offset-1', checked && 'forced-colors:outline-2 forced-colors:outline-solid')}>
          <CheckMark checked={checked} className={cn('absolute', box ?? 'top-0.5 left-1')} />
        </button>
      ) : null}
    </div>
  );
}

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
export function OneOfEach({ items, hrefOf, actions, picking }: { items: readonly Resource[]; hrefOf: (type: ResourceType) => string; actions: ShelfActions; picking: Picking }) {
  const t = useT();
  return (
    <Frame title={t('shelf.oneOfEach')} count={items.length}>
      {(id) => (
        <div role="list" aria-labelledby={id} data-one-of-each>
          {items.map((r) => (
            <div key={r.key} role="listitem">
              <Slot r={r} picking={picking}>
                <LoneItem r={r} actions={actions} kind={typeLabel(r.type)} href={hrefOf(r.type)} />
              </Slot>
            </div>
          ))}
        </div>
      )}
    </Frame>
  );
}

/** One kind. */
export function ShelfSection({ type, items, compact, whole, onAll, actions, picking }: { type: ResourceType; items: readonly Resource[]; compact: boolean; /** The only kind on the page: show everything. */ whole: boolean; onAll: () => void; actions: ShelfActions; picking: Picking }) {
  const t = useT();
  const form = compact ? COMPACT : FORMS[type];
  const { Item } = form;
  const shown = whole ? items : items.slice(0, form.peek);
  const cell = (r: Resource) => (
    <Slot r={r} box={form.box} picking={picking}>
      <Item r={r} actions={actions} />
    </Slot>
  );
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
