import { FileUp } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useT, type MessageKey } from '@/i18n';
import { fmtDate, fmtNumber } from '@/lib/format';
import { importPosts, lookUp, MAX_COLLECTIONS } from '@/lib/import-posts';
import { decode, FIELDS, guessColumns, ImportError, MAX_FILE, nameKey, readPosts, readTable, dateReader, type Columns, type DateColumn, type DayFirst, type Field, type ImportProblem, type Table } from '@/lib/import-table';
import { undoButton } from '@/lib/library-ops';
import { navigate, parseHash } from '@/hooks/route';
import { closeImport, useImport } from '@/store/import-posts';
import { Dialog } from './ui/overlays';
import { Button, cn, Select, Textarea } from './ui/primitives';

const PROBLEM: Record<ImportProblem, MessageKey> = {
  zip: 'importPosts.errorZip',
  backup: 'importPosts.errorBackup',
  empty: 'importPosts.errorEmpty',
  noLinks: 'importPosts.errorNoLinks',
  tooLarge: 'importPosts.errorTooLarge',
};
/** Collections named in the summary; the rest are counted. */
const NAMED = 4;
const dateOnly = (at: number) => fmtDate(at, { day: 'numeric', month: 'long', year: 'numeric' });
/** Lines of the file that are named; the rest are counted. */
const LINES = 10;
type Known = Awaited<ReturnType<typeof lookUp>>;

/** Rendered once, by the dashboard shell. A file is read and shown first; only the last button writes. */
export function ImportPostsDialog() {
  const open = useImport((s) => s.open);
  // Everything it held goes when it closes.
  return open ? <Importer /> : null;
}

