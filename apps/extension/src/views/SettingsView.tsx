import { AI_BATCH_SIZE, AI_MODELS, BRAND, DEFAULT_CATEGORIES, FALLBACK_CATEGORY_ID, NVIDIA_KEY_PREFIX, NVIDIA_KEYS_URL, PRO_PRICES, UPDATE_HELP_URL, splitTerms, type PriceCurrency } from '@twtdash/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDown, ArrowUp, Check, ChevronDown, Download, ExternalLink, FileUp, Keyboard, Lock, Monitor, Moon, Plus, RefreshCw, Sun, Trash } from 'lucide-react';
import { useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react';
import { toast } from 'sonner';
import { browser } from 'wxt/browser';
import { catName, getFormatLocale, getLocale, LANGUAGES, resolveLocale, rich, setLocale, useT, type LanguagePref, type MessageKey } from '@/i18n';
import { numberFormat } from '@/i18n/core';
import { createCategory, deleteCategory, updateCategory } from '@/lib/actions';
import { aiReady } from '@/lib/ai-config';
import { db } from '@/lib/db';
import { copyMarkdown, exportCsv, exportJson, exportMarkdown, exportObsidian, importJson } from '@/lib/export';
import { fmtDate, fmtLongDate, fmtNumber } from '@/lib/format';
import { activateLicense, validateLicense } from '@/lib/license';
import { send } from '@/lib/messages';
import { usePaintMark } from '@/lib/perf';
import { browserEnv, formatMoney, proPriceLabels, resolveCurrency } from '@/lib/pricing';
import type { Settings, ViewMode } from '@/lib/storage';
import type { Category } from '@/lib/types';
import { availableUpdate, canCheckForUpdates, checkForUpdate, currentVersion, EMPTY_UPDATE_STATE, updateStateItem, type UpdateState } from '@/lib/update-check';
import { syncRunText } from '@/lib/sync-text';
import { FLASH_KEY, wipeEverything, wipeSummary } from '@/lib/wipe';
import { navigate, type Route } from '@/hooks/route';
import { useLibrary } from '@/hooks/library';
import { announce, useUi } from '@/store/ui';
import { CategoryGlyph } from '@/components/CategoryGlyph';
import { setSidebarRail, useSidebarRail } from '@/components/Sidebar';
import { startSync } from '@/components/SyncControl';
import { Dialog, FieldLabelContext, Switch } from '@/components/ui/overlays';
import { Badge, Button, Input, Page, PageHeader, Select, cn } from '@/components/ui/primitives';
import { Segmented, type SegmentedOption } from '@/components/ui/segmented';

type Update = (patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)) => Promise<Settings>;

const SECTIONS: Array<{ id: string; label: MessageKey }> = [
  { id: 'general', label: 'settings.general' },
  { id: 'categories', label: 'settings.categories' },
  { id: 'ai', label: 'settings.aiFeatures' },
  { id: 'sync', label: 'settings.sync' },
  { id: 'data', label: 'settings.data' },
  { id: 'plan', label: 'settings.plan' },
  { id: 'about', label: 'settings.about' },
];

const openTab = (url: string) => window.open(url, '_blank', 'noopener');

/* ------------------------------------------------------------ Building blocks */

/** One settings tab: a 16px title, one muted sentence, then groups of rows. */
function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="animate-rise">
      <h2 className="text-section text-fg">{title}</h2>
      {description ? <p className="mt-1 max-w-[60ch] text-[14px] leading-5 text-muted">{description}</p> : null}
      <div className="mt-6 space-y-7">{children}</div>
    </section>
  );
}

/** A titled list of rows in one bordered panel, separated by hairlines. */
function Group({ title, children, className }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <div>
      {title ? <h3 className="mb-2 px-1 text-[13px] font-medium text-muted">{title}</h3> : null}
      <div className={cn('divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel', className)}>{children}</div>
    </div>
  );
}

/**
 * One setting: label and a muted sentence on the left, the control on the right.
 * `stack` puts a wide control (a segmented control, a long button) under the text on phones.
 */
function Row({ label, description, children, htmlFor, stack }: { label: ReactNode; description?: ReactNode; children?: ReactNode; htmlFor?: string; stack?: boolean }) {
  const labelId = useId();
  const Text = htmlFor ? 'label' : 'div';
  return (
    <div className={cn('grid min-h-14 items-center gap-x-6 gap-y-2.5 px-4 py-3', stack ? 'grid-cols-1 sm:grid-cols-[1fr_auto]' : 'grid-cols-[1fr_auto]')}>
      <Text {...(htmlFor ? { htmlFor } : {})} className="min-w-0">
        <span id={labelId} className="block text-[14px] leading-5 font-medium text-fg">
          {label}
        </span>
        {description ? <span className="mt-0.5 block text-[13px] leading-5 text-muted">{description}</span> : null}
      </Text>
      {children ? (
        // Switches and segmented controls inside are named by this row's label.
        <FieldLabelContext.Provider value={labelId}>
          <div className={cn('flex min-w-0 items-center gap-2', stack ? 'sm:justify-self-end' : 'justify-self-end')}>{children}</div>
        </FieldLabelContext.Provider>
      ) : null}
    </div>
  );
}

