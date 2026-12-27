import { Command } from 'cmdk';
import { Dialog as D } from 'radix-ui';
import {
  Archive,
  Bot,
  Brain,
  ChartColumn,
  ClipboardCopy,
  Download,
  FileText,
  FolderPlus,
  Gift,
  Hash,
  Heart,
  House,
  Images,
  Inbox,
  Keyboard,
  Globe,
  Layers,
  LayoutGrid,
  Library,
  List,
  ListChecks,
  MessagesSquare,
  Monitor,
  Moon,
  Pencil,
  Quote,
  RefreshCw,
  Rows3,
  Rows4,
  Search,
  Settings,
  Star,
  Sun,
  Table2,
  Undo2,
  Zap,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { catName, setLocale, useLocale, useT } from '@/i18n';
import { HAS_AI, HAS_PRO } from '@/lib/build';
import { copyMarkdown, exportCsv, exportJson, exportMarkdown, exportObsidian } from '@/lib/export';
import { fmtNumber, fmtShortDate } from '@/lib/format';
import { useOverlayHistory } from '@/lib/menu-history';
import { postDate } from '@/lib/post-date';
import { undoLast } from '@/lib/library-ops';
import { saidCommand, type SaidCommand } from '@/lib/palette-command';
import { orderGroups } from '@/lib/palette-order';
import { applyOperators, foldText, isEmptyQuery, mayRelate, parseQuery, withoutUnfinished } from '@/lib/query';
import { listed, searchIndex } from '@/lib/scan-search';
import type { ViewMode } from '@/lib/storage';
import type { Bookmark } from '@/lib/types';
import { useLibrary, type LibraryData } from '@/hooks/library';
import { navigate, scopeHash, searchLibrary, useRoute } from '@/hooks/route';
import { useSettings } from '@/hooks/data';
import { usePhone } from '@/hooks/media';
import { copyForAi, openForAi } from '@/store/for-ai';
import { useUi } from '@/store/ui';
import { Avatar } from './Brand';
import { CategoryGlyph } from './CategoryGlyph';
import { CollectionGlyph } from './CollectionGlyph';
import { MOD } from './Dialogs';
import { runExport } from './run-export';
import { requestCite } from './shelf/cite-request';
import { startSync } from './SyncControl';
import { excerpt, Highlight, highlightRegex, postLang } from './TweetText';
import { focusOrigin, highlightCls, returnFocus } from './ui/overlays';
import { Kbd, cn } from './ui/primitives';

/** One row of the palette. `value` is its stable id; `words` is what typing matches (plus the label). */
interface Entry {
  value: string;
  label: string;
  /** Extra search words (always includes the English name, so commands are findable in any UI language). */
  words?: string;
  /** What it is called after a verb ("switch to dark mode"), in full: then Enter runs it. */
  means?: string[];
  icon: ReactNode;
  hint?: ReactNode;
  /** Words about the command, not a count: on a phone they go under the label, which would be cut short beside them. */
  note?: string;
  keys?: string[];
  lang?: string;
  /** A post: who, when, and its words around what was typed, on two lines. */
  post?: { date: string; words: string; mark: RegExp | null };
  run: () => void;
}

interface Group {
  id: string;
  heading: string;
  entries: Entry[];
}

const MAX_POSTS = 5;
/** People and tags are jump targets only once something is typed, and only the best few. */
const MAX_PEOPLE = 5;
const MAX_TAGS = 5;

/** Enter runs the best match only from this score up: the label has the typed words, each at the start of a word. Below it, Enter searches. */
const SURE = 3;

/**
 * 0 = no match. Higher is better: 5 is the whole label, 4 its start, 3 the start of a word in it, 2 the start of a
 * word in `words`, 1 the middle of a word in the label.
 */
export function matchScore(query: string, label: string, words = ''): number {
  return scoreFolded(tokensOf(query), foldText(label), foldText(words));
}

const tokensOf = (query: string) => foldText(query).split(/\s+/).filter(Boolean);

/** One or two Latin letters are inside too many words ("ui" in "quick"); two characters of Chinese or Japanese are a word. */
const midWord = (tok: string) => tok.length > 2 || /[^\x00-\x7f]/.test(tok);

/** `matchScore` for text that is folded already: a long list is folded once, not on every key. */
function scoreFolded(tokens: string[], l: string, words = ''): number {
  if (!tokens.length) return 1;
  const all = `${l} ${words}`;
  // Most of a long list ends here, before the splits.
  if (!tokens.every((tok) => all.includes(tok))) return 0;
  if (l === tokens.join(' ')) return 5;
  const lw = l.split(/[\s:/·()-]+/);
  const aw = all.split(/[\s:/·()-]+/);
  let score = 4;
  for (const tok of tokens) {
    const s = l.startsWith(tok) ? 4 : lw.some((w) => w.startsWith(tok)) ? 3 : aw.some((w) => w.startsWith(tok)) ? 2 : midWord(tok) && l.includes(tok) ? 1 : 0;
    if (!s) return 0;
    score = Math.min(score, s);
  }
  return score;
}

/**
 * How well an entry answers a command said as a sentence ("go to shelf"). It is a sure match only when its whole name is said:
 * "open ai" and "go to market" are searches as much as commands, so for those the entry is listed and Enter still searches.
 */
export function commandScore(said: SaidCommand | undefined, e: Pick<Entry, 'label' | 'words' | 'means'>, place: boolean): number {
  if (!said) return 0;
  if (e.means?.includes(said.rest)) return 4;
  const score = matchScore(said.rest, e.label, e.words);
  if (score === 5) return 5;
  const named = place && said.strong && score > 0 && tokensOf(said.rest).every((tok) => foldText(`${e.label} ${e.words ?? ''}`).split(/[\s:/·()-]+/).includes(tok));
  return named ? SURE : Math.min(score, SURE - 1);
}

/** The best posts for what is typed, read as the Library reads it: its operators filter, its words are searched for. */
export function palettePosts(typed: string, lib: Pick<LibraryData, 'bookmarks' | 'byId' | 'categories' | 'collections'>): Bookmark[] {
  const pq = parseQuery(withoutUnfinished(typed));
  if (isEmptyQuery(pq)) return [];
  const hits = pq.text.trim() ? searchIndex.search(pq.text, { related: mayRelate(pq) }) : undefined;
  const list = hits ? [...hits.keys(), ...hits.weaker.keys()].flatMap((id) => lib.byId.get(id) ?? []) : lib.bookmarks;
  const all = applyOperators(list, pq, { categories: lib.categories, collections: lib.collections, matchText: (text) => searchIndex.search(text, { related: false }) });
  const { posts: found, scores } = hits ? listed(all, hits) : { posts: all, scores: undefined };
  // One pass, not a sort: a common word or `is:unread` finds most of a big library, and this runs on every key.
  const order = (a: Bookmark, b: Bookmark) => (scores ? scores.get(b.id)! - scores.get(a.id)! : 0) || b.savedAt - a.savedAt;
  const best: Bookmark[] = [];
  for (const b of found) {
    if (best.length === MAX_POSTS && order(b, best[MAX_POSTS - 1]!) >= 0) continue;
    const at = best.findIndex((x) => order(b, x) < 0);
    best.splice(at < 0 ? best.length : at, 0, b);
    if (best.length > MAX_POSTS) best.pop();
  }
  return best;
}

/** Vowel signs stack above and below the letters: 22px a line instead of 20. */
const INDIC_LEADING = '[&:is(:lang(hi),:lang(mr),:lang(bn),:lang(pa),:lang(gu),:lang(ta),:lang(te),:lang(kn),:lang(ml))]:leading-[22px]';

function Row({ entry }: { entry: Entry }) {
  return (
    <Command.Item
      value={entry.value}
      onSelect={entry.run}
      className={cn(
        'relative flex cursor-default gap-3 rounded-lg px-2.5 text-[13px] text-fg-2 [&_svg]:size-4 [&_svg]:text-muted',
        entry.post ? 'items-start py-2' : 'h-9 items-center pointer-coarse:h-11',
        entry.note && 'max-sm:h-11',
        highlightCls,
        'data-[selected=true]:bg-active data-[selected=true]:text-fg data-[selected=true]:before:opacity-100 forced-colors:data-[selected=true]:outline-2 forced-colors:data-[selected=true]:-outline-offset-2 forced-colors:data-[selected=true]:outline-solid',
      )}
    >
      <span aria-hidden className={cn('grid w-5 shrink-0 place-items-center text-[16px]', entry.post && 'mt-px')}>
        {entry.icon}
      </span>
      {entry.post ? (
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2 leading-5">
            <span className="min-w-0 truncate font-medium text-fg">{entry.label}</span>
            <span className="shrink-0 text-[12px] text-muted">{entry.post.date}</span>
          </span>
          <span lang={entry.lang} dir="auto" className={cn('line-clamp-2 leading-5 break-words', INDIC_LEADING)}>
            <Highlight text={entry.post.words} re={entry.post.mark} />
          </span>
        </span>
      ) : (
        <span lang={entry.lang} className={cn('min-w-0 flex-1 truncate', entry.note && 'flex items-center gap-3 max-sm:flex-col max-sm:items-start max-sm:gap-0')}>
          {entry.note ? (
            <>
              <span className="min-w-0 flex-1 truncate max-sm:w-full max-sm:flex-none max-sm:leading-5">{entry.label}</span>{' '}
              <span className="shrink-0 text-[12px] text-muted max-sm:leading-[18px]">{entry.note}</span>
            </>
          ) : (
            entry.label
          )}
        </span>
      )}
      {entry.hint !== undefined ? <span className="shrink-0 text-[12px] text-muted tabular-nums">{entry.hint}</span> : null}
      {entry.keys ? (
        <span aria-hidden className="flex shrink-0 items-center gap-1">
          {entry.keys.map((k) => (
            <Kbd key={k}>{k}</Kbd>
          ))}
        </span>
      ) : null}
    </Command.Item>
  );
}

const groupCls =
  'px-1.5 [&_[cmdk-group-heading]]:px-2.5 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-[12px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:text-muted';

export function CommandPalette() {
  const t = useT();
  const locale = useLocale();
  const route = useRoute();
  const phone = usePhone();
  const open = useUi((s) => s.paletteOpen);
  const setOpen = useUi((s) => s.setPaletteOpen);
  const lib = useLibrary();
  const [settings, update] = useSettings();
  const [value, setValue] = useState('');
  const origin = useRef<HTMLElement | null>(null);
  /** The command moves focus itself (a dialog, the detail panel, another page): don't pull it back. */
  const handedOff = useRef(false);
  const typed = value.trim();
  const typing = open && !!typed;
  const foldedAuthors = useMemo(() => (typing ? lib.authors.map((a) => ({ a, name: foldText(a.name), handle: foldText(a.handle) })) : []), [typing, lib.authors]);

  const close = () => {
    setOpen(false);
    setValue('');
  };
  useOverlayHistory(open, close);
  /** Run a command and close. `stay`: focus goes back to where it was (theme, density, undo …). */
  const act = (fn: () => void, stay = false) => () => {
    handedOff.current = !stay;
    close();
    fn();
  };

  const groups = useMemo<Group[]>(() => {
    if (!open) return [];
    const ui = useUi.getState();
    const go = (hash: string) => act(() => navigate(hash));
    const onLibrary = route.page === 'library';
    const selected = [...ui.selection].map((id) => lib.byId.get(id)).filter((b): b is Bookmark => !!b);
    const dark = document.documentElement.classList.contains('dark');
    const layout = (id: ViewMode, label: string, icon: ReactNode, key: string): Entry => ({
      value: `layout ${id}`,
      label: t('palette.layoutNamed', { name: label }),
      words: `layout view ${id} ${t('library.layout')}`,
      means: [`${id} view`, `${id} layout`],
      icon,
      // The number keys work only in the Library.
      keys: onLibrary ? [key] : undefined,
      run: act(() => {
        ui.setView(id);
        if (!onLibrary) navigate('#/library/all');
      }, onLibrary),
    });

    const pages: Entry[] = [
      { value: `home ${t('nav.home')}`, label: t('nav.home'), words: 'home', icon: <House />, keys: ['G', 'H'], run: go('#/home') },
      { value: `all bookmarks library ${t('nav.all')}`, label: t('nav.all'), words: 'all bookmarks library posts', icon: <Layers />, keys: ['G', 'A'], run: go('#/library/all') },
      { value: `unread inbox ${t('nav.unread')}`, label: t('nav.unread'), words: 'unread inbox new', icon: <Inbox />, keys: ['G', 'U'], run: go('#/library/unread') },
      { value: `starred favorites ${t('nav.starred')}`, label: t('nav.starred'), words: 'starred favorites favourites', icon: <Star />, keys: ['G', 'S'], run: go('#/library/starred') },
      { value: `archive ${t('nav.archive')}`, label: t('nav.archive'), words: 'archive archived', icon: <Archive />, keys: ['G', 'E'], run: go('#/library/archived') },
      { value: `likes ${t('nav.likes')}`, label: t('nav.likes'), words: 'likes liked', icon: <Heart />, run: go('#/library/likes') },
      { value: `insights stats analytics ${t('nav.insights')}`, label: t('nav.insights'), words: 'insights stats analytics charts', icon: <ChartColumn />, keys: ['G', 'I'], run: go('#/insights') },
      { value: `recall review flashcards memory ${t('nav.recall')}`, label: t('nav.recall'), words: 'recall review flashcards memory revise', icon: <Brain />, keys: ['G', 'R'], run: go('#/recall') },
      { value: `shelf resources repos papers tools ${t('nav.shelf')}`, label: t('nav.shelf'), words: 'shelf resources repos papers tools links', icon: <Library />, keys: ['G', 'L'], run: go('#/shelf') },
      { value: `ask your bookmarks question chat answers ${t('nav.ask')}`, label: t('nav.ask'), words: 'ask question chat answers', icon: <MessagesSquare />, keys: ['G', 'Q'], run: go('#/ask') },
      { value: `wrapped year recap ${t('nav.wrapped')}`, label: t('nav.wrapped'), words: 'wrapped year recap', icon: <Gift />, keys: ['G', 'W'], run: go('#/wrapped') },
      { value: 'edit categories', label: t('sidebar.manageCategories'), words: 'edit manage categories', icon: <Pencil />, keys: ['G', 'C'], run: go('#/settings/categories') },
      { value: `settings preferences ${t('nav.settings')}`, label: t('nav.settings'), words: 'settings preferences options', icon: <Settings />, keys: ['G', ','], run: go('#/settings/general') },
      // Where every format is: "export my library" does not say which.
      { value: 'settings data export', label: t('settings.data'), words: 'data export backup restore download', means: ['export', 'download', 'backup', 'back up'], icon: <Download />, run: go('#/settings/data') },
    ];

    // Every export of the whole library has the private notes in it.
    const notes = lib.bookmarks.some((b) => b.note.trim()) ? t('export.withNotes') : undefined;
    const commands: Entry[] = [
      { value: `quick sync bookmarks ${t('palette.quickSync')}`, label: t('palette.quickSync'), words: 'quick sync bookmarks import', means: ['sync', 'sync now'], icon: <Zap />, run: act(() => void startSync('bookmark', 'quick')) },
      { value: `full sync bookmarks refresh ${t('palette.fullSync')}`, label: t('palette.fullSync'), words: 'full sync bookmarks refresh resync', icon: <RefreshCw />, run: act(() => void startSync('bookmark', 'full')) },
      { value: `import likes ${t('palette.importLikes')}`, label: t('palette.importLikes'), words: 'import likes', icon: <Heart />, run: act(() => void startSync('like', 'full')) },
      { value: `new collection create ${t('sidebar.newCollection')}`, label: t('sidebar.newCollection'), words: 'new collection create folder', icon: <FolderPlus />, run: act(() => ui.openCollectionDialog()) },
      {
        value: 'cite links',
        label: t('palette.cite'),
        words: 'cite citation citations bibtex ris zotero mendeley endnote reference references bibliography papers research shelf',
        icon: <Quote />,
        run: act(() => {
          requestCite();
          if (route.page !== 'shelf') navigate('#/shelf/papers');
        }),
      },
      { value: 'undo last action', label: t('palette.undo'), words: 'undo revert', icon: <Undo2 />, keys: [MOD, 'Z'], run: act(() => void undoLast(), true) },
      ...(onLibrary
        ? [{ value: 'select posts mode', label: ui.selectMode ? t('library.doneSelecting') : t('library.selectPosts'), words: 'select posts multiple bulk', icon: <ListChecks />, keys: ['X'], run: act(() => ui.setSelectMode(!ui.selectMode), true) } satisfies Entry]
        : []),
      layout('grid', t('view.grid'), <LayoutGrid />, '1'),
      layout('list', t('view.list'), <List />, '2'),
      layout('table', t('view.table'), <Table2 />, '3'),
      layout('gallery', t('view.gallery'), <Images />, '4'),
      settings.density === 'compact'
        ? { value: 'density comfortable rows', label: t('palette.densityComfortable'), words: 'density comfortable rows spacing roomy', means: ['comfortable rows'], icon: <Rows3 />, run: act(() => void update({ density: 'comfortable' }), true) }
        : { value: 'density compact rows', label: t('palette.densityCompact'), words: 'density compact rows spacing dense', means: ['compact rows'], icon: <Rows4 />, run: act(() => void update({ density: 'compact' }), true) },
      {
        value: `toggle theme dark light mode ${t('palette.toggleDark')}`,
        label: dark ? t('palette.themeLight') : t('palette.themeDark'),
        words: `toggle theme dark light mode appearance ${t('palette.toggleDark')}`,
        means: dark ? ['light mode', 'light theme', 'लाइट मोड', 'लाइट थीम'] : ['dark mode', 'dark theme', 'डार्क मोड', 'डार्क थीम'],
        icon: dark ? <Sun /> : <Moon />,
        run: act(() => void update({ theme: document.documentElement.classList.contains('dark') ? 'light' : 'dark' }), true),
      },
      ...(settings.theme === 'system'
        ? []
        : [{ value: 'theme system match device', label: t('palette.themeSystem'), words: 'theme system auto device appearance', means: ['system theme', 'device theme'], icon: <Monitor />, run: act(() => void update({ theme: 'system' }), true) } satisfies Entry]),
      ...(locale === 'en'
        ? []
        : [
            {
              value: 'language english',
              label: 'Use English',
              lang: 'en',
              words: `language english ${t('settings.language')}`,
              means: ['english'],
              icon: <Globe />,
              run: act(() => {
                void setLocale('en');
                void update({ language: 'en' });
              }, true),
            } satisfies Entry,
          ]),
      ...(locale === 'hi'
        ? []
        : [
            {
              value: 'language hindi',
              label: 'हिन्दी में इस्तेमाल करें',
              lang: 'hi',
              words: `language hindi हिंदी ${t('settings.language')}`,
              means: ['hindi'],
              icon: <Globe />,
              run: act(() => {
                void setLocale('hi');
                void update({ language: 'hi' });
              }, true),
            } satisfies Entry,
          ]),
      { value: 'language more languages', label: t('sidebar.moreLanguages'), words: `language languages bengali marathi telugu tamil gujarati kannada malayalam punjabi ${t('settings.language')}`, icon: <Globe />, run: go('#/settings/general') },
      ...(HAS_AI ? [{ value: `ai categorize settings ${t('palette.aiSettings')}`, label: t('palette.aiSettings'), words: `ai categorize settings key nvidia${HAS_PRO ? ' pro' : ''}`, icon: <Bot />, run: go('#/settings/ai') }] : []),
      { value: 'copy markdown notion', label: t('palette.copyNotion'), note: notes, words: 'copy notion markdown clipboard', icon: <ClipboardCopy />, run: act(() => void runExport(() => copyMarkdown()), true) },
      // The posts that are selected; with none, a file of the whole library. The number says which.
      ...(selected.length
        ? [{ value: 'copy for an ai app', label: t('forAi.copy'), words: 'copy ai app claude chatgpt gemini paste clipboard', icon: <ClipboardCopy />, hint: fmtNumber(selected.length), run: act(() => void copyForAi(selected), true) } satisfies Entry]
        : []),
      { value: 'save file for an ai app', label: t('forAi.save'), words: 'save export file ai app claude chatgpt gemini attach txt download', icon: <FileText />, hint: fmtNumber(selected.length || lib.counts.total), run: act(() => void openForAi(selected.length ? selected : lib.partial ? undefined : lib.bookmarks)) },
      // Every format Settings → Data offers.
      { value: `export markdown notion ${t('palette.exportMd')}`, label: t('palette.exportMd'), note: notes, words: 'export markdown md notion download', icon: <Download />, run: act(() => void runExport(() => exportMarkdown()), true) },
      { value: `export csv spreadsheet ${t('palette.exportCsv')}`, label: t('palette.exportCsv'), note: notes, words: 'export csv spreadsheet excel sheets download', icon: <Download />, run: act(() => void runExport(() => exportCsv()), true) },
      { value: `export obsidian vault ${t('palette.exportObsidian')}`, label: t('palette.exportObsidian'), note: notes, words: 'export obsidian vault zip download', icon: <Download />, run: act(() => void runExport(() => exportObsidian()), true) },
      { value: `export backup json ${t('palette.backup')}`, label: t('palette.backup'), note: notes, words: 'export backup json download', icon: <Download />, run: act(() => void runExport(() => exportJson()), true) },
      { value: `keyboard shortcuts help ${t('palette.shortcuts')}`, label: t('palette.shortcuts'), words: 'keyboard shortcuts help keys', icon: <Keyboard />, keys: ['?'], run: act(() => ui.setShortcutsOpen(true)) },
    ];

    const collections: Entry[] = lib.collections.map((c) => ({
      // Not the name: two collections may share one, and the arrow keys stop at a value that comes twice.
      value: `collection:${c.id}`,
      label: c.name,
      words: 'collection',
      icon: <CollectionGlyph collection={c} />,
      hint: fmtNumber(lib.counts.collections.get(c.id) ?? 0),
      run: go(scopeHash({ kind: 'collection', value: c.id })),
    }));

    const categories: Entry[] = lib.categories
      .filter((c) => c.enabled)
      .map((c) => ({
        value: `category:${c.id}`,
        label: catName(c),
        words: `category ${c.name}`,
        icon: <CategoryGlyph category={c} />,
        hint: fmtNumber(lib.counts.categories.get(c.id) ?? 0),
        run: go(scopeHash({ kind: 'category', value: c.id })),
      }));

    // Nothing typed: places first (Enter goes Home), then what you can do.
    if (!typed) {
      return [
        { id: 'pages', heading: t('palette.goTo'), entries: pages },
        { id: 'commands', heading: t('palette.actions'), entries: commands },
        { id: 'collections', heading: t('common.collections'), entries: collections },
        { id: 'categories', heading: t('sidebar.categories'), entries: categories },
      ].filter((g) => g.entries.length);
    }

    // Typed: the best match on top, then what else matches, group by group in the order of the untyped list (lib/palette-order),
    // then up to five posts, then "Search …". With no sure match "Search …" is the first row instead, so Enter searches.
    const said = saidCommand(typed);
    const rank = (id: string, heading: string, entries: Entry[]) => {
      const scored = entries.map((e) => ({ e, s: Math.max(matchScore(typed, e.label, e.words), commandScore(said, e, id !== 'commands')) })).filter((x) => x.s > 0);
      scored.sort((a, b) => b.s - a.s);
      return { id, heading, entries: scored.map((x) => x.e), best: scored[0]?.s ?? 0 };
    };
    /** The best few of a long list (authors, tags), scored before any row is built. Lists arrive most-used first, which breaks ties. */
    const top = <T,>(id: string, heading: string, list: T[], limit: number, score: (x: T) => number, build: (x: T) => Entry) => {
      const scored = list.map((x) => ({ x, s: score(x) })).filter((p) => p.s > 0);
      scored.sort((a, b) => b.s - a.s);
      return { id, heading, entries: scored.slice(0, limit).map((p) => build(p.x)), best: scored[0]?.s ?? 0 };
    };
    // People you saved posts from ("dan" → Dan Ortiz) and your tags ("agents" → #agents), typed with or without @ and #.
    const bare = tokensOf(typed.replace(/^[@#]/, '') || typed);
    const people = top(
      'people',
      t('palette.people'),
      foldedAuthors,
      MAX_PEOPLE,
      (x) => Math.max(scoreFolded(bare, x.name), scoreFolded(bare, x.handle)),
      ({ a }): Entry => ({
        value: `author:${a.handle}`,
        label: a.name || `@${a.handle}`,
        icon: <Avatar src={a.avatar} name={a.name} handle={a.handle} size={20} />,
        hint: `@${a.handle} · ${fmtNumber(a.count)}`,
        run: go(scopeHash({ kind: 'author', value: a.handle })),
      }),
    );
    const tags = top(
      'tags',
      t('common.tags'),
      lib.tags,
      MAX_TAGS,
      ([tag]) => scoreFolded(bare, foldText(tag)),
      ([tag, count]): Entry => ({ value: `tag:${tag}`, label: `#${tag}`, icon: <Hash />, hint: fmtNumber(count), run: go(scopeHash({ kind: 'tag', value: tag })) }),
    );
    const { best, rest } = orderGroups(
      [
        rank('pages', t('palette.goTo'), pages),
        rank('commands', t('palette.actions'), commands),
        rank('collections', t('common.collections'), collections),
        rank('categories', t('sidebar.categories'), categories),
        people,
        tags,
      ],
      SURE,
    );

    // What to mark in the posts: the words of the search, not its operators.
    const mark = highlightRegex(parseQuery(typed).highlight);
    const posts: Entry[] =
      typed.length < 2
        ? []
        : palettePosts(typed, lib).map((b) => ({
            value: `post:${b.id}`,
            label: `@${b.author.handle}`,
            lang: b.text ? postLang(b.lang) : undefined,
            icon: <Avatar src={b.author.avatar} name={b.author.name} handle={b.author.handle} size={20} />,
            // "Search …" leaves archived posts out, so say which these are.
            post: { date: [fmtShortDate(postDate(b).at), b.archived ? t('export.col.archived') : ''].filter(Boolean).join(' · '), words: excerpt(b.text || b.card?.title || t('common.mediaPost'), mark), mark },
            run: act(() => ui.openDetail(b.id)),
          }));

    const search: Entry = {
      value: `search:${typed}`,
      label: t('palette.searchAll', { query: typed }),
      icon: <Search />,
      run: act(() => searchLibrary(value)),
    };

    const matches: Group[] = [...rest, ...(posts.length ? [{ id: 'posts', heading: t('palette.bookmarks'), entries: posts }] : [])];
    const searchGroup: Group = { id: 'search', heading: t('palette.search'), entries: [search] };
    return best ? [{ id: 'top', heading: t('palette.topResult'), entries: [best] }, ...matches, searchGroup] : [searchGroup, ...matches];
  }, [open, typed, value, lib, settings.density, settings.theme, locale, route.page]); // eslint-disable-line react-hooks/exhaustive-deps

  // cmdk tells screen readers which row is selected by its id, and looks the id up only when the selected *value*
  // changes. A best match that left the list and came back while typing has a new id: point at the row that is there.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const id = root.current?.querySelector('[cmdk-item][aria-selected="true"]')?.id;
      if (!id) return;
      for (const el of root.current?.querySelectorAll('[cmdk-input], [cmdk-list]') ?? []) {
        if (el.getAttribute('aria-activedescendant') !== id) el.setAttribute('aria-activedescendant', id);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [groups]);

  return (
    <D.Root open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-[60] bg-black/40 data-[state=open]:animate-fade-in" />
        <D.Content
          onOpenAutoFocus={() => {
            origin.current = focusOrigin();
            handedOff.current = false;
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            // A command that opened something (or changed page) owns focus now; otherwise go back where we were.
            if (document.querySelector('[role="dialog"]')) return;
            if (!handedOff.current) return returnFocus(origin.current);
            // Safety net: a command that changed nothing (already on that page) must not strand focus on <body>.
            const from = origin.current;
            setTimeout(() => {
              const lost = !document.activeElement || document.activeElement === document.body;
              if (lost && !document.querySelector('[role="dialog"]')) returnFocus(from);
            }, 150);
          }}
          className="fixed top-[min(13vh,6rem)] left-1/2 z-[61] flex h-[min(560px,70vh)] max-h-[calc(100dvh-min(13vh,6rem)-1rem)] w-[calc(100vw-32px)] max-w-[640px] -translate-x-1/2 animate-rise flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-pop outline-none"
        >
          <D.Title className="sr-only">{t('palette.title')}</D.Title>
          <D.Description className="sr-only">{t('palette.description')}</D.Description>
          <Command ref={root} label={t('palette.title')} loop shouldFilter={false} className="flex min-h-0 flex-1 flex-col">
            <div className="flex shrink-0 items-center gap-3 border-b border-line px-4">
              <Search aria-hidden className="size-4 shrink-0 text-muted" />
              <Command.Input value={value} onValueChange={setValue} aria-label={t('palette.title')} placeholder={t(phone ? 'palette.placeholderShort' : 'palette.placeholder')} className="h-12 min-w-0 text-ellipsis flex-1 bg-transparent text-[15px] text-fg outline-none max-sm:text-[16px] placeholder:text-muted" />
              <span aria-hidden className="kbd-hint">
                <Kbd>Esc</Kbd>
              </span>
            </div>
            <Command.List aria-label={t('palette.results')} className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-1.5 pb-2">
              {groups.map((g) => (
                <Command.Group key={g.id} heading={g.heading} className={groupCls}>
                  {g.entries.map((e) => (
                    <Row key={e.value} entry={settings.singleKeyShortcuts || e.keys?.[0] === MOD ? e : { ...e, keys: undefined }} />
                  ))}
                </Command.Group>
              ))}
            </Command.List>
            <div aria-hidden className="flex shrink-0 items-center gap-4 border-t border-line px-4 py-2 pointer-coarse:hidden text-[12px] text-muted">
              <span className="kbd-hint flex items-center gap-1.5">
                <Kbd>↑</Kbd>
                <Kbd>↓</Kbd> {t('palette.navigate')}
              </span>
              <span className="kbd-hint flex items-center gap-1.5">
                <Kbd>↵</Kbd> {t('palette.open')}
              </span>
              <span className="kbd-hint flex items-center gap-1.5">
                <Kbd>Esc</Kbd> {t('palette.close')}
              </span>
            </div>
          </Command>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
