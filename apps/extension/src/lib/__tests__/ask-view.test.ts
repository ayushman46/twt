/** The Ask page: what happens to a question between the field, the conversation and the saved answers. */
import { toast } from 'sonner';
import { beforeEach, expect, it, vi } from 'vitest';
import { Composer } from '@/components/ask/Composer';
import { Start } from '@/components/ask/Start';
import { TurnView } from '@/components/ask/Turn';
import { useAsk, type Turn } from '@/components/ask/store';
import { PageHeader } from '@/components/ui/primitives';
import { VoiceSearchButton } from '@/components/VoiceSearchButton';
import { t } from '@/i18n';
import { AskView } from '@/views/AskView';
import { askAi, loadAskHistory, saveToAskHistory } from '../ask';
import { bestPosts } from '../best-posts';
import { announceWipe } from '../wipe-signal';
import { bookmarkStore, type StoreSnapshot } from '../library-store';
import { searchIndex } from '../scan-search';
import { DEFAULT_SETTINGS, type Settings } from '../storage';
import { isLinkOnly } from '../from-file';
import type { Bookmark } from '../types';
import { mount } from './hooks-runner';

const page = vi.hoisted(() => ({ lib: {} as Record<string, unknown> }));
vi.mock('@/hooks/library', () => ({ useLibrary: () => page.lib }));
vi.mock('../ask', async (original) => ({ ...(await original<typeof import('../ask')>()), askAi: vi.fn(), ensureAiAccess: async () => undefined }));

const post = (id: string, text: string): Bookmark =>
  ({ id, text, url: `https://x.com/a/status/${id}`, author: { id: 'a', handle: 'writer', name: 'Writer', avatar: '', verified: false }, createdAt: 1, savedAt: Number(id), updatedAt: 1, sources: ['bookmark'], media: [], links: [], hashtags: [], mentions: [], metrics: {}, category: 'other', facets: [], tags: [], collections: [], note: '', read: false, starred: false, archived: false }) as unknown as Bookmark;

const RUST = post('1', 'Rust ownership explained with small examples');
const CRICKET = post('2', 'Cricket batting drills for beginners');
const NEW = post('3', 'A sourdough bread recipe');

function library(bookmarks: Bookmark[], partial = false) {
  searchIndex.sync(bookmarks);
  const none = new Map();
  page.lib = { loading: false, partial, failed: false, bookmarks, byId: new Map(bookmarks.map((b) => [b.id, b])), categories: [], categoryMap: none, collections: [], collectionMap: none, authors: [], tags: [], counts: { all: bookmarks.length, total: bookmarks.length, archived: 0, categories: none } };
}

const OFF: Settings = DEFAULT_SETTINGS;
const ON: Settings = { ...OFF, ai: { ...OFF.ai, provider: 'byok', apiKey: 'test' } };
const open = (settings: Settings) => mount(AskView, { route: { page: 'ask' } as never, settings });
const turns = () => useAsk.getState().turns;
const settled = () => vi.waitFor(() => expect(turns().map((t) => t.status).filter((s) => s !== 'done' && s !== 'error' && s !== 'stopped')).toEqual([]));
const turn = (p: Partial<Turn>): Turn => ({ id: 'x', question: 'q', at: 1, status: 'done', mode: 'ai', answer: '', contextIds: [], citedIds: [], matchIds: [], ...p });

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal('localStorage', memory());
  vi.stubGlobal('sessionStorage', memory());
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  useAsk.getState().reset();
  library([RUST, CRICKET, NEW]);
  vi.mocked(askAi).mockReset().mockImplementation(async ({ context }) => ({ answer: 'New answer [1]', contextIds: context.map((b) => b.id), citedIds: [context[0]!.id], model: 'm' }) as never);
});

/** The library as the store has it: only the newest post until `finish`. */
function stillLoading() {
  let snap: StoreSnapshot = { list: [NEW], partial: true, version: 1, failed: false };
  const listeners = new Set<() => void>();
  vi.spyOn(bookmarkStore, 'get').mockImplementation(() => snap);
  vi.spyOn(bookmarkStore, 'subscribe').mockImplementation((fn) => {
    listeners.add(fn);
    return () => void listeners.delete(fn);
  });
  library([NEW], true);
  const tell = (next: Partial<StoreSnapshot>) => {
    snap = { ...snap, ...next, version: snap.version + 1 };
    for (const l of [...listeners]) l();
  };
  return { listeners, tell, finish: () => (library([RUST, CRICKET, NEW]), tell({ list: [RUST, CRICKET, NEW], partial: false })) };
}
const pause = () => new Promise((r) => setTimeout(r, 60));

