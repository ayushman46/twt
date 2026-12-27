import { toast } from 'sonner';
import { create } from 'zustand';
import { t } from '@/i18n/core';
import { download, writeClipboard } from '@/lib/export';
import { buildForAi, bytesOf, COPY_LIMIT, forAiFileName, forAiLookups, type ForAiFile } from '@/lib/for-ai';
import { everyPost } from '@/lib/journal';
import { showable } from '@/lib/library-store';
import type { Bookmark } from '@/lib/types';

/** The dialog "File for an AI app". */
interface ForAiState {
  open: boolean;
  /** "Include my notes, tags and collections": off every time the dialog opens, never remembered. */
  own: boolean;
  phase: 'preparing' | 'ready' | 'failed';
  /** While preparing. `total` is 0 until the posts are loaded. */
  done: number;
  total: number;
  file: ForAiFile | null;
}

const CLOSED: ForAiState = { open: false, own: false, phase: 'preparing', done: 0, total: 0, file: null };

export const useForAi = create<ForAiState>(() => CLOSED);

/** The posts the open dialog is about; undefined is the whole library. */
let posts: readonly Bookmark[] | undefined;
let preparing: AbortController | undefined;

/** The dialog shows the size of the very file that Save hands over, so it is made before, and again after every change. */
async function prepare(): Promise<void> {
  preparing?.abort();
  const job = (preparing = new AbortController());
  const { signal } = job;
  const { own } = useForAi.getState();
  let shown = performance.now();
  useForAi.setState({ phase: 'preparing', done: 0, total: posts?.length ?? 0, file: null });
  try {
    const [lookups, list] = await Promise.all([forAiLookups(), posts ?? everyPost().then((rows) => rows.map(showable))]);
    signal.throwIfAborted();
    posts = list;
    useForAi.setState({ total: list.length });
    const onProgress = (done: number) => {
      if (performance.now() - shown < 100) return;
      shown = performance.now();
      useForAi.setState({ done });
    };
    const file = await buildForAi(list, lookups, { own, signal, onProgress });
    signal.throwIfAborted();
    useForAi.setState({ phase: 'ready', file });
  } catch (err) {
    // Closed, or started again with another choice: whoever did that has set the state.
    if (signal.aborted) return;
    console.error('[twtdash] file for an AI app failed', err);
    useForAi.setState({ phase: 'failed' });
  }
}

/** Opens the dialog for these posts, or for the whole library. */
export function openForAi(list?: readonly Bookmark[]): Promise<void> {
  posts = list;
  useForAi.setState({ ...CLOSED, open: true });
  return prepare();
}

export function setForAiOwn(own: boolean): Promise<void> {
  useForAi.setState({ own });
  return prepare();
}

export const retryForAi = prepare;

/** Also stops a file that is still being made. */
export function closeForAi(): void {
  preparing?.abort();
  preparing = posts = undefined;
  useForAi.setState(CLOSED);
}

export function saveForAi(): void {
  const { phase, file } = useForAi.getState();
  if (phase !== 'ready' || !file?.included) return;
  try {
    download(forAiFileName(), file.text, 'text/plain;charset=utf-8');
  } catch (err) {
    console.error('[twtdash] file for an AI app failed', err);
    useForAi.setState({ phase: 'failed' });
    return;
  }
  closeForAi();
  toast.success(t('forAi.saved'));
}

let copying: AbortController | undefined;

/** The posts and an empty "My question:" on the clipboard. Never the person's notes, tags or collection names: there is no choice to make here. */
export async function copyForAi(list: readonly Bookmark[]): Promise<void> {
  copying?.abort();
  const { signal } = (copying = new AbortController());
  const question = `\n${t('forAi.question')} `;
  try {
    const file = await buildForAi(list, await forAiLookups(), { limit: COPY_LIMIT - bytesOf(question), signal });
    if (!(await writeClipboard(file.text + question))) {
      toast.error(t('export.copyFailed'));
      return;
    }
    const all = file.included === file.total;
    toast.success(all ? t('forAi.copied', { count: file.total }) : t('forAi.copiedPart', { count: file.included, total: file.total }), {
      description: all ? t('forAi.copiedHint') : `${t('forAi.copiedPartHint')} ${t('forAi.copiedHint')}`,
      // Two or three sentences to read.
      duration: 10_000,
    });
  } catch (err) {
    if (signal.aborted) return;
    console.error('[twtdash] copy for an AI app failed', err);
    toast.error(t('export.copyFailed'));
  }
}
