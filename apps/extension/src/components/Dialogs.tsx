import { Trash } from 'lucide-react';
import { toast } from 'sonner';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { t, useT, type MessageKey } from '@/i18n';
import { COLLECTION_COLORS, MAX_TAG, normalizeTag } from '@/lib/actions';
import { archivePosts, editCollection, newCollection, removeCollection, removePosts, renameTagEverywhere } from '@/lib/library-ops';
import type { Bookmark } from '@/lib/types';
import { useSettings } from '@/hooks/data';
import { useLibrary } from '@/hooks/library';
import { navigate, scopeHash } from '@/hooks/route';
import { useUi } from '@/store/ui';
import { COLLECTION_ICONS, DEFAULT_COLLECTION_ICON, collectionIconId } from './CollectionGlyph';
import { ConfirmDialog } from './settings/parts';
import { Dialog, LazyTip } from './ui/overlays';
import { Button, Input, Kbd, cn } from './ui/primitives';

export const FIELD_LABEL = 'mb-1.5 block text-[13px] font-medium text-fg-2';

/** Icon picker: a radiogroup with one Tab stop; arrow keys move through the grid and pick. */
function IconPicker({ value, onChange, labelledBy }: { value: string; onChange: (id: string) => void; labelledBy: string }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const selected = Math.max(
    0,
    COLLECTION_ICONS.findIndex((i) => i.id === value),
  );
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const last = COLLECTION_ICONS.length - 1;
    // Columns as laid out right now (the grid has fewer on narrow screens).
    const top = refs.current[0]?.offsetTop;
    const cols = Math.max(1, refs.current.filter((el) => el && el.offsetTop === top).length);
    const next =
      e.key === 'ArrowRight' ? Math.min(last, i + 1)
      : e.key === 'ArrowLeft' ? Math.max(0, i - 1)
      : e.key === 'ArrowDown' ? Math.min(last, i + cols)
      : e.key === 'ArrowUp' ? Math.max(0, i - cols)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : -1;
    if (next < 0) return;
    e.preventDefault();
    onChange(COLLECTION_ICONS[next]!.id);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="grid w-fit grid-cols-6 gap-1 min-[420px]:grid-cols-8">
      {COLLECTION_ICONS.map(({ id, Icon, label }, i) => {
        const on = i === selected;
        return (
          <LazyTip key={id} label={t(label)}>
            <button
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={t(label)}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(id)}
              onKeyDown={(e) => onKeyDown(e, i)}
              className={cn(
                'grid size-10 place-items-center rounded-lg border transition-colors',
                on ? 'border-accent bg-accent-soft text-accent forced-colors:border-[Highlight] forced-colors:outline-2 forced-colors:outline-solid' : 'border-transparent text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
              )}
            >
              <Icon aria-hidden strokeWidth={1.75} className="size-[18px]" />
            </button>
          </LazyTip>
        );
      })}
    </div>
  );
}

