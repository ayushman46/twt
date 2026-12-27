import { Copy, Download, Search, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { doisOf, knownPapers, lookUpPapers, toAsk } from '@/lib/paper-lookup';
import type { Resource } from '@/lib/resources';
import { CITE, paperOf, type CiteFormat, type Papers } from '@/lib/shelf-cite';
import { Dialog } from '../ui/overlays';
import { Button } from '../ui/primitives';
import { Segmented } from '../ui/segmented';

const FORMATS = Object.keys(CITE) as CiteFormat[];
const NONE: Papers = new Map();

interface CiteDialogProps {
  /** Null: closed. */
  links: readonly Resource[] | null;
  format: CiteFormat;
  onFormat: (format: CiteFormat) => void;
  onCite: (links: readonly Resource[], papers: Papers, how: 'copy' | 'save') => void;
  onClose: () => void;
}

/** Citations for some links: the format, their authors if the person asks for them, and then copy or save. */
export function CiteDialog({ links, ...rest }: CiteDialogProps) {
  const t = useT();
  return (
    <Dialog open={!!links} onOpenChange={(open) => (open ? undefined : rest.onClose())} title={t('shelf.citeTitle', { count: links?.length ?? 0 })} className="max-w-md">
      {links ? <CiteBody links={links} {...rest} /> : null}
    </Dialog>
  );
}

function CiteBody({ links, format, onFormat, onCite }: Omit<CiteDialogProps, 'links' | 'onClose'> & { links: readonly Resource[] }) {
  const t = useT();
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
  const withAuthors = links.filter((r) => paperOf(r, papers)).length;
  const without = links.length - withAuthors;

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

  // Never disabled while the answers are read: the focus lands on "Copy" as the window opens.
  const cite = async (how: 'copy' | 'save') => onCite(links, known ?? (await knownPapers(dois).catch(() => NONE)), how);
  const { name, ext } = CITE[format];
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
        </div>
        {open || asking ? (
          <>
            {asking ? (
              <div>
                <p className="tabular-nums">{t('shelf.citeAsked', progress)}</p>
                <span role="progressbar" aria-label={t('shelf.citeLookUp')} aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} className="mt-2 block h-1 w-full overflow-hidden rounded-full bg-panel-3">
                  <span className="block h-full rounded-full bg-accent" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} />
                </span>
              </div>
            ) : (
              <p>{t('shelf.citeOffer', { count: open })}</p>
            )}
            <p id="cite-sends">{t('shelf.citeSends', { count: asking ? progress.total : open })}</p>
            {/* One button for both, so that the focus stays on it. The second click of a double one is not a Cancel. */}
            <Button size="sm" aria-describedby="cite-sends" onClick={(e) => (!asking ? void lookUp() : e.detail > 1 ? undefined : cancel())}>
              {asking ? <X /> : <Search />} {t(asking ? 'common.cancel' : 'shelf.citeLookUp')}
            </Button>
          </>
        ) : null}
      </section>
      <div className="flex flex-wrap gap-2 pointer-coarse:[&_button]:min-h-11">
        <Button ref={copy} data-autofocus variant="primary" disabled={asking} onClick={() => void cite('copy')}>
          <Copy /> {t('shelf.citeCopy', { format: name })}
        </Button>
        <Button disabled={asking} onClick={() => void cite('save')}>
          <Download /> {t('shelf.citeSave', { format: `${name} (.${ext})` })}
        </Button>
      </div>
    </div>
  );
}
