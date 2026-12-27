import { Search, X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { usePaintMark } from '@/lib/perf';
import { HAS_AI, HAS_PRO, HAS_UPDATE_CHECK } from '@/lib/build';
import type { Settings } from '@/lib/storage';
import { availableUpdate, canCheckForUpdates, checkForUpdate, currentVersion } from '@/lib/update-check';
import { searchLibrary, type Route } from '@/hooks/route';
import { useUpdateState } from '@/hooks/update';
import { inOverlay, isTypingTarget, useUi } from '@/store/ui';
import { AboutSection } from '@/components/settings/AboutSection';
import { AiSection } from '@/components/settings/AiSection';
import { CategoriesSection } from '@/components/settings/CategoriesSection';
import { DataSection } from '@/components/settings/DataSection';
import { GeneralSection } from '@/components/settings/GeneralSection';
import type { Update } from '@/components/settings/parts';
import { DetailPanel } from '@/components/DetailPanel';
import { PlanSection } from '@/components/settings/PlanSection';
import { SECTION_IDS, SECTION_LABEL, searchSettings, type SectionId, type SettingEntry } from '@/components/settings/search';
import { SyncSection } from '@/components/settings/SyncSection';
import { Input, Page, PageHeader, cn } from '@/components/ui/primitives';
import { ScrollStrip } from '@/components/ui/scroll-strip';

const NO_POSTS: never[] = [];

const entryHash = (e: SettingEntry) => `#/settings/${e.section}?at=${e.id}`;

/** `#/settings/data?at=restore` (a settings search result): bring that row into view, focus its control, mark it for a moment. */
function useFoundRow(section: SectionId) {
  const [hash, setHash] = useState(() => location.hash);
  useEffect(() => {
    const onChange = () => setHash(location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  useEffect(() => {
    const at = new URLSearchParams(hash.split('?')[1] ?? '').get('at');
    if (!at || !/^[a-z-]+$/.test(at)) return;
    let row: HTMLElement | null = null;
    // After the section has mounted, and after the shell has moved focus to the page heading.
    const show = setTimeout(() => {
      row = document.querySelector<HTMLElement>(`[data-setting="${at}"]`);
      if (!row) return;
      row.scrollIntoView({ block: 'center' });
      const control = row.querySelector<HTMLElement>('input:not([type="file"]), select, [role="radio"][tabindex="0"], button, a[href]') ?? (row.matches('a[href]') ? row : null);
      control?.focus({ preventScroll: true });
      row.dataset.found = '';
    }, 80);
    const clear = setTimeout(() => row && delete row.dataset.found, 1900);
    return () => {
      clearTimeout(show);
      clearTimeout(clear);
      if (row) delete row.dataset.found;
    };
  }, [hash, section]);
}

/**
 * Another section opens at its top; `?at=` then brings its own row into view. Back and Forward return to where that
 * section was: the browser restores it too early, against the height of the section being left.
 */
function useSectionTop(section: SectionId) {
  const traversed = useRef(false);
  const shown = useRef(section);
  const left = useRef(new Map<SectionId, number>());
  useEffect(() => {
    const nav = (window as { navigation?: EventTarget }).navigation;
    const onNavigate = (e: Event) => {
      traversed.current = (e as Event & { navigationType?: string }).navigationType === 'traverse';
      left.current.set(shown.current, window.scrollY);
    };
    nav?.addEventListener('navigate', onNavigate);
    return () => nav?.removeEventListener('navigate', onNavigate);
  }, []);
  useLayoutEffect(() => {
    if (shown.current === section) return;
    shown.current = section;
    window.scrollTo(0, (traversed.current && left.current.get(section)) || 0);
  }, [section]);
}

export function SettingsView({ route, settings, update, onAi }: { route: Route; settings: Settings; update: Update; onAi: (ids?: string[], force?: boolean) => void }) {
  const t = useT();
  const section = SECTION_IDS.find((s) => s === route.section) ?? 'general';
  usePaintMark('route:settings:painted', true);
  const search = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const [query, setQuery] = useState('');
  const results = query.trim() ? searchSettings(query) : null;
  const updateState = useUpdateState();
  const hasUpdate = HAS_UPDATE_CHECK && !!availableUpdate(updateState, currentVersion());
  useSectionTop(section);
  useFoundRow(section);

  // "/" goes to the search field, as on the other pages that have one.
  const keys = settings.singleKeyShortcuts;
  useEffect(() => {
    if (!keys) return;
    const onKey = (e: KeyboardEvent) => {
      const ui = useUi.getState();
      if (e.key !== '/' || e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || ui.paletteOpen || ui.shortcutsOpen || isTypingTarget(e.target) || inOverlay(e.target)) return;
      e.preventDefault();
      search.current?.focus();
      search.current?.select();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [keys]);

  // The once-a-day version check (a plain GET with no user data). It also runs from here so the
  // About tab is current when someone opens Settings.
  useEffect(() => {
    if (HAS_UPDATE_CHECK && settings.updateCheck && canCheckForUpdates()) void checkForUpdate();
  }, [settings.updateCheck]);

  return (
    <Page>
      <PageHeader title={t('nav.settings')} />
      {/* By the room there is, not by the window: a post open beside Settings takes a third of it. */}
      <div className="@container mt-3 xl:mt-4">
        <div className="xl:@min-[900px]:grid xl:@min-[900px]:grid-cols-[200px_minmax(0,680px)] xl:@min-[900px]:gap-x-16">
          <nav aria-label={t('settings.sections')} className="mb-7 xl:@min-[900px]:sticky xl:@min-[900px]:top-[calc(var(--spacing-under-bar)+16px)] xl:@min-[900px]:h-fit">
            <div className="relative">
              <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted" />
              <Input
                ref={search}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && query) {
                    e.stopPropagation();
                    setQuery('');
                  } else if (e.key === 'Enter' && results?.[0]) {
                    location.hash = entryHash(results[0]);
                    setQuery('');
                  }
                }}
                placeholder={t('settings.search')}
                aria-label={t('settings.search')}
                aria-keyshortcuts={keys ? '/' : undefined}
                aria-controls={results ? resultsId : undefined}
                className="h-8 border-transparent bg-tile pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
              />
              {query ? (
                <button
                  type="button"
                  aria-label={t('library.clearSearch')}
                  onClick={() => {
                    setQuery('');
                    search.current?.focus();
                  }}
                  className="absolute top-1/2 right-1 grid size-6 -translate-y-1/2 place-items-center rounded-md text-muted hover:bg-hover hover:text-fg"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              ) : null}
            </div>
            <p role="status" className={results?.length === 0 ? 'mt-3 px-2.5 text-[13px] leading-5 text-muted' : 'sr-only'}>
              {results ? (results.length ? t('settings.searchCount', { count: results.length }) : t('settings.searchNone')) : ''}
            </p>
            {results ? (
              <ul id={resultsId} className="mt-2 max-xl:max-h-[50vh] max-xl:overflow-y-auto">
                {results.map((e) => (
                  <li key={e.id}>
                    <a href={entryHash(e)} onClick={() => setQuery('')} className="block rounded-lg px-2.5 py-1.5 text-[13px] leading-5 transition-colors duration-150 hover:bg-hover focus-visible:-outline-offset-2">
                      <span className="block text-fg">{t(e.label)}</span>
                      <span className="block text-[12px] leading-4 text-muted">{t(SECTION_LABEL[e.section])}</span>
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              // Below 1280px the sections are a row that scrolls sideways.
              <ScrollStrip className="-mx-5 mt-3 px-5 sm:-mx-8 sm:px-8 xl:@min-[900px]:items-stretch xl:@min-[900px]:mx-0 xl:@min-[900px]:flex-col xl:@min-[900px]:gap-px xl:@min-[900px]:overflow-visible xl:@min-[900px]:px-0">
                {SECTION_IDS.map((id) => {
                  const current = section === id;
                  return (
                    <a
                      key={id}
                      href={`#/settings/${id}`}
                      aria-current={current ? 'page' : undefined}
                      className={cn(
                        'inline-flex h-8 shrink-0 items-center gap-2 rounded-lg px-2.5 text-[13px] whitespace-nowrap transition-colors duration-150 focus-visible:-outline-offset-2',
                        current ? 'bg-active font-medium text-fg' : 'text-fg-2 hover:bg-hover hover:text-fg active:bg-active',
                      )}
                    >
                      <span className="min-w-0 truncate">{t(SECTION_LABEL[id])}</span>
                      {id === 'about' && hasUpdate ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent" /> : null}
                    </a>
                  );
                })}
              </ScrollStrip>
            )}
          </nav>
          <div className="@container min-w-0 max-w-[680px]">
            {section === 'general' ? <GeneralSection settings={settings} update={update} /> : null}
            {section === 'categories' ? <CategoriesSection /> : null}
            {HAS_AI && section === 'ai' ? <AiSection settings={settings} update={update} onAi={onAi} /> : null}
            {section === 'sync' ? <SyncSection settings={settings} update={update} /> : null}
            {section === 'data' ? <DataSection /> : null}
            {HAS_PRO && section === 'plan' ? <PlanSection settings={settings} update={update} /> : null}
            {section === 'about' ? <AboutSection settings={settings} update={update} updateState={updateState} /> : null}
          </div>
        </div>
      </div>
      {/* The command palette opens posts from every page; there is no list here to step through. */}
      <DetailPanel items={NO_POSTS} onSearch={searchLibrary} />
    </Page>
  );
}