it('a question asked while the library is loading waits for all of it', async () => {
  const load = stillLoading();
  open(OFF).all(Start)[0]!.onPick('rust ownership');
  await pause();
  expect(turns()[0]).toMatchObject({ status: 'searching' });
  load.tell({}); // a change to a post meanwhile
  await pause();
  expect(turns()[0]).toMatchObject({ status: 'searching' });
  load.finish();
  await settled();
  expect(turns()[0]).toMatchObject({ status: 'done', matchIds: ['1'] });
  expect(load.listeners.size).toBe(0);
});

it('that wait ends with Stop, and with a library that cannot be read', async () => {
  const load = stillLoading();
  const view = open(OFF);
  view.all(Start)[0]!.onPick('rust ownership');
  view.all(Composer)[0]!.onStop();
  await settled();
  expect(turns()[0]).toMatchObject({ status: 'stopped' });
  view.all(TurnView)[0]!.onRetry(turns()[0]);
  load.tell({ failed: true });
  await settled();
  expect(turns()[0]).toMatchObject({ status: 'error', errorKey: 'ask.error.generic' });
  expect(load.listeners.size).toBe(0);
});

it('"Try again" on an earlier follow-up asks it in its place, about what came before it', async () => {
  const about = (id: string, question: string, b: Bookmark) => turn({ id, question, topic: question, answer: `On ${question} [1]`, contextIds: [b.id], citedIds: [b.id] });
  for (const t of [about('a', 'rust ownership', RUST), turn({ id: 'b', question: 'tell me more', status: 'error', error: 'offline' }), about('c', 'cricket batting', CRICKET)]) useAsk.getState().add(t);
  const view = open(ON);
  view.all(Composer)[0]!.onChange('a draft');
  view.all(TurnView)[1]!.onRetry(turns()[1]);
  await settled();
  expect(turns().map((t) => t.question)).toEqual(['rust ownership', 'tell me more', 'cricket batting']);
  expect(turns()[1]).toMatchObject({ status: 'done', topic: 'rust ownership', contextIds: ['1'] });
  expect(turns()[1]!.error).toBeUndefined();
  expect(vi.mocked(askAi).mock.calls[0]![0].history).toEqual([{ question: 'rust ownership', answer: 'On rust ownership [1]' }]);
  expect(view.all(Composer)[0]!.value).toBe('a draft');
});

it('taking "Unread only" off an earlier list asks again in its place', async () => {
  useAsk.getState().add(turn({ id: 'a', question: 'rust ownership', mode: 'matches', unread: true }));
  useAsk.getState().add(turn({ id: 'b', question: 'cricket batting', topic: 'cricket batting', mode: 'matches', matchIds: ['2'] }));
  open(OFF).all(TurnView)[0]!.onUnread(turns()[0], false);
  await settled();
  expect(turns()).toMatchObject([{ question: 'rust ownership', matchIds: ['1'], unread: false }, { id: 'b' }]);
});

it('stopped before it looked, a question without "Unread only" stays without it', async () => {
  const load = stillLoading();
  useAsk.getState().add(turn({ id: 'a', question: "rust ownership I haven't read", mode: 'matches', unread: true }));
  const view = open(OFF);
  view.all(TurnView)[0]!.onUnread(turns()[0], false);
  view.all(Composer)[0]!.onStop();
  await settled();
  view.all(TurnView)[0]!.onRetry(turns()[0]);
  load.finish();
  await settled();
  expect(turns()[0]).toMatchObject({ status: 'done', unread: false, matchIds: ['1'] });
});

it('a saved follow-up can be asked again', async () => {
  useAsk.getState().add(turn({ id: 'a', question: 'rust ownership', topic: 'rust ownership', answer: 'Rust [1]', contextIds: ['1'], citedIds: ['1'] }));
  const view = open(ON);
  view.all(Composer)[0]!.onChange('tell me more');
  view.all(Composer)[0]!.onSubmit();
  await settled();
  expect(loadAskHistory()[0]).toMatchObject({ question: 'tell me more', topic: 'rust ownership', unread: false });
  useAsk.getState().reset();
  view.all(Start)[0]!.onRestore(loadAskHistory()[0]);
  vi.mocked(askAi).mockClear();
  view.all(TurnView)[0]!.onRetry(turns()[0]);
  await settled();
  expect(turns()[0]!.retry).toBeUndefined();
  expect(vi.mocked(askAi).mock.calls[0]![0].context.map((b) => b.id)).toEqual(['1']);
});