function Importer() {
  const t = useT();
  const given = useImport((s) => s.file);
  const [table, setTable] = useState<Table | null>(null);
  const [columns, setColumns] = useState<Columns>({});
  const [order, setOrder] = useState<DayFirst>({});
  const [known, setKnown] = useState<Known | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState<'reading' | 'writing' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const id = useId();

  const read = async (source: File | string) => {
    setProblem(null);
    setBusy('reading');
    try {
      // One frame, so that "Reading the file" shows: a large one takes a moment.
      await new Promise((done) => setTimeout(done, 30));
      // Before it is loaded: gigabytes would take the page down.
      if (typeof source !== 'string' && source.size > MAX_FILE) throw new ImportError('tooLarge');
      const next = readTable(typeof source === 'string' ? source : decode(await source.arrayBuffer()));
      setColumns(guessColumns(next));
      setOrder({});
      setTable(next);
    } catch (err) {
      if (!(err instanceof ImportError)) console.error('[twtdash] import could not be read', err);
      setProblem(err instanceof ImportError ? t(PROBLEM[err.problem], { button: t('settings.restore') }) : t('importPosts.errorRead'));
    } finally {
      setBusy(null);
    }
  };
  useEffect(() => {
    if (given) void read(given);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [given]);
  // The button that was pressed is gone: the focus goes to what it brought.
  useEffect(() => {
    if (table) summaryRef.current?.focus();
  }, [table]);

  // The names that are here decide how a cell with commas is split, so it is read again once they are known.
  const names = known?.collections;
  const reading = useMemo(() => (table ? readPosts(table, columns, new Set(names?.keys()), order) : null), [table, columns, names, order]);
  const link = columns.link;
  useEffect(() => {
    if (!table) return;
    let gone = false;
    setKnown(null);
    void lookUp(readPosts(table, { link }).posts.map((p) => p.id)).then(
      (k) => gone || setKnown(k),
      () => gone || setProblem(t('importPosts.failed')),
    );
    return () => void (gone = true);
  }, [table, link, t]);

  const sum = useMemo(() => {
    if (!reading || !known) return null;
    const fresh = reading.posts.filter((p) => !known.here.has(p.id));
    const cols = new Map<string, string>();
    for (const p of reading.posts) for (const n of p.collections) if (!known.collections.has(nameKey(n)) && !cols.has(nameKey(n))) cols.set(nameKey(n), n);
    return { fresh: fresh.length, here: reading.posts.length - fresh.length, linkOnly: fresh.filter((p) => !p.text).length, removed: fresh.filter((p) => known.removed.has(p.id)).length, collections: [...cols.values()] };
  }, [reading, known]);
  const tooMany = !!sum && sum.collections.length > MAX_COLLECTIONS;
  const canImport = !!sum && !!reading?.posts.length && !tooMany && !busy;

  const write = async () => {
    if (!canImport || !reading) return;
    setBusy('writing');
    setProblem(null);
    try {
      const r = await importPosts(reading.posts);
      closeImport();
      const more = [r.updated ? t('importPosts.doneUpdated', { count: r.updated }) : null, r.unchanged ? t('importPosts.doneUnchanged', { count: r.unchanged }) : null].filter(Boolean);
      toast.success(t('importPosts.done', { added: r.added }), { description: more.join(' ') || undefined, duration: 20_000, action: undoButton(r.undoId) });
      if (r.added && parseHash(location.hash).page === 'welcome') navigate('#/home');
    } catch (err) {
      console.error('[twtdash] import failed', err);
      setBusy(null);
      setProblem(t('importPosts.failed'));
    }
  };

  const back = () => {
    setTable(null);
    setKnown(null);
    setProblem(null);
  };
  const more = sum && sum.collections.length > NAMED;
  const inFile = (at: number[]) => {
    const shown = at.slice(0, LINES).map((n) => fmtNumber(n)).join(', ');
    return { count: at.length, lines: at.length > LINES ? t('importPosts.more', { names: shown, count: fmtNumber(at.length - LINES) }) : shown };
  };
  const lines = !sum || !reading ? [] : [
    t('importPosts.new', { count: sum.fresh }),
    sum.here ? t('importPosts.here', { count: sum.here }) : null,
    sum.linkOnly ? t('importPosts.linkOnly', { count: sum.linkOnly }) : null,
    sum.removed ? t('importPosts.removed', { count: sum.removed }) : null,
    sum.collections.length && !tooMany
      ? t('importPosts.collections', {
          count: sum.collections.length,
          names: more ? t('importPosts.more', { names: sum.collections.slice(0, NAMED).join(', '), count: fmtNumber(sum.collections.length - NAMED) }) : sum.collections.join(', '),
        })
      : null,
    reading.broken.length ? t('importPosts.broken', inFile(reading.broken)) : null,
    reading.skipped.length ? t('importPosts.skipped', inFile(reading.skipped)) : null,
  ].filter((l): l is string => !!l);

  const alert = problem ? (
    <p role="alert" className="text-[13px] leading-5 text-bad">
      {problem}
    </p>
  ) : null;

  return (
    <Dialog
      open
      // Not while it writes: that can't be stopped, and what came of it must be seen.
      onOpenChange={(o) => !o && busy !== 'writing' && closeImport()}
      title={t('importPosts.title')}
      description={t('importPosts.desc')}
      className="max-w-lg"
      footer={
        <>
          {table ? (
            <Button variant="ghost" className="mr-auto" disabled={busy === 'writing'} onClick={back}>
              {t('importPosts.back')}
            </Button>
          ) : null}
          <Button variant="ghost" className={table ? undefined : 'ml-auto'} disabled={busy === 'writing'} onClick={closeImport}>
            {t('common.cancel')}
          </Button>
          {table ? (
            <Button variant="primary" loading={busy === 'writing'} aria-disabled={!canImport} className={cn(!canImport && 'opacity-50')} onClick={() => void write()}>
              {t('importPosts.import', { count: reading?.posts.length ?? 0 })}
            </Button>
          ) : (
            <Button variant="primary" aria-disabled={!text.trim() || !!busy} className={cn((!text.trim() || busy) && 'opacity-50')} onClick={() => text.trim() && !busy && void read(text)}>
              {t('importPosts.next')}
            </Button>
          )}
        </>
      }
    >
      {table ? (
        <div className="space-y-5 text-[13px] leading-5">
          <div ref={summaryRef} tabIndex={-1} role="status" className="outline-none">
            <p className="font-medium text-fg">{t('importPosts.found', { count: reading?.posts.length ?? 0 })}</p>
            {lines.length ? (
              <ul className="mt-1.5 list-disc space-y-1 pl-5 text-fg-2">
                {lines.map((l) => (
                  <li key={l} className="break-words">
                    {l}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          {tooMany ? (
            <p role="alert" className="text-bad">
              {t('importPosts.tooMany', { count: fmtNumber(sum.collections.length) })}
            </p>
          ) : null}
          {table.header.length > 1 ? (
            <section aria-labelledby={`${id}-cols`}>
              <h3 id={`${id}-cols`} className="font-medium text-fg">
                {t('importPosts.columns')}
              </h3>
              <p className="text-muted">{t('importPosts.columnsHint')}</p>
              <div className="mt-2.5 space-y-2.5">
                {FIELDS.map((f) => (
                  <ColumnField key={f} id={`${id}-${f}`} field={f} table={table} value={columns[f]} date={f === 'posted' || f === 'saved' ? reading?.dates[f] : undefined} onOrder={(dayFirst) => setOrder((o) => ({ ...o, [f]: dayFirst }))} onChange={(i) => {
                    setColumns((c) => ({ ...c, [f]: i }));
                    setOrder((o) => ({ ...o, [f]: undefined }));
                  }} />
                ))}
              </div>
            </section>
          ) : null}
          {alert}
        </div>
      ) : (
        <div className="space-y-5 text-[13px] leading-5">
          <div>
            <label htmlFor={`${id}-paste`} className="font-medium text-fg">
              {t('importPosts.paste')}
            </label>
            <p id={`${id}-paste-hint`} className="text-muted">
              {t('importPosts.pasteHint')}
            </p>
            <Textarea
              id={`${id}-paste`}
              data-autofocus
              aria-describedby={`${id}-paste-hint`}
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={4}
              spellCheck={false}
              placeholder="https://x.com/…/status/…"
              className="mt-2 w-full"
            />
          </div>
          <div>
            <p className="font-medium text-fg">{t('importPosts.or')}</p>
            <p className="text-muted">{t('importPosts.fileHint')}</p>
            <Button variant="outline" size="sm" className="mt-2" loading={busy === 'reading'} onClick={() => fileRef.current?.click()}>
              {busy === 'reading' ? null : <FileUp />} {t('settings.chooseFile')}
            </Button>
            <input
              ref={fileRef}
              type="file"
              // Any file: some tools save tables under names of their own, and a wrong one is answered with a sentence.
              accept=".csv,.tsv,.tab,.txt,text/csv,text/plain,text/tab-separated-values"
              className="hidden"
              tabIndex={-1}
              aria-hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void read(f);
              }}
            />
          </div>
          {alert}
          <p role="status" className="sr-only">
            {busy === 'reading' ? t('importPosts.reading') : ''}
          </p>
        </div>
      )}
    </Dialog>
  );
}

/** Which column holds this, with the first thing in it to tell by. */
function ColumnField({ id, field, table, value, date, onOrder, onChange }: { id: string; field: Field; table: Table; value: number | undefined; date?: DateColumn; onOrder: (dayFirst: boolean) => void; onChange: (column: number | undefined) => void }) {
  const t = useT();
  // Without names, what is in the columns tells them apart.
  const samples = useMemo(() => table.header.map((name, i) => (name ? '' : (table.rows.find((r) => r[i]?.trim())?.[i] ?? '').replace(/\s+/g, ' ').trim().slice(0, 40))), [table]);
  const read = (dayFirst: boolean) => {
    const at = dateReader([], dayFirst)(date?.sample ?? '');
    return at === undefined ? '–' : dateOnly(at);
  };
  const sample = useMemo(() => (value === undefined ? '' : (table.rows.find((r) => r[value]?.trim())?.[value] ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)), [table, value]);
  return (
    <div className="grid grid-cols-[112px_minmax(0,1fr)] items-start gap-x-3">
      <label htmlFor={id} className="pt-1.5 text-fg-2">
        {t(`importPosts.field.${field}`)}
      </label>
      <div className="min-w-0">
        <Select id={id} size="sm" wrapperClassName="w-full" className="w-full" aria-describedby={value === undefined ? undefined : date?.assumed ? `${id}-o` : `${id}-s`} value={value ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))}>
          {field === 'link' ? null : <option value="">{t('importPosts.none')}</option>}
          {table.header.map((name, i) => (
            <option key={i} value={i}>
              {name || (samples[i] ? t('importPosts.columnSample', { n: i + 1, sample: samples[i] }) : t('importPosts.column', { n: i + 1 }))}
            </option>
          ))}
        </Select>
        {value === undefined || date?.assumed ? null : (
          <p id={`${id}-s`} dir="auto" className="mt-0.5 truncate text-[12px] text-muted">
            {date?.sample ? t(date.at === undefined ? 'importPosts.dateUnread' : 'importPosts.dateRead', { value: date.sample.slice(0, 40), date: date.at === undefined ? '' : dateOnly(date.at) }) : sample || t('importPosts.noValue')}
          </p>
        )}
        {date?.assumed ? (
          <>
            <p id={`${id}-o`} className="mt-1.5 text-fg-2">
              {t('importPosts.dateAssumed', { value: date.sample.slice(0, 40) })}
            </p>
            <Select size="sm" wrapperClassName="mt-1 w-full" className="w-full" aria-label={t('importPosts.dateOrder')} aria-describedby={`${id}-o`} value={date.dayFirst ? 'day' : 'month'} onChange={(e) => onOrder(e.target.value === 'day')}>
              <option value="day">{t('importPosts.dayFirst', { date: read(true) })}</option>
              <option value="month">{t('importPosts.monthFirst', { date: read(false) })}</option>
            </Select>
          </>
        ) : null}
      </div>
    </div>
  );
}