/** A row whose whole label toggles the switch. */
function SwitchRow({ label, description, checked, onChange, disabled }: { label: ReactNode; description?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const id = useId();
  return (
    <Row label={label} description={description} htmlFor={id}>
      <Switch id={id} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </Row>
  );
}

/** The shared segmented control, named by the row it sits in. */
function RowSegmented<T extends string>(props: { value: T; onChange: (v: T) => void; options: ReadonlyArray<SegmentedOption<T>> }) {
  const labelledBy = useContext(FieldLabelContext);
  return <Segmented {...props} labelledBy={labelledBy} />;
}

/** An in-app question with Cancel and one confirming button (never the browser's own confirm box). */
function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  destructive,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={body}
      className="max-w-md"
      footer={
        <>
          <Button variant="ghost" className="ml-auto" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            data-confirm
            variant={destructive ? 'outline' : 'primary'}
            className={destructive ? 'border-bad/50 text-bad hover:bg-bad/10' : undefined}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onOpenChange(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {null}
    </Dialog>
  );
}

/* ---------------------------------------------------------------- General */

function LanguagePicker({ settings, update }: { settings: Settings; update: Update }) {
  const t = useT();
  const browserLocale = resolveLocale('auto');
  const browserLang = LANGUAGES.find((l) => l.code === browserLocale);
  // Arrow keys on a closed list change its value straight away. A language switch redraws the
  // whole page, so keyboard changes wait for Enter (or Apply); a choice made with the mouse applies at once.
  const [draft, setDraft] = useState<LanguagePref>(settings.language);
  useEffect(() => setDraft(settings.language), [settings.language]);
  const byKeyboard = useRef(false);
  const apply = (language: LanguagePref) => {
    void setLocale(language);
    void update({ language });
  };
  const pending = draft !== settings.language;
  const shown = LANGUAGES.find((l) => l.code === (draft === 'auto' ? browserLocale : draft));
  return (
    <Row
      stack
      htmlFor="settings-language"
      label={t('settings.language')}
      description={
        <>
          <span className="block">{t('settings.languageDesc')}</span>
          {shown?.beta ? <span className="mt-1 block">{t('settings.languageBetaNote')}</span> : null}
          <span role="status" className={pending ? 'mt-1 block text-fg-2' : 'sr-only'}>
            {pending ? t('settings.languagePending', { language: shown?.native ?? 'English' }) : ''}
          </span>
        </>
      }
    >
      <Select
        id="settings-language"
        value={draft}
        onPointerDown={() => (byKeyboard.current = false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && pending) {
            e.preventDefault();
            apply(draft);
          } else if (e.key === 'Escape' && pending) {
            setDraft(settings.language);
          } else if (e.key !== 'Tab' && e.key !== 'Shift') byKeyboard.current = true;
        }}
        onChange={(e) => {
          const next = e.target.value as LanguagePref;
          setDraft(next);
          if (!byKeyboard.current) apply(next);
        }}
        wrapperClassName="min-w-[200px]"
      >
        <option value="auto">{`${t('settings.languageAuto')} · ${browserLang?.native ?? 'English'}`}</option>
        {LANGUAGES.map((l) => (
          <option key={l.code} value={l.code} lang={l.code}>
            {[l.native, l.native === l.name ? null : l.name, l.beta ? t('settings.beta') : null].filter(Boolean).join(' · ')}
          </option>
        ))}
      </Select>
      {pending ? (
        <Button size="md" variant="outline" onClick={() => apply(draft)}>
          {t('settings.languageApply')}
        </Button>
      ) : null}
    </Row>
  );
}

function GeneralSection({ settings, update }: { settings: Settings; update: Update }) {
  const t = useT();
  const rail = useSidebarRail();
  const setShortcutsOpen = useUi((s) => s.setShortcutsOpen);
  return (
    <Section title={t('settings.general')} description={t('settings.generalDesc')}>
      <Group>
        <LanguagePicker settings={settings} update={update} />
      </Group>

      <Group title={t('settings.appearance')}>
        <Row stack label={t('settings.theme')}>
          <RowSegmented
            value={settings.theme}
            onChange={(theme) => void update({ theme })}
            options={[
              { value: 'system', label: t('settings.themeSystem'), icon: <Monitor /> },
              { value: 'light', label: t('settings.themeLight'), icon: <Sun /> },
              { value: 'dark', label: t('settings.themeDark'), icon: <Moon /> },
            ]}
          />
        </Row>
        <Row stack label={t('settings.defaultLayout')} description={<span className="kbd-hint">{t('settings.defaultLayoutDesc')}</span>}>
          <RowSegmented<ViewMode>
            value={settings.defaultView}
            onChange={(defaultView) => {
              void update({ defaultView });
              useUi.getState().setView(defaultView);
            }}
            options={[
              { value: 'grid', label: t('view.grid') },
              { value: 'list', label: t('view.list') },
              { value: 'table', label: t('view.table') },
              { value: 'gallery', label: t('view.gallery') },
            ]}
          />
        </Row>
        <Row stack label={t('settings.density')} description={t('settings.densityDesc')}>
          <RowSegmented
            value={settings.density}
            onChange={(density) => void update({ density })}
            options={[
              { value: 'comfortable', label: t('settings.densityComfortable') },
              { value: 'compact', label: t('settings.densityCompact') },
            ]}
          />
        </Row>
        {/* The sidebar is a drawer on phones: nothing to collapse there. */}
        <div className="hidden md:block">
          <SwitchRow label={t('settings.sidebarRail')} description={t('settings.sidebarRailDesc')} checked={rail} onChange={(v) => setSidebarRail(v)} />
        </div>
      </Group>

      <Group title={t('settings.onCards')}>
        <SwitchRow label={t('settings.showGists')} description={t('settings.showGistsDesc')} checked={settings.showSummaries} onChange={(v) => void update({ showSummaries: v })} />
        <SwitchRow label={t('settings.showStats')} description={t('settings.showStatsDesc')} checked={settings.showMetrics} onChange={(v) => void update({ showMetrics: v })} />
      </Group>

      <div className="kbd-hint">
        <Group title={t('settings.keyboard')}>
          <SwitchRow label={t('settings.singleKey')} description={t('settings.singleKeyDesc')} checked={settings.singleKeyShortcuts} onChange={(v) => void update({ singleKeyShortcuts: v })} />
          <Row label={t('shortcuts.title')} description={t('settings.shortcutsDesc')}>
            <Button size="sm" variant="outline" onClick={() => setShortcutsOpen(true)}>
              <Keyboard /> {t('common.view')}
            </Button>
          </Row>
          <Row label={t('settings.openAnywhere')} description={t('settings.openAnywhereDesc')} />
        </Group>
      </div>
    </Section>
  );
}

