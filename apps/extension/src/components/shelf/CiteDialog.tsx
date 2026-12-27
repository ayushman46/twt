import { format as formatDate } from 'date-fns';
import { Copy, Download, Search, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useT } from '@/i18n';
import { useLibrary } from '@/hooks/library';
import { download, writeClipboard } from '@/lib/export';
import { allPapers, doisOf, knownPapers, lookUpPapers, toAsk } from '@/lib/paper-lookup';
import { isUnnamedPaper, prepareShelf, type Resource } from '@/lib/resources';
import { CITE, citationCount, paperOf, type CiteFormat, type Papers } from '@/lib/shelf-cite';
import { Dialog } from '../ui/overlays';
import { Button } from '../ui/primitives';
import { Segmented } from '../ui/segmented';

const FORMATS = Object.keys(CITE) as CiteFormat[];
const NONE: Papers = new Map();

/** The format of the last time. */
const FORMAT_KEY = 'twtdash.shelf.cite';
function lastFormat(): CiteFormat {
  try {
    return localStorage.getItem(FORMAT_KEY) === 'ris' ? 'ris' : 'bibtex';
  } catch {
    return 'bibtex';
  }
}

interface CiteDialogProps {
  /** Null: closed. */
  links: readonly Resource[] | null;
  onClose: () => void;
}

/** Citations for some links: the format, their authors if the person asks for them, and then copy or save. */
export function CiteDialog({ links, onClose }: CiteDialogProps) {
  const t = useT();
  return (
    <Dialog open={!!links} onOpenChange={(open) => (open ? undefined : onClose())} title={t('shelf.citeTitle', { count: links?.length ?? 0 })} className="max-w-md">
      {links ? <CiteBody links={links} onClose={onClose} /> : null}
    </Dialog>
  );
}

/** What a link is called in the list of those without authors: a paper known by its number alone, by its address. */
const nameOf = (r: Resource) => (isUnnamedPaper(r) ? r.url.replace(/^https?:\/\/(?:www\.)?/, '') : r.title);