it('answers saved before the topic was kept still open and can be asked again', async () => {
  const view = open(ON);
  view.all(Start)[0]!.onRestore({ id: 'o', question: 'rust ownership', answer: 'Old [1]', contextIds: ['1'], citedIds: ['1'], at: 1 });
  expect(turns()[0]).toMatchObject({ answer: 'Old [1]' });
  view.all(TurnView)[0]!.onRetry(turns()[0]);
  await settled();
  expect(turns()[0]).toMatchObject({ answer: 'New answer [1]' });
});

it('New chat lists an answer that was saved after the page opened', () => {
  useAsk.getState().add(turn({ question: 'rust ownership', answer: 'a' }));
  const view = open(ON);
  view.render();
  // By the page that asked, which is gone since.
  saveToAskHistory({ id: 's', question: 'rust ownership', answer: 'a', contextIds: [], citedIds: [], at: 1 });
  view.all(PageHeader)[0]!.actions.props.onClick();
  expect(view.all(Start)[0]!.recent.map((s: { id: string }) => s.id)).toEqual(['s']);
});

it('Clear can be undone, next to an answer saved since, but not after everything was deleted', () => {
  const saved = (question: string) => ({ id: question, question, answer: 'a', contextIds: [], citedIds: [], at: 1 });
  const success = vi.spyOn(toast, 'success').mockReturnValue('shown');
  const dismiss = vi.spyOn(toast, 'dismiss').mockReturnValue('shown');
  const undo = () => (success.mock.calls.at(-1)![1]!.action as unknown as { onClick: () => void }).onClick();
  saveToAskHistory(saved('rust'));
  saveToAskHistory(saved('cricket'));
  const view = open(ON);
  view.all(Start)[0]!.onClear();
  expect(loadAskHistory()).toEqual([]);
  saveToAskHistory(saved('Rust '));
  undo();
  expect(loadAskHistory().map((s) => s.question)).toEqual(['Rust ', 'cricket']);
  view.render();
  expect(view.all(Start)[0]!.recent).toHaveLength(2);

  // Pressed after leaving Ask and coming back: the page that is there now lists them.
  view.all(Start)[0]!.onClear();
  Object.assign(window, { addEventListener: () => undefined, removeEventListener: () => undefined });
  const back = mount(AskView, { route: { page: 'ask' } as never, settings: ON }, { effects: true });
  expect(back.all(Start)[0]!.recent).toEqual([]);
  undo();
  expect(back.all(Start)[0]!.recent).toHaveLength(2);

  view.all(Start)[0]!.onClear();
  announceWipe();
  expect(dismiss).toHaveBeenCalledWith('shown');
  undo();
  expect(loadAskHistory()).toEqual([]);
});

it('an answer that read only some of the matching posts keeps how many there were', async () => {
  const many = Array.from({ length: 30 }, (_, i) => post(String(i + 10), `Rust note ${'abcdefghijklmnopqrstuvwxyzABCD'[i]}${i}`));
  library([...many, CRICKET]);
  const view = open(ON);
  view.all(Start)[0]!.onPick('What did I save about Rust?');
  await settled();
  expect(turns()[0]).toMatchObject({ matchTotal: 30, contextIds: { length: 12 } });
  expect(loadAskHistory()[0]).toMatchObject({ matchTotal: 30 });
  useAsk.getState().reset();
  view.all(Start)[0]!.onRestore(loadAskHistory()[0]);
  expect(turns()[0]).toMatchObject({ matchTotal: 30 });
});

