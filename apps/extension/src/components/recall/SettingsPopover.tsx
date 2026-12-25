import { Check, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { catName, useT } from '@/i18n';
import { fmtNumber } from '@/lib/format';
import { CARDS_PER_DAY_OPTIONS, updateRecallPrefs, type RecallPrefs } from '@/lib/recall';
import type { Category } from '@/lib/types';
import { CategoryGlyph } from '../CategoryGlyph';
import { Popover, PopoverContent, PopoverTrigger, Tip } from '../ui/overlays';
import { Button, cn } from '../ui/primitives';
import { Segmented } from '../ui/segmented';

/** What Recall draws from, how much, and starting over. Also where the page explains itself. */
export function SettingsPopover({ prefs, categories, counts, onReset }: { prefs: RecallPrefs; categories: Category[]; counts: Map<string, number>; onReset: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const shown = categories.filter((c) => (counts.get(c.id) ?? 0) > 0 || prefs.categories.includes(c.id));
  const all = !prefs.categories.length;
  const toggle = (id: string) => {
    const current = all ? shown.map((c) => c.id) : prefs.categories;
    const next = current.includes(id) ? current.filter((x) => x !== id) : [...current, id];
    if (!next.length) return toast(t('recall.keepOne'), { description: t('recall.keepOneDesc') });
    void updateRecallPrefs({ categories: shown.every((c) => next.includes(c.id)) ? [] : next });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip label={t('recall.settings')} side="bottom">
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon" className="size-8 text-muted hover:text-fg" aria-label={t('recall.settings')}>
            <SlidersHorizontal />
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent align="end" aria-label={t('recall.settings')} className="w-[min(320px,calc(100vw-24px))] p-0">
        <div className="px-4 pt-4 pb-3">
          <p className="text-[13px] leading-5 text-muted">{t('recall.subtitle')}</p>
          <div className="mt-4 text-[13px] font-semibold text-fg">{t('recall.cardsPerDay')}</div>
          <p className="mt-0.5 text-[12px] text-muted">{t('recall.cardsPerDayDesc')}</p>
          <Segmented
            label={t('recall.cardsPerDay')}
            value={String(prefs.cardsPerDay)}
            onChange={(v) => void updateRecallPrefs({ cardsPerDay: Number(v) as (typeof CARDS_PER_DAY_OPTIONS)[number] })}
            options={CARDS_PER_DAY_OPTIONS.map((n) => ({ value: String(n), label: fmtNumber(n) }))}
            className="mt-3 flex w-full tabular-nums [&>button]:flex-1"
          />
        </div>
        <div className="px-4 pt-2 pb-2">
          <div className="flex items-center justify-between">
            <div className="text-[13px] font-semibold text-fg">{t('recall.categories')}</div>
            <button type="button" disabled={all} onClick={() => void updateRecallPrefs({ categories: [] })} className="rounded text-[12px] font-medium text-fg-2 underline-offset-2 hover:text-fg hover:underline disabled:text-muted disabled:no-underline">
              {all ? t('recall.allIncluded') : t('recall.includeAll')}
            </button>
          </div>
          <div className="scroll-area -mx-2 mt-2 max-h-56 px-0.5 pb-1">
            {shown.map((c) => {
              const on = all || prefs.categories.includes(c.id);
              return (
                <button key={c.id} type="button" role="checkbox" aria-checked={on} onClick={() => toggle(c.id)} className="flex min-h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors duration-150 hover:bg-hover focus-visible:-outline-offset-2">
                  <span className={cn('grid size-4 shrink-0 place-items-center rounded-[4px] border transition-colors', on ? 'border-transparent bg-accent-fill text-accent-fill-fg' : 'border-line-strong bg-panel')}>{on ? <Check className="size-3" strokeWidth={2.5} /> : null}</span>
                  <CategoryGlyph category={c} className="text-[14px] text-muted" />
                  <span className={cn('min-w-0 flex-1 truncate', on ? 'text-fg' : 'text-muted')}>{catName(c)}</span>
                  <span className="text-[12px] text-muted tabular-nums">{fmtNumber(counts.get(c.id) ?? 0)}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="border-t border-line p-2">
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onReset();
            }}
            className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-[13px] text-fg-2 transition-colors duration-150 hover:bg-hover hover:text-bad focus-visible:-outline-offset-2"
          >
            <RotateCcw className="size-3.5" /> {t('recall.resetData')}
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