function CiteBody({ links, onClose }: { links: readonly Resource[]; onClose: () => void }) {
  const t = useT();
  const lib = useLibrary();
  const [format, setFormat] = useState(lastFormat);
  const onFormat = (f: CiteFormat) => {
    setFormat(f);
    try {
      localStorage.setItem(FORMAT_KEY, f);
    } catch {
      /* storage unavailable */
    }
  };
  const dois = useMemo(() => doisOf(links), [links]);
  const known = useLiveQuery(
    () =>
      knownPapers(dois).catch((err) => {
        console.error('[twtdash] papers not loaded', err);
        return NONE;
      }),
    [dois],
  );
  const papers = known ?? NONE;
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failed, setFailed] = useState(0);
  const [notKept, setNotKept] = useState(false);
  const running = useRef<AbortController | null>(null);
  const copy = useRef<HTMLButtonElement>(null);
  // Closing the window ends the lookup; what was found stays.
  useEffect(() => () => running.current?.abort(), []);

  const open = known ? toAsk(dois, known).length : 0;
  const without = links.filter((r) => !paperOf(r, papers)).length;
  const withAuthors = links.length - without;

  const lookUp = async () => {
    const ctrl = new AbortController();
    running.current = ctrl;
    setFailed(0);
    setNotKept(false);
    setProgress({ done: 0, total: open });
    let missed = 0;
    try {
      const r = await lookUpPapers(dois, { signal: ctrl.signal, onProgress: (done, total) => (running.current === ctrl ? setProgress({ done, total }) : undefined) });
      if (!r.cancelled) missed = r.failed;
      if (running.current === ctrl) setNotKept(!!r.notKept);
    } catch (err) {
      console.error('[twtdash] authors not looked up', err);
      missed = open;
    }
    if (running.current !== ctrl) return;
    running.current = null;
    setProgress(null);
    setFailed(missed);
  };
  const cancel = () => {
    running.current?.abort();
    running.current = null;
    setProgress(null);
  };

  const asking = !!progress;
  // The button with the focus goes once all are answered, which the database may say a moment after the lookup ended.
  const asked = useRef(false);
  useEffect(() => {
    if (asking) asked.current = true;
    else if (asked.current && !open) {
      asked.current = false;
      // Only if it went with the button: someone may be choosing the format meanwhile.
      const at = document.activeElement;
      if (!at || at === document.body || at.getAttribute('role') === 'dialog') copy.current?.focus();
    }
  }, [asking, open]);

  const { name, ext, mime, build } = CITE[format];
  // Never disabled while the answers are read: the focus lands on "Copy" as the window opens.
  const cite = async (how: 'copy' | 'save') => {
    // Every paper and the whole Shelf, not only these: a key is then the same whatever it is cited with.
    const [all, shelf] = await Promise.all([allPapers().catch(() => papers), prepareShelf(lib.bookmarks)]);
    const text = build(links, all, shelf.resources);
    const said = { count: citationCount(links, all), format: name };
    const no = links.filter((r) => !paperOf(r, all)).length;
    const yes = said.count - no;
    const description = !yes ? t('shelf.citeCheck') : !no ? t('shelf.citeCheckAll') : t('shelf.citeCheckSome', { yes, no });
    if (how === 'save') {
      download(`twtdash-citations-${formatDate(Date.now(), 'yyyy-MM-dd')}.${ext}`, text, mime);
      toast.success(t('shelf.citeSaved', said), { description });
    } else if (await writeClipboard(text)) toast.success(t('shelf.citeCopied', said), { description });
    else return void toast.error(t('export.copyFailed'), { description: t('shelf.citeCopyFailed') });
    onClose();
  };
  /** Once that is done: the papers that are left. One link alone is not named, the window is about it. */
  const bare = known && !asking && dois.length && links.length > 1 && (!open || failed) ? links.filter((r) => r.type === 'paper' && !paperOf(r, papers)) : [];
  /** Looking up comes first until it has run for all of these. The focus stays on Copy: a second Enter must not send anything. */
  const toLookUp = asking || !!open || (!known && !!dois.length);
  return (
    <div className="space-y-5">
      <div>
        <Segmented<CiteFormat> size="md" label={t('shelf.citeFormat')} value={format} onChange={onFormat} options={FORMATS.map((f) => ({ value: f, label: CITE[f].name }))} />
        <p className="mt-2 text-[13px] leading-5 text-muted">{t(format === 'ris' ? 'shelf.citeForRis' : 'shelf.citeForBibtex')}</p>
      </div>
      <section data-cite-authors aria-label={t('shelf.citeAuthors')} className="space-y-2 text-[13px] leading-5 text-muted">
        <h3 className="font-medium text-fg">{t('shelf.citeAuthors')}</h3>
        <div role="status" className="space-y-2">
          {known && !dois.length ? <p>{t('shelf.citeNote')}</p> : null}
          {known && !asking && dois.length && (withAuthors || !open) ? <p data-cite-count>{!withAuthors ? t('shelf.citeCountNone') : without ? t('shelf.citeCount', { yes: withAuthors, no: without }) : t('shelf.citeCountAll', { count: withAuthors })}</p> : null}
          {failed ? <p className="text-fg">{t(notKept ? 'shelf.citeNotKept' : 'shelf.citeFailed', { count: failed })}</p> : null}
          {bare.length ? <p id="cite-without">{t('shelf.citeWithout', { count: bare.length })}</p> : null}
        </div>
        {bare.length ? (
          <ul data-cite-without tabIndex={0} aria-labelledby="cite-without" className="max-h-[124px] list-disc overflow-y-auto rounded-sm pl-4 marker:text-faint">
            {bare.map((r) => (
              <li key={r.key} dir="auto" className="[overflow-wrap:anywhere] text-fg-2">
                {nameOf(r)}
              </li>
            ))}
          </ul>
        ) : null}
        {open || asking ? (
          <>
            {asking ? (
              <div>
                <p className="tabular-nums">{t('shelf.citeAsked', progress)}</p>
                <span role="progressbar" aria-label={t('shelf.citeLookUp')} aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} className="mt-2 block h-1 w-full overflow-hidden rounded-full bg-panel-3">
                  <span className="block h-full rounded-full bg-accent" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
                </span>
              </div>
            ) : failed ? null : (
              // Not right after it did not work: that is said above, and the button is there to try again.
              <p>{t('shelf.citeOffer', { count: open })}</p>
            )}
            <p id="cite-sends">{t('shelf.citeSends', { count: asking ? progress.total : open })}</p>
            {/* One button for both, so that the focus stays on it. The second click of a double one is not a Cancel. */}
            <Button className="pointer-coarse:min-h-11" variant={asking ? 'secondary' : 'primary'} aria-describedby="cite-sends" onClick={(e) => (!asking ? void lookUp() : e.detail > 1 ? undefined : cancel())}>
              {asking ? <X /> : <Search />} {t(asking ? 'common.cancel' : 'shelf.citeLookUp')}
            </Button>
          </>
        ) : null}
      </section>
      <div className="flex flex-wrap gap-2 pointer-coarse:[&_button]:min-h-11">
        <Button ref={copy} data-autofocus variant={toLookUp ? 'secondary' : 'primary'} disabled={asking} onClick={() => void cite('copy')}>
          <Copy /> {t('shelf.citeCopy', { format: name })}
        </Button>
        <Button disabled={asking} onClick={() => void cite('save')}>
          <Download /> {t('shelf.citeSave', { format: `${name} (.${ext})` })}
        </Button>
      </div>
    </div>
  );
}