it('sending ends the dictation: nothing it still hears goes back into the field', async () => {
  const made: Array<{ onresult: ((e: unknown) => void) | null; onend: () => void; abort: () => void }> = [];
  class Recognition {
    onresult = null;
    onend = () => undefined;
    start = () => undefined;
    abort = vi.fn(() => this.onend());
    constructor() {
      made.push(this as never);
    }
  }
  vi.stubGlobal('window', { SpeechRecognition: Recognition });
  vi.stubGlobal('navigator', { languages: ['en-US'] });
  const onResult = vi.fn();
  const onListeningChange = vi.fn();
  const props = { onResult, onListeningChange, disabled: false };
  const mic = mount(VoiceSearchButton, props, { effects: true });
  mic.all('button')[0]!.onClick();
  await vi.waitFor(() => expect(mic.all('button')[0]!['aria-label']).toBe(t('voice.stop')));
  const heard = { results: [{ 0: { transcript: 'rust ownership' }, isFinal: true }] };
  made[0]!.onresult!(heard);
  expect(onResult).toHaveBeenCalledTimes(1);
  mic.render({ ...props, disabled: true });
  made[0]!.onresult?.(heard);
  expect(onResult).toHaveBeenCalledTimes(1);
  expect(made[0]!.abort).toHaveBeenCalledTimes(1);
  mic.render();
  mic.render();
  expect(onListeningChange).toHaveBeenLastCalledWith(false);
});

it('a question sent while the microphone prompt is open: no dictation begins after it', async () => {
  const made = vi.fn();
  vi.stubGlobal('window', { SpeechRecognition: class { constructor() { made(); } start() {} abort() {} } });
  let allow = (_: unknown) => undefined as void;
  vi.stubGlobal('navigator', { languages: ['en-US'], mediaDevices: { getUserMedia: () => new Promise((r) => (allow = r)) } });
  const props = { onResult: vi.fn(), disabled: false };
  const mic = mount(VoiceSearchButton, props, { effects: true });
  mic.all('button')[0]!.onClick();
  await pause();
  mic.render({ ...props, disabled: true });
  allow({ getTracks: () => [] });
  await pause();
  expect(made).not.toHaveBeenCalled();
});

it('without AI: the posts of the Library for these words, in its order, and its sentence when only some words match', async () => {
  const posts = [
    post('1', 'Sourdough: how to feed a starter'),
    post('2', 'A kitchen compiler joke'),
    post('3', 'Compiler internals, part one. The compiler reads the compiler'),
    post('4', 'Sourdough starter in a cold kitchen'),
  ];
  library(posts);
  const listedFor = (q: string) => bestPosts(q, page.lib as never, 50).posts.map((b) => b.id);
  const view = open(OFF);
  view.all(Start)[0]!.onPick('What did I save about sourdough starter?');
  await settled();
  expect(turns()[0]).toMatchObject({ mode: 'matches', full: 2, close: undefined });
  expect(turns()[0]!.matchIds.slice(0, 2)).toEqual(listedFor('sourdough starter'));
  useAsk.getState().reset();
  view.all(Start)[0]!.onPick('sourdough compiler');
  await settled();
  expect(turns()[0]).toMatchObject({ mode: 'matches', close: { partial: true }, weak: false });
  expect(turns()[0]!.matchIds).toEqual(listedFor('sourdough compiler'));
});

it('a question with "people say about": the post that has the rest is what the Library shows, and nobody is told that no post has all the words', async () => {
  library([post('1', 'The 2019 lead results were thrown out and resampled at Harlow'), CRICKET, NEW]);
  for (const q of ['What did people say about lead results thrown out and resampled?', 'which posts mention harlow?']) {
    useAsk.getState().reset();
    open(OFF).all(Start)[0]!.onPick(q);
    await settled();
    expect(searchIndex.search(q).partial).toBe(false);
    expect(turns()[0]).toMatchObject({ matchIds: ['1'], full: 1, close: undefined });
  }
});

it('with AI: posts of which only the link is known are shown, not "nothing found", and no AI is asked about them', async () => {
  const link = (id: string, tags: string[]) => ({ ...post(id, ''), url: `https://x.com/i/status/${id}`, tags, partial: true, sources: [], card: undefined, article: undefined, quoted: undefined, media: [] }) as unknown as Bookmark;
  const both = [link('7', ['sourdough']), link('8', ['sourdough'])];
  expect(both.every(isLinkOnly)).toBe(true);
  library([...both, CRICKET]);
  const view = open(ON);
  view.all(Start)[0]!.onPick('sourdough');
  await settled();
  expect(askAi).not.toHaveBeenCalled();
  expect(turns()[0]).toMatchObject({ status: 'done', mode: 'matches', linksOnly: true });
  expect([...turns()[0]!.matchIds].sort()).toEqual(['7', '8']);
  expect(turns()[0]!.answer ?? '').toBe('');
});
