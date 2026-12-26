import { DEFAULT_CATEGORIES, FALLBACK_CATEGORY_ID, splitTerms } from '@twtdash/shared';
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { catName, useT } from '@/i18n';
import { HAS_AI } from '@/lib/build';
import { editCategory, moveCategory, newCategory, removeCategory, sortAgain } from '@/lib/library-ops';
import { fmtNumber } from '@/lib/format';
import { send } from '@/lib/messages';
import type { Category } from '@/lib/types';
import { useLibrary } from '@/hooks/library';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { Switch } from '@/components/ui/overlays';
import { Button, Input, cn } from '@/components/ui/primitives';
import { ConfirmDialog, FOUND, Group, Row, Section } from './parts';
import { nothingMoved, setSortNeeded, useSortNeeded } from './sort-again';

/** The words a built-in category already looks for, strongest first. */
function builtinTerms(id: string): string[] {
  const def = DEFAULT_CATEGORIES.find((c) => c.id === id);
  if (!def) return [];
  return ([3, 2, 1] as const).flatMap((w) => splitTerms(def.terms[w])).map((s) => s.replace(/\*$/, ''));
}

const BUILTIN_PREVIEW = 8;
const ICON_BTN = 'grid size-7 shrink-0 place-items-center rounded-md text-muted transition-colors hover:bg-hover hover:text-fg active:bg-active disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-4';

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
  // Each field follows only its own stored value: saving one must not reset the other while it is being typed in.
  useEffect(() => setName(shownName), [shownName]);
  useEffect(() => setKeywords(c.keywords), [c.keywords]);
  const isOther = c.id === FALLBACK_CATEGORY_ID;
  const panelId = useId();
  const nameId = useId();
  const keywordsId = useId();
  const terms = c.builtin && open ? builtinTerms(c.id) : [];

  const saveName = () => {
    const next = name.trim();
    if (!next) setName(shownName);
    else if (next !== shownName) void editCategory(c.id, { name: next }, t('settings.categoryRenamed', { from: shownName, to: next }));
  };
  const saveKeywords = () => {
    if (keywords === c.keywords) return;
    void editCategory(c.id, { keywords }, t('settings.keywordsSaved')).then(onChanged);
  };

  return (
    <div data-cat-row={c.id}>
      <div className={cn('group grid h-11 grid-cols-[1fr_auto] items-center gap-2 pr-4 transition-colors duration-150 has-[>button:active]:bg-tile-active has-[>button:active]:duration-0', open ? 'bg-tile-hover' : 'hover:bg-tile-hover')}>
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={panelId}
          className="flex h-11 min-w-0 items-center gap-2.5 rounded-xl px-4 text-left focus-visible:-outline-offset-2"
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
              <Switch label={shownName} checked={c.enabled} onCheckedChange={(v) => void editCategory(c.id, { enabled: v }, t(v ? 'settings.categoryOn' : 'settings.categoryOff', { name: shownName })).then(onChanged)} />
            </span>
          ) : null}
        </div>
      </div>

      {open ? (
        <div id={panelId} className="space-y-4 bg-tile-hover px-4 pt-1.5 pb-5 sm:pl-[42px]">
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
                  {t(HAS_AI ? 'settings.keywordsHelp' : 'settings.keywordsHelpPlain')}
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
          onConfirm={() => removeCategory(c.id, shownName)}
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
  // Adding waits for a running "Sort again": a second Enter meanwhile must not add the category twice.
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);
  const [keepAi, setKeepAi] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);
  // Categories or keywords changed and the library hasn't been sorted since.
  const dirty = useSortNeeded();
  const keepId = useId();
  const topButton = useRef<HTMLButtonElement>(null);
  const reminderButton = useRef<HTMLButtonElement>(null);
  const pressed = useRef<'top' | 'reminder' | null>(null);
  // A busy button drops keyboard focus, and the reminder goes away once sorted: put focus back, without scrolling.
  useEffect(() => {
    if (busy || !pressed.current) return;
    const button = (pressed.current === 'reminder' && reminderButton.current) || topButton.current;
    pressed.current = null;
    if (!document.activeElement || document.activeElement === document.body) button?.focus({ preventScroll: true });
  }, [busy]);

  const categories = [...lib.categories].sort((a, b) => a.order - b.order);
  const movable = categories.filter((c) => c.id !== FALLBACK_CATEGORY_ID);
  // With no posts yet there is nothing to sort: the first ones come in under the new categories.
  const changed = () => {
    if (lib.loading || lib.counts.total) setSortNeeded(true);
  };

  // Undo of "Sort again" needs the library as it was, all of it.
  const libReady = !lib.loading && !lib.partial;
  const resort = async (from: 'top' | 'reminder') => {
    if (!libReady) return;
    pressed.current = from;
    setBusy(true);
    try {
      const updated = await sortAgain(lib.bookmarks, async () => (await send('library/recategorize', { keepAi })).updated);
      setSortNeeded(false);
      if (!updated) {
        const { text, done } = nothingMoved(lib.bookmarks, keepAi);
        (done ? toast.success : toast)(text);
      }
    } catch {
      toast.error(t('settings.resortFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title={t('settings.categories')} description={t('settings.categoriesDesc')}>
      {/* The reminder row is often below the fold: screen readers hear it when it appears (the region is there before its text). */}
      <p role="status" className="sr-only">
        {dirty ? t('settings.sortAgainHint') : ''}
      </p>
      <Group>
        <Row id="resort" stack label={t('settings.resortTitle')} description={t('settings.resortDesc')}>
          <Button ref={topButton} variant="outline" size="sm" loading={busy} disabled={!libReady} onClick={() => void resort('top')}>
            {t('settings.resortNow')}
          </Button>
        </Row>
        {HAS_AI ? (
          <Row id="keep-ai" label={t('settings.keepAi')} description={t('settings.keepAiDesc')} htmlFor={keepId}>
            <Switch id={keepId} checked={keepAi} onCheckedChange={setKeepAi} />
          </Row>
        ) : null}
      </Group>

      <Group title={t('settings.addCategory')} plain>
        <form
          data-setting="add-category"
          className="-mx-3 grid gap-2 rounded-lg px-3 py-1.5 transition-colors duration-150 data-[found]:bg-accent-soft @min-[520px]:grid-cols-[200px_1fr_auto]"
          onSubmit={async (e) => {
            e.preventDefault();
            const clean = name.trim();
            if (!clean || addingRef.current) return;
            addingRef.current = true;
            setAdding(true);
            try {
              const cat = await newCategory({ name: clean, emoji: '', color: '#71717A', keywords });
              setName('');
              setKeywords('');
              changed();
              setOpenId(cat.id);
            } catch {
              toast.error(t('ops.changeFailed'));
            } finally {
              addingRef.current = false;
              setAdding(false);
            }
          }}
        >
          <Input value={name} readOnly={adding} onChange={(e) => setName(e.target.value)} placeholder={t('settings.newCategoryName')} aria-label={t('settings.categoryName')} />
          <Input value={keywords} readOnly={adding} onChange={(e) => setKeywords(e.target.value)} placeholder={t('settings.newCategoryKeywords')} aria-label={t('settings.keywordsLabel')} />
          <Button type="submit" variant="outline" loading={adding} disabled={!name.trim()}>
            {adding ? null : <Plus />} {t('common.add')}
          </Button>
        </form>
      </Group>

      <Group title={t('settings.yourCategories')}>
        <div data-setting="categories" className={cn(FOUND, '-mx-4 divide-y divide-line data-[found]:px-0')}>
          {categories.map((c) => {
            const i = movable.findIndex((m) => m.id === c.id);
            return (
              <CategoryRow
                key={c.id}
                c={c}
                count={lib.counts.categories.get(c.id) ?? 0}
                open={openId === c.id}
                onToggle={() => setOpenId(openId === c.id ? null : c.id)}
                onMove={(dir) => void moveCategory(c.id, dir)}
                canUp={i > 0}
                canDown={i >= 0 && i < movable.length - 1}
                onChanged={changed}
              />
            );
          })}
        </div>
        {dirty ? (
          <Row id="sort-needed" stack label={t('settings.sortAgainHint')}>
            <Button ref={reminderButton} variant="primary" size="sm" loading={busy} disabled={!libReady} onClick={() => void resort('reminder')}>
              {t('settings.resortNow')}
            </Button>
          </Row>
        ) : null}
      </Group>
    </Section>
  );
}