/* ------------------------------------------------------------- Categories */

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
      <div className="grid h-11 grid-cols-[1fr_auto] items-center gap-2 px-4">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-controls={panelId}
          aria-label={t('settings.editCategory', { name: shownName })}
          className="-ml-1 flex h-9 min-w-0 items-center gap-3 rounded-lg pr-2 pl-1 text-left transition-colors hover:bg-hover"
        >
          <span className={cn('grid size-7 shrink-0 place-items-center rounded-md border border-line bg-panel-2 text-[16px] text-fg-2', !c.enabled && 'opacity-50')}>
            <CategoryGlyph category={c} />
          </span>
          <span className={cn('min-w-0 truncate text-[14px] font-medium', c.enabled ? 'text-fg' : 'text-muted')}>{shownName}</span>
          <span className="shrink-0 text-[13px] text-muted tabular-nums">{fmtNumber(count)}</span>
          <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted transition-transform duration-200', open && 'rotate-180')} />
        </button>
        <div className="flex items-center gap-1">
          {!isOther ? (
            <span role="group" aria-label={t('settings.categoryOrder')} className="flex items-center max-sm:hidden">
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
        <div id={panelId} className="space-y-4 border-t border-line bg-bg-2/40 px-4 py-4 sm:pl-14">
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

function CategoriesSection() {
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
        <Row stack label={t('settings.resortTitle')} description={dirty ? <span className="text-fg-2">{t('settings.sortAgainHint')}</span> : t('settings.resortDesc')}>
          <Button variant={dirty ? 'primary' : 'outline'} size="sm" loading={busy} onClick={() => void resort()}>
            {t('settings.resortNow')}
          </Button>
        </Row>
        <Row label={t('settings.keepAi')} description={t('settings.keepAiDesc')} htmlFor={keepId}>
          <Switch id={keepId} checked={keepAi} onCheckedChange={setKeepAi} />
        </Row>
      </Group>

      <Group title={t('settings.addCategory')}>
        <form
          className="grid gap-2 px-4 py-3.5 sm:grid-cols-[200px_1fr_auto]"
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
      </Group>
    </Section>
  );
}

/* ---------------------------------------------------------- License (Pro) */

const LICENSE_STATUS: Record<NonNullable<Settings['license']>['status'], MessageKey> = {
  active: 'settings.licStatus.active',
  inactive: 'settings.licStatus.inactive',
  expired: 'settings.licStatus.expired',
  disabled: 'settings.licStatus.disabled',
  invalid: 'settings.licStatus.invalid',
};

/**
 * Paste a Pro license key and activate it. AI switches to Pro only once the key is accepted:
 * always from the AI tab, and from the Plan tab only when AI was off.
 */
function LicenseForm({ update, switchToPro, inputRef, primary }: { update: Update; switchToPro: 'always' | 'ifOff'; inputRef?: RefObject<HTMLInputElement | null>; primary?: boolean }) {
  const t = useT();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!key.trim()) return;
        setBusy(true);
        setError(null);
        try {
          const license = await activateLicense(key);
          await update((s) => ({ license, ai: { ...s.ai, provider: switchToPro === 'always' || s.ai.provider === 'off' ? 'pro' : s.ai.provider } }));
          setKey('');
          toast.success(t('settings.welcomePro'));
        } catch (err) {
          setError(err instanceof Error && err.message ? err.message : t('settings.activationFailed'));
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium text-fg-2">
        {t('settings.licenseKeyLabel')}
      </label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          ref={inputRef}
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            setError(null);
          }}
          placeholder={t('settings.pasteKey')}
          className="min-w-0 flex-[1_1_220px] font-mono text-[13px]"
          spellCheck={false}
          autoComplete="off"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
        />
        <Button type="submit" variant={primary && key.trim() ? 'primary' : 'outline'} loading={busy} disabled={!key.trim()}>
          {t('settings.activate')}
        </Button>
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="mt-2 text-[13px] leading-5 text-bad">
          {error}
        </p>
      ) : null}
    </form>
  );
}

function usePrices(settings: Settings) {
  const currency = resolveCurrency(settings.currency, browserEnv(getLocale()));
  return { currency, labels: proPriceLabels(currency, getFormatLocale()) };
}

/** "≈ ₹67" when the yearly price doesn't divide evenly, like the website. */
const perMonthLabel = (labels: ReturnType<typeof proPriceLabels>) => `${labels.approx ? '≈ ' : ''}${labels.yearlyPerMonth}`;

/* --------------------------------------------------------------------- AI */

