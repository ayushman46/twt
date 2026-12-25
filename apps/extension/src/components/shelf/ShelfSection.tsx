import { ArrowLeft } from 'lucide-react';
import { useId } from 'react';
import { useT } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import type { Resource, ResourceType } from '@/lib/resources';
import { typeLabel } from '../ShelfWidget';
import { Button, cn } from '../ui/primitives';
import type { ShelfActions } from './PostsButton';
import { VirtualRows } from './VirtualRows';
import { COMPACT, FORMS } from './items';

/** Longer than this and the list is windowed; up to here plain CSS grid lets every cell take the height it needs. */
const WINDOW_AT = 60;
const keyOf = (r: Resource) => r.key;

/** One kind: its name on the left (above, when narrow), its things on the right. */
export function ShelfSection({ type, items, compact, whole, onAll, onBack, actions }: { type: ResourceType; items: readonly Resource[]; compact: boolean; /** The only kind on the page: show everything. */ whole: boolean; onAll: () => void; onBack: () => void; actions: ShelfActions }) {
  const t = useT();
  const id = useId();
  const form = compact ? COMPACT : FORMS[type];
  const { Item } = form;
  const shown = whole ? items : items.slice(0, form.peek);
  const name = typeLabel(type);
  return (
    <section aria-labelledby={id} className="grid gap-x-8 gap-y-4 @4xl:grid-cols-[152px_minmax(0,1fr)]">
      <div className="self-start @4xl:sticky @4xl:top-[calc(var(--spacing-under-bar)+16px)]">
        <h2 id={id} className="text-[19px] leading-[26px] font-semibold tracking-[-0.014em] text-fg @max-4xl:inline">
          {name}
        </h2>
        <p className="text-[13px] leading-5 text-muted tabular-nums @max-4xl:ml-2 @max-4xl:inline">
          {fmtNumber(items.length)}
        </p>
        {whole ? (
          <Button size="sm" variant="ghost" onClick={onBack} className="-ml-3 text-muted @max-4xl:float-right @max-4xl:-mr-3 @4xl:mt-2">
            <ArrowLeft /> {t('shelf.allKinds')}
          </Button>
        ) : null}
      </div>
      <div className="min-w-0">
        {shown.length > WINDOW_AT ? (
          <VirtualRows key={compact ? 'compact' : type} items={shown} getKey={keyOf} render={(r) => <Item r={r} actions={actions} />} minColWidth={form.min} height={form.height} gapX={form.gapX} gapY={form.gapY} label={name} />
        ) : (
          <div role="list" aria-label={name} className="grid" style={{ columnGap: form.gapX, rowGap: form.gapY, gridTemplateColumns: `repeat(auto-fill, minmax(min(${form.min}px, 100%), 1fr))` }}>
            {shown.map((r) => (
              <div key={r.key} role="listitem" className="min-w-0">
                <Item r={r} actions={actions} />
              </div>
            ))}
          </div>
        )}
        {shown.length < items.length ? (
          <Button size="sm" variant="ghost" onClick={onAll} className={cn('-ml-3 text-fg-2', form.gapY ? 'mt-4' : 'mt-1')} aria-label={t('shelf.showAllOf', { count: items.length, type: name })}>
            {t('ask.showAll', { count: items.length })}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
