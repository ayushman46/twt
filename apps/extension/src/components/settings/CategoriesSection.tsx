import { DEFAULT_CATEGORIES, FALLBACK_CATEGORY_ID, splitTerms } from '@twtdash/shared';
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { catName, useT } from '@/i18n';
import { createCategory, deleteCategory, updateCategory } from '@/lib/actions';
import { fmtNumber } from '@/lib/format';
import { send } from '@/lib/messages';
import type { Category } from '@/lib/types';
import { useLibrary } from '@/hooks/library';
import { announce } from '@/store/ui';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { Switch } from '@/components/ui/overlays';
import { Button, Input, cn } from '@/components/ui/primitives';
import { ConfirmDialog, Group, Row, Section } from './parts';

/** The words a built-in category already looks for, strongest first. */
function builtinTerms(id: string): string[] {
  const def = DEFAULT_CATEGORIES.find((c) => c.id === id);
  if (!def) return [];
  return ([3, 2, 1] as const).flatMap((w) => splitTerms(def.terms[w])).map((s) => s.replace(/\*$/, ''));
}

const BUILTIN_PREVIEW = 8;
const ICON_BTN = 'grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-4';

function CategoryRow({
  c,
  count,
  open,
  onToggle,
  onMove,
  canUp,
  canDown,
  onChanged,
}: {
  c: Category;
  count: number;
  open: boolean;
  onToggle: () => void;
  onMove: (dir: -1 | 1) => void;
  canUp: boolean;
  canDown: boolean;
  onChanged: () => void;
}) {
  const t = useT();
  // Built-in names show translated; typing a new name stores it as a rename.
  const shownName = catName(c);
  const [name, setName] = useState(shownName);
  const [keywords, setKeywords] = useState(c.keywords);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    setName(shownName);
    setKeywords(c.keywords);
  }, [c, shownName]);
  const isOther = c.id === FALLBACK_CATEGORY_ID;
  const panelId = useId();
  const nameId = useId();
  const keywordsId = useId();
  const terms = c.builtin && open ? builtinTerms(c.id) : [];

  const saveName = () => {
    const next = name.trim();
    if (!next) setName(shownName);
    else if (next !== shownName) void updateCategory(c.id, { name: next });
  };
  const saveKeywords = () => {
    if (keywords === c.keywords) return;
    void updateCategory(c.id, { keywords }).then(() => {
      onChanged();
      toast.success(t('settings.keywordsSaved'));
    });
  };

  return (
    <div data-cat-row={c.id}>
      <div className={cn('group -mx-3 grid h-10 grid-cols-[1fr_auto] items-center gap-2 rounded-lg pr-3 transition-colors duration-150', open ? 'rounded-b-none bg-tile' : 'hover:bg-hover')}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={panelId}
          className="flex h-10 min-w-0 items-center gap-2.5 rounded-lg px-3 text-left focus-visible:-outline-offset-2"
        >
          <CategoryGlyph category={c} className={cn('shrink-0 text-[16px] text-muted', !c.enabled && 'opacity-50')} />
          <span className={cn('min-w-0 truncate text-[13px] font-medium', c.enabled ? 'text-fg' : 'text-muted')}>{shownName}</span>
          <span className="shrink-0 text-[13px] text-muted tabular-nums">{fmtNumber(count)}</span>
          <ChevronDown aria-hidden className={cn('size-3.5 shrink-0 text-muted transition-transform duration-150', open && 'rotate-180')} />
        </button>
        <div className="flex items-center gap-1">
          {!isOther ? (
            <span role="group" aria-label={t('settings.categoryOrder')} className="flex items-center opacity-0 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 max-sm:hidden pointer-coarse:opacity-100">
              <button type="button" className={ICON_BTN} disabled={!canUp} onClick={() => onMove(-1)} aria-label={`${t('settings.moveUp')} · ${shownName}`} title={t('settings.moveUp')}>
                <ArrowUp />
              </button>
              <button type="button" className={ICON_BTN} disabled={!canDown} onClick={() => onMove(1)} aria-label={`${t('settings.moveDown')} · ${shownName}`} title={t('settings.moveDown')}>
                <ArrowDown />
              </button>
            </span>
          ) : null}
          {!isOther ? (
            <span className="ml-1 flex">
              <Switch label={shownName} checked={c.enabled} onCheckedChange={(v) => void updateCategory(c.id, { enabled: v }).then(onChanged)} />
            </span>
          ) : null}
        </div>
      </div>

      {open ? (
        <div id={panelId} className="-mx-3 mb-2 space-y-4 rounded-b-lg bg-tile px-3 pt-2 pb-4 sm:pl-[38px]">
          {isOther ? (
            <p className="text-[13px] leading-5 text-muted">{t('settings.otherNote')}</p>
          ) : (
            <>
              <div>
                <label htmlFor={nameId} className="mb-1.5 block text-[13px] font-medium text-fg-2">
                  {t('settings.nameLabel')}
                </label>
                <Input
                  id={nameId}
                  data-cat-name
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  onBlur={saveName}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  className="max-w-sm"
                />
              </div>
              {terms.length ? (
                <div>
                  <div className="mb-1 text-[13px] font-medium text-fg-2">{t('settings.builtinKeywords')}</div>
                  <p className="text-[13px] leading-5 text-muted">
                    {terms.slice(0, BUILTIN_PREVIEW).join(', ')}
                    {terms.length > BUILTIN_PREVIEW ? ` ${t('settings.builtinKeywordsMore', { count: terms.length - BUILTIN_PREVIEW })}` : ''}
                  </p>
                </div>
              ) : null}
              <div>
                <label htmlFor={keywordsId} className="mb-1.5 block text-[13px] font-medium text-fg-2">
                  {c.builtin ? t('settings.extraKeywords') : t('settings.keywordsLabel')}
                </label>
                <Input
                  id={keywordsId}
                  data-cat-keywords
                  value={keywords}
                  onChange={(e) => setKeywords(e.target.value)}
                  onBlur={saveKeywords}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  placeholder={t('settings.keywordsCustom')}
                  aria-describedby={`${keywordsId}-help`}
                />
                <p id={`${keywordsId}-help`} className="mt-1.5 text-[13px] leading-5 text-muted">
                  {t('settings.keywordsHelp')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="flex gap-2 sm:hidden">
                  <Button size="sm" variant="outline" disabled={!canUp} onClick={() => onMove(-1)}>
                    <ArrowUp /> {t('settings.moveUp')}
                  </Button>
                  <Button size="sm" variant="outline" disabled={!canDown} onClick={() => onMove(1)}>
                    <ArrowDown /> {t('settings.moveDown')}
                  </Button>
                </span>
                {!c.builtin ? (
                  <Button size="sm" variant="danger" className="-ml-2 max-sm:ml-auto" data-cat-delete onClick={() => setConfirming(true)}>
                    <Trash /> {t('settings.deleteCategory')}
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </div>
      ) : null}

      {confirming ? (
        <ConfirmDialog
          open
          onOpenChange={setConfirming}
          title={t('settings.deleteCategoryTitle', { name: shownName })}
          body={t('settings.deleteCategoryBody', { count })}
          confirmLabel={t('common.delete')}
          destructive
          onConfirm={async () => {
            await deleteCategory(c.id);
            toast(t('settings.categoryDeleted', { name: shownName }));
          }}
        />
      ) : null}
    </div>
  );
}

export function CategoriesSection() {
  const t = useT();
  const lib = useLibrary();
  const [name, setName] = useState('');
  const [keywords, setKeywords] = useState('');
  const [busy, setBusy] = useState(false);
  const [keepAi, setKeepAi] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  // Set when categories or keywords changed and the library hasn't been sorted since.
  const [dirty, setDirty] = useState(false);
  const keepId = useId();

  const categories = [...lib.categories].sort((a, b) => a.order - b.order);
  const movable = categories.filter((c) => c.id !== FALLBACK_CATEGORY_ID);

  const resort = async () => {
    setBusy(true);
    try {
      const r = await send('library/recategorize', { keepAi });
      setDirty(false);
      toast.success(r.updated ? t('settings.resorted', { count: r.updated }) : t('settings.alreadySorted'));
    } catch {
      toast.error(t('settings.resortFailed'));
    } finally {
      setBusy(false);
    }
  };

  const move = async (id: string, dir: -1 | 1) => {
    const from = movable.findIndex((c) => c.id === id);
    const to = from + dir;
    if (from < 0 || to < 0 || to >= movable.length) return;
    const next = [...movable];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved!);
    // Renumber from 0 so the order stays clean; "Other" always comes last.
    const writes = next.map((c, i) => (c.order === i ? null : updateCategory(c.id, { order: i })));
    const other = categories.find((c) => c.id === FALLBACK_CATEGORY_ID);
    if (other && other.order !== next.length) writes.push(updateCategory(other.id, { order: next.length }));
    await Promise.all(writes);
    announce(t('settings.categoryMoved', { name: catName(moved!), position: to + 1 }));
  };

  return (
    <Section title={t('settings.categories')} description={t('settings.categoriesDesc')}>
      <Group>
        <Row id="resort" stack label={t('settings.resortTitle')} description={dirty ? <span className="text-fg-2">{t('settings.sortAgainHint')}</span> : t('settings.resortDesc')}>
          <Button variant={dirty ? 'primary' : 'outline'} size="sm" loading={busy} onClick={() => void resort()}>
            {t('settings.resortNow')}
          </Button>
        </Row>
        <Row id="keep-ai" label={t('settings.keepAi')} description={t('settings.keepAiDesc')} htmlFor={keepId}>
          <Switch id={keepId} checked={keepAi} onCheckedChange={setKeepAi} />
        </Row>
      </Group>

      <Group title={t('settings.addCategory')}>
        <form
          data-setting="add-category"
          className="-mx-3 mt-1 grid gap-2 rounded-lg px-3 py-1.5 transition-colors duration-150 data-[found]:bg-accent-soft sm:grid-cols-[200px_1fr_auto]"
          onSubmit={async (e) => {
            e.preventDefault();
            const clean = name.trim();
            if (!clean) return;
            const cat = await createCategory({ name: clean, emoji: '', color: '#71717A', keywords });
            toast.success(t('settings.categoryAdded', { name: clean }));
            setName('');
            setKeywords('');
            setDirty(true);
            setOpenId(cat.id);
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('settings.newCategoryName')} aria-label={t('settings.categoryName')} />
          <Input value={keywords} onChange={(e) => setKeywords(e.target.value)} placeholder={t('settings.newCategoryKeywords')} aria-label={t('settings.keywordsLabel')} />
          <Button type="submit" variant="outline" disabled={!name.trim()}>
            <Plus /> {t('common.add')}
          </Button>
        </form>
      </Group>

      <Group title={t('settings.yourCategories')}>
        <div data-setting="categories">
        {categories.map((c) => {
          const i = movable.findIndex((m) => m.id === c.id);
          return (
            <CategoryRow
              key={c.id}
              c={c}
              count={lib.counts.categories.get(c.id) ?? 0}
              open={openId === c.id}
              onToggle={() => setOpenId(openId === c.id ? null : c.id)}
              onMove={(dir) => void move(c.id, dir)}
              canUp={i > 0}
              canDown={i >= 0 && i < movable.length - 1}
              onChanged={() => setDirty(true)}
            />
          );
        })}
        </div>
      </Group>
    </Section>
  );
}