/** `#/settings/ai?setup=nvidia` (or `pro`): open that option and put the cursor in its field. */
function useSetupParam(): 'nvidia' | 'pro' | null {
  const read = (): 'nvidia' | 'pro' | null => {
    const v = new URLSearchParams(location.hash.split('?')[1] ?? '').get('setup');
    return v === 'nvidia' || v === 'pro' ? v : null;
  };
  const [value, setValue] = useState(read);
  useEffect(() => {
    const onChange = () => setValue(read());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return value;
}

/** One way to turn AI on: a header that opens its steps. */
function OptionCard({ open, onToggle, title, badge, pitch, children, name }: { open: boolean; onToggle: () => void; title: string; badge?: ReactNode; pitch: string; children: ReactNode; name: string }) {
  const bodyId = useId();
  return (
    <div data-ai-option={name}>
      <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={onToggle} className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-hover focus-visible:-outline-offset-2">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-[14px] leading-5 font-medium text-fg">
            {title}
            {badge}
          </span>
          <span className="mt-0.5 block text-[13px] leading-5 text-muted">{pitch}</span>
        </span>
        <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {open ? (
        <div id={bodyId} className="border-t border-line px-4 py-4">
          {children}
        </div>
      ) : null}
    </div>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[auto_1fr] gap-x-3">
      <span aria-hidden className="grid size-6 place-items-center rounded-full border border-line-strong text-[12px] font-medium text-fg-2 tabular-nums">
        {fmtNumber(n)}
      </span>
      <div className="min-w-0 pt-0.5">{children}</div>
    </li>
  );
}

const MODEL_LABEL: MessageKey[] = ['settings.modelFast', 'settings.modelBalanced', 'settings.modelBetter', 'settings.modelBest'];

function AiSection({ settings, update, onAi }: { settings: Settings; update: Update; onAi: (ids?: string[], force?: boolean) => void }) {
  const t = useT();
  const ai = useUi((s) => s.ai);
  const pending = useLiveQuery(() => db.bookmarks.filter((b) => !b.aiAt && !b.partial).count(), []) ?? 0;
  const { labels } = usePrices(settings);
  const lic = settings.license;
  const isPro = lic?.status === 'active';
  const savedKey = settings.ai.apiKey;
  const mode = settings.ai.provider;
  const on = aiReady(settings);
  const setup = useSetupParam();

  const [open, setOpen] = useState<'pro' | 'nvidia' | null>(() => setup ?? (on ? null : mode === 'byok' || savedKey ? 'nvidia' : 'pro'));
  const [key, setKey] = useState('');
  const [checking, setChecking] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [confirmRerun, setConfirmRerun] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const keyRef = useRef<HTMLInputElement>(null);
  const licenseRef = useRef<HTMLInputElement>(null);
  const keyId = useId();
  const modelId = useId();
  const advancedId = useId();

  // A link such as "Use a free NVIDIA key" on the Ask screen lands here with the steps open.
  useEffect(() => {
    if (!setup) return;
    setOpen(setup);
    const timer = setTimeout(() => {
      const el = setup === 'nvidia' ? keyRef.current : licenseRef.current;
      el?.scrollIntoView({ block: 'center' });
      el?.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(timer);
  }, [setup]);

  const saveKey = async () => {
    const trimmed = key.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith(NVIDIA_KEY_PREFIX)) {
      setKeyError(t('settings.notNvidiaKey', { prefix: NVIDIA_KEY_PREFIX }));
      return;
    }
    setKeyError(null);
    // Optional permission lets the extension call integrate.api.nvidia.com directly.
    await browser.permissions?.request({ origins: ['https://integrate.api.nvidia.com/*'] }).catch(() => false);
    setChecking(true);
    // AI switches to the key only once it is saved.
    const use = () => update((s) => ({ ai: { ...s.ai, apiKey: trimmed, provider: 'byok' } }));
    try {
      const { testApiKey } = await import('@/lib/ai');
      await testApiKey(trimmed, settings.ai.model);
      await use();
      setKey('');
      toast.success(t('settings.keyWorks'));
    } catch (err) {
      if ((err as { code?: string }).code === 'auth') {
        setKeyError(t('settings.keyRejected'));
      } else {
        // Couldn't confirm (offline, busy, model hiccup): keep the key; the run will report real problems.
        await use();
        setKey('');
        toast.warning(t('settings.keyUnconfirmed', { error: err instanceof Error && err.message ? err.message : t('settings.unknownError') }));
      }
    } finally {
      setChecking(false);
    }
  };

  const removeKey = async () => {
    await update((s) => ({ ai: { ...s.ai, apiKey: '', provider: s.ai.provider === 'byok' ? 'off' : s.ai.provider } }));
    toast(t('settings.keyRemoved'));
  };

  const recheck = async () => {
    if (!lic) return;
    setRechecking(true);
    try {
      const next = await validateLicense(lic);
      await update({ license: next });
      toast[next.status === 'active' ? 'success' : 'message'](next.status === 'active' ? t('settings.licenseActive') : t('settings.licenseIs', { status: t(LICENSE_STATUS[next.status]) }));
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : t('settings.licenseCheckFailed'));
    } finally {
      setRechecking(false);
    }
  };

  const proInUse = on && mode === 'pro';
  const keyInUse = on && mode === 'byok';
  const getPro = (
    <Button variant={on ? 'outline' : 'primary'} onClick={() => openTab(`${BRAND.website}/#pricing`)}>
      {t('settings.getPro')} <ExternalLink />
    </Button>
  );

  return (
    <Section title={t('settings.aiFeatures')} description={t('settings.aiDesc')}>
      <Group>
        <div role="status" className="flex items-start gap-3 px-4 py-3.5">
          <span aria-hidden className={cn('mt-[7px] size-2 shrink-0 rounded-full', on ? 'bg-good' : 'bg-faint')} />
          <div className="min-w-0">
            <div className="text-[14px] leading-5 font-medium text-fg">{proInUse ? t('settings.aiStatusPro') : keyInUse ? t('settings.aiStatusByok') : t('settings.aiStatusOff')}</div>
            <div className="mt-0.5 text-[13px] leading-5 text-muted">{on ? t('settings.aiStatusOnBody') : t('settings.aiStatusOffBody')}</div>
          </div>
        </div>
      </Group>

      <Group title={t('settings.aiChoose')}>
        <OptionCard
          name="pro"
          open={open === 'pro'}
          onToggle={() => setOpen(open === 'pro' ? null : 'pro')}
          title="twtdash Pro"
          badge={proInUse ? <Badge className="bg-accent-soft text-accent">{t('settings.inUse')}</Badge> : <Badge>{t('settings.easiest')}</Badge>}
          pitch={t('settings.aiProPitch', { price: labels.monthly })}
        >
          {proInUse ? (
            <p className="text-[14px] leading-5 text-fg-2">{t('settings.proReady')}</p>
          ) : isPro ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[14px] leading-5 text-fg-2">{t('settings.proReady')}</p>
              <Button
                variant="primary"
                onClick={async () => {
                  await update((s) => ({ ai: { ...s.ai, provider: 'pro' } }));
                  toast.success(t('settings.proOn'));
                }}
              >
                {t('settings.useProNow')}
              </Button>
            </div>
          ) : lic ? (
            <div className="space-y-3">
              <p className="text-[14px] leading-5 text-fg-2">{t('settings.proLapsed')}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" loading={rechecking} onClick={() => void recheck()}>
                  {t('settings.recheck')}
                </Button>
                {getPro}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-[1_1_260px]">
                  <p className="text-[14px] leading-5 text-fg">{t('settings.proPriceLine', { monthly: labels.monthly, yearly: labels.yearly, perMonth: perMonthLabel(labels) })}</p>
                  <p className="mt-0.5 text-[13px] leading-5 text-muted">{t('settings.proHowTo')}</p>
                </div>
                {getPro}
              </div>
              <LicenseForm update={update} switchToPro="always" inputRef={licenseRef} />
            </div>
          )}
        </OptionCard>

        <OptionCard
          name="nvidia"
          open={open === 'nvidia'}
          onToggle={() => setOpen(open === 'nvidia' ? null : 'nvidia')}
          title={t('settings.aiByok')}
          badge={keyInUse ? <Badge className="bg-accent-soft text-accent">{t('settings.inUse')}</Badge> : null}
          pitch={t('settings.aiByokBody')}
        >
          {savedKey ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="min-w-0 flex-[1_1_240px] text-[14px] leading-5 text-fg-2">{t('settings.keySaved')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => void removeKey()}>
                    {t('settings.removeKey')}
                  </Button>
                  {!keyInUse ? (
                    <Button
                      variant="primary"
                      onClick={async () => {
                        await update((s) => ({ ai: { ...s.ai, provider: 'byok' } }));
                        toast.success(t('settings.byokOn'));
                      }}
                    >
                      {t('settings.useKeyNow')}
                    </Button>
                  ) : null}
                </div>
              </div>
              <div>
                <button type="button" aria-expanded={advanced} aria-controls={advancedId} onClick={() => setAdvanced(!advanced)} className="-ml-1.5 inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[13px] font-medium text-muted transition-colors hover:bg-hover hover:text-fg">
                  <ChevronDown aria-hidden className={cn('size-3.5 transition-transform duration-200', advanced ? 'rotate-180' : '')} />
                  {t('settings.advanced')}
                </button>
                {advanced ? (
                  <div id={advancedId} className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-[1fr_auto] sm:items-center">
                    <label htmlFor={modelId} className="min-w-0">
                      <span className="block text-[14px] leading-5 font-medium text-fg">{t('settings.model')}</span>
                      <span className="mt-0.5 block text-[13px] leading-5 text-muted">{t('settings.modelDesc', { requests: Math.ceil(Math.max(pending, 1000) / AI_BATCH_SIZE), posts: Math.max(pending, 1000) })}</span>
                    </label>
                    <Select id={modelId} value={settings.ai.model} onChange={(e) => void update((s) => ({ ai: { ...s.ai, model: e.target.value } }))} wrapperClassName="w-full sm:w-auto">
                      {AI_MODELS.map((m, i) => (
                        <option key={m.id} value={m.id}>
                          {MODEL_LABEL[i] ? `${t(MODEL_LABEL[i]!)} · ${m.label}` : m.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <>
              <ol className="space-y-4">
                <Step n={1}>
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <span className="text-[14px] leading-5 text-fg">{t('settings.nvidiaStep1')}</span>
                    <Button size="sm" variant="outline" onClick={() => openTab(NVIDIA_KEYS_URL)}>
                      {t('settings.openNvidia')} <ExternalLink />
                    </Button>
                  </div>
                </Step>
                <Step n={2}>
                  <span className="text-[14px] leading-5 text-fg">{t('settings.nvidiaStep2')}</span>
                </Step>
                <Step n={3}>
                  <span className="block text-[14px] leading-5 text-fg">{t('settings.nvidiaStep3')}</span>
                  <form
                    className="mt-2 flex flex-wrap gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveKey();
                    }}
                  >
                    <Input
                      id={keyId}
                      ref={keyRef}
                      type="password"
                      aria-label={t('settings.nvidiaKeyLabel')}
                      value={key}
                      onChange={(e) => {
                        setKey(e.target.value);
                        setKeyError(null);
                      }}
                      placeholder={`${NVIDIA_KEY_PREFIX}…`}
                      autoComplete="off"
                      spellCheck={false}
                      className="min-w-0 flex-[1_1_220px] font-mono text-[13px]"
                      aria-invalid={keyError ? true : undefined}
                      aria-describedby={`${keyId}-note`}
                    />
                    <Button type="submit" variant={key.trim() && !on ? 'primary' : 'outline'} disabled={checking || !key.trim()} loading={checking}>
                      {checking ? t('settings.checking') : t('settings.saveKey')}
                    </Button>
                  </form>
                  <div id={`${keyId}-note`}>
                    {keyError ? (
                      <p role="alert" className="mt-2 text-[13px] leading-5 text-bad">
                        {keyError}
                      </p>
                    ) : null}
                    <p className="mt-2 flex items-start gap-1.5 text-[13px] leading-5 text-muted">
                      <Lock aria-hidden className="mt-[3px] size-3.5 shrink-0" />
                      {t('settings.keyPrivacy')}
                    </p>
                  </div>
                </Step>
              </ol>
            </>
          )}
        </OptionCard>
      </Group>

      {on ? (
        <>
          <Group>
            <div className="grid gap-x-6 gap-y-3 px-4 py-3.5 sm:grid-cols-[1fr_auto] sm:items-center">
              <div className="min-w-0">
                <div className="text-[14px] leading-5 font-medium text-fg">{ai.running ? t('settings.organizing', { done: ai.done, total: ai.total }) : pending ? t('settings.waitingForAi', { count: pending }) : t('settings.allOrganized')}</div>
                {ai.running ? (
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-panel-3" role="progressbar" aria-valuemin={0} aria-valuemax={ai.total} aria-valuenow={ai.done} aria-label={t('settings.organizing', { done: ai.done, total: ai.total })}>
                    <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${ai.total ? (ai.done / ai.total) * 100 : 0}%` }} />
                  </div>
                ) : ai.error ? (
                  <div className="mt-0.5 text-[13px] leading-5 text-bad">{ai.error}</div>
                ) : (
                  <div className="mt-0.5 text-[13px] leading-5 text-muted">{t('settings.handSorted')}</div>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={ai.running} onClick={() => setConfirmRerun(true)}>
                  {t('settings.rerunAll')}
                </Button>
                <Button variant="primary" size="sm" disabled={ai.running || !pending} onClick={() => onAi()}>
                  {t('settings.organizeNow')}
                </Button>
              </div>
            </div>
          </Group>

          <Group title={t('settings.options')}>
            <SwitchRow label={t('settings.writeGists')} description={t('settings.writeGistsDesc')} checked={settings.ai.summaries} onChange={(v) => void update((s) => ({ ai: { ...s.ai, summaries: v } }))} />
            <SwitchRow label={t('settings.autoOrganize')} description={t('settings.autoOrganizeDesc')} checked={settings.ai.autoRun} onChange={(v) => void update((s) => ({ ai: { ...s.ai, autoRun: v } }))} />
          </Group>

          <Group>
            <Row label={t('settings.turnOffAi')} description={t('settings.turnOffAiBody')}>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await update((s) => ({ ai: { ...s.ai, provider: 'off' } }));
                  toast(t('settings.aiTurnedOff'));
                }}
              >
                {t('settings.turnOff')}
              </Button>
            </Row>
          </Group>
        </>
      ) : null}

      {confirmRerun ? <ConfirmDialog open onOpenChange={setConfirmRerun} title={t('settings.rerunTitle')} body={t('settings.rerunBody')} confirmLabel={t('settings.rerunAll')} onConfirm={() => onAi(undefined, true)} /> : null}
    </Section>
  );
}

/* ------------------------------------------------------------------- Sync */

function SyncSection({ settings, update }: { settings: Settings; update: Update }) {
  const t = useT();
  const runs = useLiveQuery(() => db.syncRuns.orderBy('startedAt').reverse().limit(8).toArray(), []) ?? [];
  return (
    <Section title={t('settings.sync')} description={t('settings.syncDesc')}>
      <Group title={t('settings.syncNow')}>
        <Row label={t('sync.quick')} description={t('sync.quickDesc')}>
          <Button variant="secondary" size="sm" onClick={() => void startSync('bookmark', 'quick')}>
            <RefreshCw /> {t('sync.quick')}
          </Button>
        </Row>
        <Row label={t('sync.full')} description={t('sync.fullDesc')}>
          <Button variant="outline" size="sm" aria-label={t('sync.full')} onClick={() => void startSync('bookmark', 'full')}>
            {t('settings.start')}
          </Button>
        </Row>
        <Row label={t('sync.importLikes')} description={t('sync.importLikesDesc')}>
          <Button variant="outline" size="sm" aria-label={t('sync.importLikes')} onClick={() => void startSync('like', 'full')}>
            {t('settings.start')}
          </Button>
        </Row>
      </Group>

      <Group title={t('settings.onX')}>
        <SwitchRow label={t('settings.mirror')} description={t('settings.mirrorDesc')} checked={settings.mirrorDeletions} onChange={(v) => void update({ mirrorDeletions: v })} />
        <SwitchRow label={t('settings.captureLikes')} description={t('settings.captureLikesDesc')} checked={settings.captureLikes} onChange={(v) => void update({ captureLikes: v })} />
        <SwitchRow label={t('settings.toasts')} description={t('settings.toastsDesc')} checked={settings.toasts} onChange={(v) => void update({ toasts: v })} />
        <SwitchRow label={t('settings.pageButton')} description={t('settings.pageButtonDesc')} checked={settings.pageButton} onChange={(v) => void update({ pageButton: v })} />
      </Group>

      {runs.length ? (
        <Group title={t('settings.recentSyncs')}>
          {/* The list item is the sync stream's: it owns how a stopped or failed run is worded. */}
          {runs.map((r) => (
            <div key={r.id} className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-[13px] leading-5">
              <span aria-hidden className={cn('size-2 rounded-full', r.status === 'done' ? 'bg-good' : r.status === 'error' ? 'bg-bad' : 'bg-faint')} />
              <span className="min-w-0">
                <span className="text-fg-2">{fmtLongDate(r.startedAt)}</span>
                <span className="text-muted">
                  {' · '}
                  {t(r.mode === 'quick' ? (r.source === 'like' ? 'settings.runQuickLikes' : 'settings.runQuickBookmarks') : r.source === 'like' ? 'settings.runFullLikes' : 'settings.runFullBookmarks')}
                </span>
              </span>
              <span className="text-muted tabular-nums">{rich(t('settings.runCounts', { found: r.found, added: r.added }), { b: (s) => <b className="font-medium text-fg">{s}</b> })}</span>
              {syncRunText(r) ? <span className={cn('col-start-2 text-[12px]', r.status === 'error' ? 'text-bad' : 'text-muted')}>{syncRunText(r)}</span> : null}
            </div>
          ))}
        </Group>
      ) : null}
    </Section>
  );
}

/* ------------------------------------------------------------------- Data */

/**
 * "Delete everything": says exactly what goes, offers a backup first, and can also clear
 * settings, the NVIDIA key and the license.
 */
function DeleteEverythingDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof wipeSummary>> | null>(null);
  const [includeSettings, setIncludeSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const includeId = useId();
  useEffect(() => {
    if (!open) return;
    setIncludeSettings(false);
    void wipeSummary()
      .then(setSummary)
      .catch(() => setSummary(null));
  }, [open]);
  const lines = summary
    ? [
        t('deleteAll.posts', { count: summary.posts }),
        summary.collections ? t('deleteAll.collections', { count: summary.collections }) : null,
        summary.customCategories ? t('deleteAll.categories', { count: summary.customCategories }) : null,
        t('deleteAll.recall'),
        t('deleteAll.history'),
      ].filter((l): l is string => !!l)
    : [];
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('deleteAll.title')}
      description={t('deleteAll.desc')}
      className="max-w-md"
      footer={
        <>
          <Button variant="ghost" className="ml-auto" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            data-confirm
            variant="outline"
            className="border-bad/50 text-bad hover:bg-bad/10"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await wipeEverything({ includeSettings });
                onOpenChange(false);
                if (includeSettings) {
                  // Language, theme and every other preference are back to their defaults: start the app again so the
                  // whole UI shows that (the page would otherwise stay in the old language until the next visit).
                  try {
                    sessionStorage.setItem(FLASH_KEY, 'settings.libraryDeleted');
                  } catch {
                    /* storage blocked: the empty library says it too */
                  }
                  location.hash = '#/home';
                  location.reload();
                  return;
                }
                toast(t('settings.libraryDeleted'));
                navigate('#/home');
              } catch {
                toast.error(t('deleteAll.failed'));
              } finally {
                setBusy(false);
              }
            }}
          >
            <Trash /> {t('settings.deleteEverything')}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-[14px] leading-5">
        <div>
          <div className="font-medium text-fg">{t('deleteAll.willDelete')}</div>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-fg-2">
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-panel-2 px-3 py-2.5">
          <span className="text-fg-2">{t('deleteAll.backupTip')}</span>
          <Button size="sm" variant="outline" onClick={() => void exportJson()}>
            <Download /> {t('deleteAll.backup')}
          </Button>
        </div>
        <label htmlFor={includeId} className="grid cursor-pointer grid-cols-[1fr_auto] items-center gap-x-4">
          <span>
            <span className="block font-medium text-fg">{t('deleteAll.includeSettings')}</span>
            <span className="mt-0.5 block text-[13px] text-muted">{t('deleteAll.includeSettingsHint')}</span>
          </span>
          <Switch id={includeId} label={t('deleteAll.includeSettings')} checked={includeSettings} onCheckedChange={setIncludeSettings} />
        </label>
      </div>
    </Dialog>
  );
}

function DataSection() {
  const t = useT();
  const lib = useLibrary();
  const fileRef = useRef<HTMLInputElement>(null);
  const [usage, setUsage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => e.usage && setUsage(numberFormat({ style: 'unit', unit: 'megabyte', maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(e.usage / 1024 / 1024)));
  }, [lib.counts.total]);

  /** Run one export; a failure is a plain sentence, never a stack trace. */
  const run = async (kind: string, fn: () => Promise<unknown>) => {
    setBusy(kind);
    try {
      await fn();
    } catch {
      toast.error(t('export.failed'));
    } finally {
      setBusy(null);
    }
  };

  const downloadRow = (kind: 'csv' | 'md' | 'zip' | 'json', label: string, description: string, fn: () => Promise<unknown>) => (
    <Row label={label} description={description}>
      <Button variant="outline" size="sm" data-export={kind} loading={busy === kind} aria-label={t('settings.downloadWhat', { what: label })} onClick={() => void run(kind, fn)}>
        {busy === kind ? null : <Download />} {t('settings.download')}
      </Button>
    </Row>
  );

  const importFile = async (file: File) => {
    try {
      const r = await importJson(file);
      const also = [r.collections ? t('settings.importedCollections', { count: r.collections }) : null, r.recall ? t('settings.importedRecall') : null, r.settings ? t('settings.importedPrefs') : null].filter(Boolean);
      toast.success(t('settings.importedCounts', { added: fmtNumber(r.added), updated: fmtNumber(r.updated) }), also.length ? { description: t('settings.importedAlso', { what: also.join(', ') }) } : undefined);
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : t('common.importFailed'));
    }
  };

  return (
    <Section title={t('settings.data')} description={t('settings.dataDesc')}>
      <Group title={t('settings.export')}>
        {downloadRow('csv', t('settings.spreadsheet'), t('settings.spreadsheetDesc'), () => exportCsv())}
        <Row label={t('settings.copyNotion')} description={t('settings.copyNotionDesc')}>
          <Button variant="outline" size="sm" data-export="copy" loading={busy === 'copy'} aria-label={t('settings.copyNotion')} onClick={() => void run('copy', () => copyMarkdown())}>
            {t('settings.copy')}
          </Button>
        </Row>
        {downloadRow('md', t('settings.markdown'), t('settings.markdownDesc'), () => exportMarkdown())}
        {downloadRow('zip', t('settings.obsidian'), t('settings.obsidianDesc'), () => exportObsidian())}
        {downloadRow('json', t('settings.backup'), t('settings.backupDesc'), () => exportJson())}
      </Group>

      <Group title={t('settings.import')}>
        <Row label={t('settings.restore')} description={t('settings.restoreDesc')}>
          <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
            <FileUp /> {t('settings.chooseFile')}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void importFile(f);
            }}
          />
        </Row>
      </Group>

      <Group title={t('settings.storage')}>
        <Row label={t('settings.storageSummary', { posts: lib.counts.total, collections: lib.collections.length })} description={usage ? t('settings.usage', { size: usage }) : t('settings.storedHere')} />
        <Row label={t('settings.deleteEverything')} description={t('settings.deleteEverythingDesc')}>
          <Button variant="outline" size="sm" className="text-bad hover:border-bad/50 hover:bg-bad/10" onClick={() => setDeleting(true)}>
            <Trash /> {t('common.delete')}
          </Button>
        </Row>
      </Group>

      <DeleteEverythingDialog open={deleting} onOpenChange={setDeleting} />
    </Section>
  );
}

/* ------------------------------------------------------------------- Plan */

/** "₹ INR", "$ USD": the symbol comes from the browser, so no price string carries a currency sign. */
function currencyLabel(currency: PriceCurrency): string {
  const code = PRO_PRICES[currency].code;
  try {
    const symbol = new Intl.NumberFormat(getFormatLocale(), { style: 'currency', currency: code, currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((p) => p.type === 'currency')?.value;
    return symbol && symbol !== code ? `${symbol} ${code}` : code;
  } catch {
    return code;
  }
}

function PlanSection({ settings, update }: { settings: Settings; update: Update }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const lic = settings.license;
  const isPro = lic?.status === 'active';
  const { currency, labels } = usePrices(settings);
  const free = formatMoney(0, currency, getFormatLocale());
  const currencyId = useId();
  const feature = (key: MessageKey) => (
    <li key={key} className="flex gap-2.5">
      <Check aria-hidden className="mt-[3px] size-3.5 shrink-0 text-muted" /> {t(key)}
    </li>
  );

  return (
    <Section title={t('settings.plan')} description={t('settings.planDesc')}>
      <div>
        <div className="mb-3 flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
          <span id={currencyId} className="text-[13px] text-muted">
            {t('settings.currencyLabel')}
          </span>
          <Segmented<PriceCurrency>
            labelledBy={currencyId}
            value={currency}
            onChange={(c) => void update({ currency: c })}
            options={[
              { value: 'inr', label: currencyLabel('inr') },
              { value: 'usd', label: currencyLabel('usd') },
            ]}
          />
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-line bg-panel p-5">
            <div className="flex min-h-[22px] items-center justify-between gap-2">
              <h3 className="text-[14px] font-medium text-fg">{t('common.free')}</h3>
              {!isPro ? <Badge>{t('settings.currentPlan')}</Badge> : null}
            </div>
            <div className="mt-3 text-page text-fg tabular-nums" data-price="free">
              {free}
            </div>
            <div className="mt-1 min-h-5 text-[13px] leading-5 text-muted" />
            <ul className="mt-4 space-y-2 text-[14px] leading-5 text-fg-2">{(['settings.freeFeature1', 'settings.freeFeature2', 'settings.freeFeature3', 'settings.freeFeature4', 'settings.freeFeature5'] as const).map(feature)}</ul>
          </div>
          <div className="flex flex-col rounded-xl border border-line-strong bg-panel p-5">
            <div className="flex min-h-[22px] items-center justify-between gap-2">
              <h3 className="text-[14px] font-medium text-fg">Pro</h3>
              {isPro ? <Badge className="bg-accent-soft text-accent">{t('settings.active')}</Badge> : null}
            </div>
            <div className="mt-3 flex items-baseline gap-1" data-price="pro">
              <span className="text-page text-fg tabular-nums">{labels.monthly}</span>
              <span className="text-[14px] text-muted">{t('settings.perMonthShort')}</span>
            </div>
            <div className="mt-1 min-h-5 text-[13px] leading-5 text-muted">{t('settings.proYearlyLine', { yearly: labels.yearly, perMonth: perMonthLabel(labels) })}</div>
            <ul className="mt-4 space-y-2 text-[14px] leading-5 text-fg-2">{(['settings.proFeature1', 'settings.proFeature2', 'settings.proFeature3', 'settings.proFeatureAsk', 'settings.proFeature4'] as const).map(feature)}</ul>
            {!isPro ? (
              <Button variant="primary" className="mt-5 w-full" onClick={() => openTab(`${BRAND.website}/#pricing`)}>
                {t('settings.upgrade')} <ExternalLink />
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <Group title={t('settings.license')}>
        {lic ? (
          <>
            <Row
              stack
              label={isPro ? t('settings.proActive') : t('settings.licenseStatus', { status: t(LICENSE_STATUS[lic.status]) })}
              description={[lic.plan, lic.email, lic.expiresAt ? t('settings.renews', { date: fmtDate(new Date(lic.expiresAt), { dateStyle: 'medium' }) }) : null].filter(Boolean).join(' · ') || undefined}
            >
              <Button
                size="sm"
                variant="outline"
                loading={busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    const next = await validateLicense(lic);
                    await update({ license: next });
                    toast[next.status === 'active' ? 'success' : 'message'](next.status === 'active' ? t('settings.licenseActive') : t('settings.licenseIs', { status: t(LICENSE_STATUS[next.status]) }));
                  } catch (err) {
                    toast.error(err instanceof Error && err.message ? err.message : t('settings.licenseCheckFailed'));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {t('settings.recheck')}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void update((s) => ({ license: null, ai: { ...s.ai, provider: s.ai.provider === 'pro' ? 'off' : s.ai.provider } }))}>
                {t('common.remove')}
              </Button>
            </Row>
            <div className="px-4 py-2.5 font-mono text-[12px] text-muted" aria-hidden>
              {lic.key.replace(/.(?=.{4})/g, '•')}
            </div>
          </>
        ) : (
          <div className="px-4 py-3.5">
            <LicenseForm update={update} switchToPro="ifOff" />
            <p className="mt-2 text-[13px] leading-5 text-muted">{t('settings.proHowTo')}</p>
          </div>
        )}
      </Group>
    </Section>
  );
}

/* ------------------------------------------------------------------ About */

function useUpdateState(): UpdateState {
  const [state, setState] = useState<UpdateState>(EMPTY_UPDATE_STATE);
  useEffect(() => {
    let live = true;
    void updateStateItem
      .getValue()
      .then((s) => live && setState({ ...EMPTY_UPDATE_STATE, ...s }))
      .catch(() => undefined);
    const unwatch = updateStateItem.watch((s) => setState({ ...EMPTY_UPDATE_STATE, ...s }));
    return () => {
      live = false;
      unwatch();
    };
  }, []);
  return state;
}

function LinkRow({ label, description, href }: { label: string; description?: string; href: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className="grid min-h-14 grid-cols-[1fr_auto] items-center gap-x-6 px-4 py-3 transition-colors hover:bg-hover focus-visible:-outline-offset-2">
      <span className="min-w-0">
        <span className="block text-[14px] leading-5 font-medium text-fg">{label}</span>
        {description ? <span className="mt-0.5 block text-[13px] leading-5 break-words text-muted">{description}</span> : null}
      </span>
      <ExternalLink aria-hidden className="size-4 text-muted" />
    </a>
  );
}

function AboutSection({ settings, update, updateState }: { settings: Settings; update: Update; updateState: UpdateState }) {
  const t = useT();
  const version = currentVersion();
  const newer = availableUpdate(updateState, version);
  const [checking, setChecking] = useState(false);
  return (
    <Section title={t('settings.about')}>
      <Group>
        {newer ? (
          <Row
            stack
            label={t('settings.updateAvailable', { version: newer.version })}
            description={
              <>
                <span className="block">{[`${t('settings.version')} ${version}`, newer.released ? t('settings.updateReleased', { date: fmtDate(new Date(`${newer.released}T00:00:00`), { dateStyle: 'medium' }) }) : null].filter(Boolean).join(' · ')}</span>
                {newer.notes ? <span className="mt-1 block text-fg-2">{newer.notes}</span> : null}
              </>
            }
          >
            <Button size="sm" variant="primary" data-update-how onClick={() => openTab(UPDATE_HELP_URL)}>
              {t('settings.updateHow')} <ExternalLink />
            </Button>
          </Row>
        ) : (
          <Row stack label={`${t('settings.version')} ${version}`} description={updateState.latest ? <span role="status">{t('settings.upToDate')}</span> : undefined}>
            <Button
              size="sm"
              variant="outline"
              loading={checking}
              onClick={async () => {
                setChecking(true);
                const started = Date.now();
                try {
                  const next = canCheckForUpdates() ? await checkForUpdate({ force: true }) : updateState;
                  // A check that got no answer leaves an earlier time behind: never call that "latest".
                  if (canCheckForUpdates() && next.checkedAt < started) toast.error(t('settings.updateCheckFailed'));
                  else if (!availableUpdate(next, version)) toast(t('settings.upToDate'));
                } finally {
                  setChecking(false);
                }
              }}
            >
              {t('settings.checkNow')}
            </Button>
          </Row>
        )}
        <SwitchRow label={t('settings.checkUpdates')} description={t('settings.checkUpdatesDesc')} checked={settings.updateCheck} onChange={(v) => void update({ updateCheck: v })} />
      </Group>
      <Group>
        <LinkRow label={t('settings.website')} description={BRAND.website.replace('https://', '')} href={BRAND.website} />
        <LinkRow label={t('settings.privacy')} description={t('settings.privacyDesc')} href={`${BRAND.website}/privacy`} />
        <LinkRow label={t('settings.support')} description={BRAND.supportLabel} href={BRAND.supportUrl} />
      </Group>
      <p className="px-1 text-[13px] leading-5 text-muted">{t('settings.notAffiliated')}</p>
    </Section>
  );
}

/* ------------------------------------------------------------------- Shell */

export function SettingsView({ route, settings, update, onAi }: { route: Route; settings: Settings; update: Update; onAi: (ids?: string[], force?: boolean) => void }) {
  const t = useT();
  const section = SECTIONS.some((s) => s.id === route.section) ? route.section! : 'general';
  usePaintMark('route:settings:painted', true);
  const nav = useRef<HTMLElement>(null);
  const updateState = useUpdateState();
  const hasUpdate = !!availableUpdate(updateState, currentVersion());

  // The once-a-day version check (a plain GET with no user data). It also runs from here so the
  // About tab is current when someone opens Settings.
  useEffect(() => {
    if (settings.updateCheck && canCheckForUpdates()) void checkForUpdate();
  }, [settings.updateCheck]);

  // Below 1280px the tabs scroll sideways: keep the current one in view.
  useEffect(() => {
    const el = nav.current?.querySelector<HTMLElement>('[aria-current="page"]');
    const strip = el?.parentElement;
    if (!el || !strip || strip.scrollWidth <= strip.clientWidth) return;
    strip.scrollTo({ left: el.offsetLeft - (strip.clientWidth - el.offsetWidth) / 2 });
  }, [section]);

  return (
    <Page>
      <PageHeader title={t('nav.settings')} />
      <div className="mt-5 xl:mt-8 xl:grid xl:grid-cols-[208px_minmax(0,720px)] xl:gap-x-12">
        <nav ref={nav} aria-label={t('settings.sections')} className="max-xl:-mx-5 max-xl:mb-7 max-xl:border-b max-xl:border-line sm:max-xl:-mx-8 xl:sticky xl:top-8 xl:h-fit">
          <div className="relative flex gap-1 overflow-x-auto px-5 [scrollbar-width:none] sm:px-8 xl:flex-col xl:gap-0.5 xl:overflow-visible xl:px-0">
            {SECTIONS.map((s) => {
              const current = section === s.id;
              return (
                <a
                  key={s.id}
                  href={`#/settings/${s.id}`}
                  aria-current={current ? 'page' : undefined}
                  className={cn(
                    'relative inline-flex h-10 shrink-0 items-center gap-2 px-2.5 text-[14px] whitespace-nowrap transition-colors focus-visible:-outline-offset-2 xl:h-8 xl:rounded-lg',
                    current
                      ? 'font-medium text-fg max-xl:shadow-[inset_0_-2px_0_var(--fg)] xl:bg-active'
                      : 'text-muted hover:text-fg xl:text-fg-2 xl:hover:bg-hover',
                  )}
                >
                  <span className="min-w-0 truncate">{t(s.label)}</span>
                  {s.id === 'about' && hasUpdate ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent" /> : null}
                </a>
              );
            })}
          </div>
        </nav>
        <div className="max-w-[720px] min-w-0">
          {section === 'general' ? <GeneralSection settings={settings} update={update} /> : null}
          {section === 'categories' ? <CategoriesSection /> : null}
          {section === 'ai' ? <AiSection settings={settings} update={update} onAi={onAi} /> : null}
          {section === 'sync' ? <SyncSection settings={settings} update={update} /> : null}
          {section === 'data' ? <DataSection /> : null}
          {section === 'plan' ? <PlanSection settings={settings} update={update} /> : null}
          {section === 'about' ? <AboutSection settings={settings} update={update} updateState={updateState} /> : null}
        </div>
      </div>
    </Page>
  );
}