export function CollectionDialog() {
  useT();
  const state = useUi((s) => s.collectionDialog);
  const close = useUi((s) => s.closeCollectionDialog);
  const { collectionMap, byId } = useLibrary();
  const editing = state.editId ? collectionMap.get(state.editId) : undefined;
  const [name, setName] = useState('');
  const [icon, setIcon] = useState(DEFAULT_COLLECTION_ICON);
  const [description, setDescription] = useState('');
  const formId = useId();
  const nameId = useId();
  const descId = useId();
  const iconLabelId = useId();

  // Filled once per opening: `editing` is a new object after every change to any collection, and must not wipe what is being typed.
  useEffect(() => {
    if (!state.open) return;
    setName(editing?.name ?? '');
    setIcon(editing ? collectionIconId(editing) : DEFAULT_COLLECTION_ICON);
    setDescription(editing?.description ?? '');
  }, [state.open, state.editId]); // eslint-disable-line react-hooks/exhaustive-deps

  // A save waits for changes still being stored: a second Enter meanwhile must not make a second collection.
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const save = async (change: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      await change();
      // Not a dialog opened since.
      if (useUi.getState().collectionDialog === state) close();
    } catch (err) {
      console.error('[twtdash] collection not saved', err);
      toast.error(t('ops.changeFailed'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  const submit = () => {
    if (!name.trim()) return;
    void save(async () => {
      if (editing) return editCollection(editing.id, { name: name.trim(), icon, description });
      const posts = (state.addIds ?? []).map((id) => byId.get(id)).filter((b): b is Bookmark => !!b);
      const col = await newCollection({ name, icon, emoji: '', color: COLLECTION_COLORS[0]!, description }, posts);
      if (!state.addIds?.length) navigate(scopeHash({ kind: 'collection', value: col.id }));
    });
  };

  return (
    <Dialog
      open={state.open}
      onOpenChange={(o) => !o && close()}
      title={editing ? t('collection.edit') : t('collection.new')}
      description={editing ? undefined : t('collection.desc')}
      footer={
        <>
          {editing ? (
            <Button
              type="button"
              variant="danger"
              size="sm"
              className="-ml-2"
              disabled={saving}
              onClick={() => void save(() => removeCollection(editing.id))}
            >
              <Trash /> {t('common.delete')}
            </Button>
          ) : null}
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="outline" onClick={close}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" form={formId} variant="primary" disabled={!name.trim() || saving}>
              {editing ? t('common.save') : t('collection.create')}
            </Button>
          </div>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="space-y-4"
      >
        <div>
          <label htmlFor={nameId} className={FIELD_LABEL}>
            {t('collection.name')}
          </label>
          <Input id={nameId} data-autofocus required value={name} onChange={(e) => setName(e.target.value)} placeholder={t('collection.namePlaceholder')} maxLength={60} autoComplete="off" />
        </div>
        <div>
          <label htmlFor={descId} className={FIELD_LABEL}>
            {t('collection.description')}
          </label>
          <Input id={descId} value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('collection.descPlaceholder')} maxLength={140} autoComplete="off" />
        </div>
        <div>
          <div id={iconLabelId} className={FIELD_LABEL}>
            {t('collection.icon')}
          </div>
          <IconPicker value={icon} onChange={setIcon} labelledBy={iconLabelId} />
        </div>
      </form>
    </Dialog>
  );
}

/** Rename a tag everywhere (replaces the browser prompt). */
export function RenameTagDialog() {
  useT();
  const tag = useUi((s) => s.renameTag);
  const setRenameTag = useUi((s) => s.setRenameTag);
  const { bookmarks } = useLibrary();
  const [value, setValue] = useState('');
  const formId = useId();
  const inputId = useId();
  useEffect(() => {
    if (tag) setValue(tag);
  }, [tag]);
  const next = normalizeTag(value);
  const valid = !!next && next !== tag;
  // The new name is a tag already: the two become one, and that is worth knowing before.
  const merges = useMemo(() => (tag && valid ? bookmarks.filter((b) => b.tags.includes(next)).length : 0), [bookmarks, tag, valid, next]);

  const submit = async () => {
    if (!tag || !valid) return;
    setRenameTag(null);
    await renameTagEverywhere(tag, next);
  };

  return (
    <Dialog
      open={!!tag}
      onOpenChange={(o) => !o && setRenameTag(null)}
      title={t('library.renameTag')}
      description={<span aria-live="polite">{merges ? t('library.mergeTagDesc', { tag: next, count: merges }) : t('library.renameTagDesc', { tag: tag ?? '' })}</span>}
      className="max-w-md"
      footer={
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="outline" onClick={() => setRenameTag(null)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" disabled={!valid}>
            {merges ? t('library.mergeTagAction') : t('library.renameTagAction')}
          </Button>
        </div>
      }
    >
      <form
        id={formId}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label htmlFor={inputId} className={FIELD_LABEL}>
          {t('library.tagName')}
        </label>
        {/* No comma: everywhere else it separates two tags. */}
        <Input id={inputId} data-autofocus value={value} onChange={(e) => setValue(e.target.value.replace(/,/g, ''))} onFocus={(e) => e.currentTarget.select()} maxLength={MAX_TAG} autoComplete="off" spellCheck={false} />
      </form>
    </Dialog>
  );
}

/** Asked once before a large selection goes, or one with posts that are not in the list (also into the Archive). The selection stays until the answer is yes. */
export function RemovePostsDialog() {
  useT();
  const removing = useUi((s) => s.removing);
  const unseen = useUi((s) => s.removingUnseen);
  const archive = useUi((s) => s.removingTo === 'archive');
  const { byId } = useLibrary();
  const setRemoving = useUi((s) => s.setRemoving);
  const clearSelection = useUi((s) => s.clearSelection);
  if (!removing) return null;
  if (archive) {
    return (
      <ConfirmDialog
        open
        onOpenChange={(o) => !o && setRemoving(null)}
        title={t('bulk.archiveTitle', { count: removing.length })}
        body={`${t('bulk.removeUnseen', { count: unseen })} ${t('bulk.archiveBody')}`}
        confirmLabel={t('common.archive')}
        onConfirm={() =>
          // Not archived (it says so): the posts stay selected.
          archivePosts(removing.map((id) => byId.get(id)).filter((b): b is Bookmark => !!b), true).then(clearSelection, () => undefined)
        }
      />
    );
  }
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => !o && setRemoving(null)}
      title={t('bulk.removeTitle', { count: removing.length })}
      body={unseen ? `${t('bulk.removeUnseen', { count: unseen })} ${t('bulk.removeBody')}` : t('bulk.removeBody')}
      confirmLabel={t('common.remove')}
      destructive
      onConfirm={async () => {
        // Not removed (it says so): the posts stay selected.
        if (await removePosts(removing)) clearSelection();
      }}
    />
  );
}

type Shortcut = { keys: string[][]; label: MessageKey; single?: boolean };
type ShortcutGroup = { title: MessageKey; items: Shortcut[] };
export const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl';

/** Every shortcut the app has, by job, in the dialog's two columns (one after the other on a phone). `single`: a one-key shortcut that the Settings switch can turn off. */
const COLUMNS: ShortcutGroup[][] = [
  [
    {
      title: 'shortcuts.groupPosts',
      items: [
        { keys: [['J'], ['↓']], label: 'shortcuts.next' },
        { keys: [['K'], ['↑']], label: 'shortcuts.prev' },
        { keys: [['↵']], label: 'shortcuts.open' },
        { keys: [['O']], label: 'shortcuts.openX', single: true },
        { keys: [['S']], label: 'shortcuts.star', single: true },
        { keys: [['R']], label: 'shortcuts.read', single: true },
        { keys: [['E']], label: 'shortcuts.archive', single: true },
        { keys: [['T']], label: 'shortcuts.tag', single: true },
        { keys: [['N']], label: 'shortcuts.note', single: true },
        { keys: [['M']], label: 'shortcuts.collection', single: true },
        { keys: [['C']], label: 'shortcuts.category', single: true },
        { keys: [['D']], label: 'shortcuts.remove', single: true },
      ],
    },
    {
      title: 'nav.recall',
      items: [
        { keys: [['Space']], label: 'recall.showPost' },
        { keys: [['1'], ['2'], ['3'], ['4']], label: 'recall.rate', single: true },
        { keys: [['S']], label: 'recall.skip', single: true },
        { keys: [['L']], label: 'recall.openLink', single: true },
        { keys: [['R']], label: 'shortcuts.sayPost', single: true },
      ],
    },
    {
      title: 'shortcuts.groupGeneral',
      items: [
        { keys: [[MOD, 'K']], label: 'shortcuts.palette' },
        { keys: [['/']], label: 'shortcuts.search', single: true },
        { keys: [[MOD, 'Z'], ['Z']], label: 'shortcuts.undo' },
        { keys: [['1'], ['2'], ['3'], ['4']], label: 'shortcuts.layouts', single: true },
        { keys: [['Alt', 'T']], label: 'shortcuts.toasts' },
        { keys: [['?']], label: 'shortcuts.help', single: true },
      ],
    },
  ],
  [
    {
      title: 'shortcuts.groupSelect',
      items: [
        { keys: [['X']], label: 'shortcuts.select', single: true },
        { keys: [['⇧', 'J'], ['⇧', 'K']], label: 'shortcuts.extend' },
        { keys: [['⇧', 'Click']], label: 'shortcuts.range' },
        { keys: [[MOD, 'A']], label: 'shortcuts.selectAll' },
        { keys: [['⇧', 'E']], label: 'shortcuts.archiveSelected', single: true },
        { keys: [['⇧', 'C'], ['⇧', 'M'], ['⇧', 'T']], label: 'shortcuts.repeat', single: true },
        { keys: [['Esc']], label: 'shortcuts.esc' },
      ],
    },
    {
      title: 'shortcuts.groupGoTo',
      items: [
        { keys: [['G', 'H']], label: 'nav.home', single: true },
        { keys: [['G', 'A']], label: 'nav.all', single: true },
        { keys: [['G', 'U']], label: 'nav.unread', single: true },
        { keys: [['G', 'S']], label: 'nav.starred', single: true },
        { keys: [['G', 'E']], label: 'nav.archive', single: true },
        { keys: [['G', 'I']], label: 'nav.insights', single: true },
        { keys: [['G', 'R']], label: 'nav.recall', single: true },
        { keys: [['G', 'L']], label: 'nav.shelf', single: true },
        { keys: [['G', 'Q']], label: 'nav.ask', single: true },
        { keys: [['G', 'W']], label: 'nav.wrapped', single: true },
        { keys: [['G', 'C']], label: 'sidebar.manageCategories', single: true },
        { keys: [['G', ',']], label: 'nav.settings', single: true },
      ],
    },
  ],
];

const SPOKEN: Record<string, MessageKey> = { '↵': 'key.enter', '↑': 'key.up', '↓': 'key.down', '⇧': 'key.shift', '⌘': 'key.command', Esc: 'key.escape', Space: 'key.space', Click: 'key.click', '/': 'key.slash', '?': 'key.question', ',': 'key.comma' };
/** "⇧ J" → "Shift J" for screen readers (the keycaps themselves are decorative). */
const speak = (keys: string[][]) => keys.map((combo) => combo.map((k) => (SPOKEN[k] ? t(SPOKEN[k]) : k)).join(' ')).join(` ${t('key.or')} `);

export function ShortcutsDialog() {
  useT();
  const open = useUi((s) => s.shortcutsOpen);
  const setOpen = useUi((s) => s.setShortcutsOpen);
  const [settings] = useSettings();
  const off = !settings.singleKeyShortcuts;
  return (
    <Dialog open={open} onOpenChange={setOpen} title={t('shortcuts.title')} className="max-w-3xl" scrollLabel={t('shortcuts.title')}>
      {off ? (
        <p className="mb-4 rounded-lg bg-panel-2 px-3 py-2 text-[13px] text-fg-2">
          {t('shortcuts.singleOff')}{' '}
          <button
            type="button"
            className="font-medium text-accent underline-offset-4 hover:underline"
            onClick={() => {
              setOpen(false);
              navigate('#/settings/general');
            }}
          >
            {t('nav.settings')}
          </button>
        </p>
      ) : null}
      <div className="flex flex-col gap-x-12 gap-y-5 sm:flex-row">
        {COLUMNS.map((groups) => (
          <div key={groups[0]!.title} className="flex min-w-0 flex-1 flex-col gap-5">
            {groups.map((g) => (
              <section key={g.title} aria-labelledby={`sc-${g.title}`}>
                <h3 id={`sc-${g.title}`} className="mb-1 text-[13px] leading-5 font-medium text-fg">
                  {t(g.title)}
                </h3>
                <table className="w-full border-collapse text-[13px] leading-5">
                  <tbody>
                    {g.items.map(({ keys, label, single }) => (
                      <tr key={label} className={cn(off && single && 'opacity-50')}>
                        <th scope="row" className="h-7 py-0.5 pr-3 text-left font-normal text-fg-2">
                          {t(label)}
                        </th>
                        <td className="h-7 py-0.5 text-right whitespace-nowrap">
                          <span className="sr-only">{off && single ? t('shortcuts.offSuffix', { keys: speak(keys) }) : speak(keys)}</span>
                          <span aria-hidden className="inline-flex items-center justify-end gap-1">
                            {keys.map((combo, i) => (
                              <span key={combo.join('+')} className="inline-flex items-center gap-1">
                                {i > 0 ? <span className="px-0.5 text-[11px] text-muted">/</span> : null}
                                {combo.map((k) => (
                                  <Kbd key={k} always>
                                    {k}
                                  </Kbd>
                                ))}
                              </span>
                            ))}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))}
          </div>
        ))}
      </div>
      <p className="mt-4 text-[13px] leading-5 text-muted">{t('shortcuts.shelf')}</p>
    </Dialog>
  );
}
