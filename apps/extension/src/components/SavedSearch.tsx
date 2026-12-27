import { ArrowDown, ArrowUp, BookmarkPlus, ChevronDown, Pencil, Trash } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { t, useT } from '@/i18n';
import { record } from '@/lib/library-ops';
import { freeName, MAX_SAVED, MAX_SAVED_NAME, moveSaved, removeSaved, renameSaved, saveSearch, type SavedSearch } from '@/lib/saved-searches';
import type { Scope, SortKey } from '@/lib/query';
import { useUi } from '@/store/ui';
import { FIELD_LABEL } from './Dialogs';
import { Dialog, Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from './ui/overlays';
import { Button, cn, Input } from './ui/primitives';

export interface SearchNow {
  q: string;
  sort: SortKey;
  scope: Scope;
}

/** Names the search on screen, or gives a saved one another name. */
export function SaveSearchDialog() {
  useT();
  const search = useUi((s) => s.namingSearch);
  const setSearch = useUi((s) => s.setNamingSearch);
  const [name, setName] = useState('');
  const formId = useId();
  const inputId = useId();
  useEffect(() => {
    if (search) setName(search.name);
  }, [search]);
  const valid = !!name.trim();
  const submit = async () => {
    if (!search || !valid) return;
    setSearch(null);
    if (search.id) return void renameSaved(search.id, name);
    const got = await saveSearch({ ...search, name });
    if (got) {
      useUi.getState().setShowSaved(true);
      toast.success(t('saved.done', { name: got }), { description: t('saved.where') });
    } else toast(t('saved.full', { count: MAX_SAVED }));
  };
  return (
    <Dialog
      open={!!search}
      onOpenChange={(o) => !o && setSearch(null)}
      title={t(search?.id ? 'saved.rename' : 'saved.save')}
      description={t('saved.desc')}
      className="max-w-md"
      footer={
        <div className="ml-auto flex gap-2">
          <Button type="button" variant="outline" onClick={() => setSearch(null)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form={formId} variant="primary" disabled={!valid}>
            {t('common.save')}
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
          {t('saved.name')}
        </label>
        <Input id={inputId} data-autofocus value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.currentTarget.select()} maxLength={MAX_SAVED_NAME} autoComplete="off" spellCheck={false} />
      </form>
    </Dialog>
  );
}

const nameIt = (now: SearchNow, list: readonly SavedSearch[]) => useUi.getState().setNamingSearch({ ...now, q: now.q.trim(), name: freeName(now.q.trim().slice(0, MAX_SAVED_NAME), list) });

async function remove(s: SavedSearch) {
  record(t('saved.removed', { name: s.name }), [], await removeSaved(s.id), { toast: true });
}

/** Beside the title: where there is no room for both, this is what gets shorter, and never the title (a hundredth of a pixel less would cost it its last letters). */
const GIVES_WAY = 'min-w-7 shrink-[99999]';

/** What can be done with the search on screen, as rows of a menu. */
export function SavedSearchItems({ now, list, saved }: { now: SearchNow; list: readonly SavedSearch[]; saved?: SavedSearch }) {
  useT();
  if (!saved) {
    return (
      <MenuItem onSelect={() => nameIt(now, list)}>
        <BookmarkPlus /> {t('saved.save')}
      </MenuItem>
    );
  }
  const at = list.indexOf(saved);
  return (
    <>
      <MenuItem onSelect={() => useUi.getState().setNamingSearch(saved)}>
        <Pencil /> {t('saved.rename')}
      </MenuItem>
      {at > 0 ? (
        <MenuItem onSelect={() => void moveSaved(saved.id, -1)}>
          <ArrowUp /> {t('saved.up')}
        </MenuItem>
      ) : null}
      {at < list.length - 1 ? (
        <MenuItem onSelect={() => void moveSaved(saved.id, 1)}>
          <ArrowDown /> {t('saved.down')}
        </MenuItem>
      ) : null}
      <MenuSeparator />
      <MenuItem danger onSelect={() => void remove(saved)}>
        <Trash /> {t('saved.remove')}
      </MenuItem>
    </>
  );
}

/** Beside the title while something is searched for: "Save search", or the name it is saved under. */
export function SavedSearchButton({ now, list, saved }: { now: SearchNow; list: readonly SavedSearch[]; saved?: SavedSearch }) {
  useT();
  if (!saved) {
    return (
      <Button size="xs" variant="ghost" data-save-search className={cn(GIVES_WAY, 'flex-wrap content-start gap-y-0 overflow-hidden')} aria-label={t('saved.short')} onClick={() => nameIt(now, list)}>
        {/* All of its words or none: they wrap below the icon, out of sight. */}
        <span aria-hidden className="grid h-7 place-items-center">
          <BookmarkPlus />
        </span>
        <span className="leading-7">{t('saved.short')}</span>
      </Button>
    );
  }
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button size="xs" variant="ghost" data-saved-search className={GIVES_WAY} aria-label={t('saved.actions', { name: saved.name })}>
          <span className="min-w-0 truncate">{saved.name}</span>
          <ChevronDown aria-hidden />
        </Button>
      </MenuTrigger>
      <MenuContent align="start" className="w-52">
        <SavedSearchItems now={now} list={list} saved={saved} />
      </MenuContent>
    </Menu>
  );
}

/** The same in the More menu, where the bar has no room for a button. */
export function SavedSearchGroup(props: { now: SearchNow; list: readonly SavedSearch[]; saved?: SavedSearch }) {
  return (
    <>
      {props.saved ? <MenuLabel>{props.saved.name}</MenuLabel> : null}
      <SavedSearchItems {...props} />
      <MenuSeparator />
    </>
  );
}
