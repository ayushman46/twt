import { Download, FileUp, Trash } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useT } from '@/i18n';
import { numberFormat } from '@/i18n/core';
import { HAS_AI, HAS_PRO } from '@/lib/build';
import { copyMarkdown, exportCsv, exportJson, exportMarkdown, exportObsidian, importJson } from '@/lib/export';
import { fmtNumber } from '@/lib/format';
import { FLASH_KEY, wipeEverything, wipeSummary } from '@/lib/wipe';
import { useLibrary } from '@/hooks/library';
import { navigate } from '@/hooks/route';
import { openForAi } from '@/store/for-ai';
import { isTableFile, openImport } from '@/store/import-posts';
import { Dialog, Switch } from '@/components/ui/overlays';
import { Button } from '@/components/ui/primitives';
import { runExport } from '../run-export';
import { DESTRUCTIVE, Group, Row, Section, SwitchRow } from './parts';
import { undoButton } from '@/lib/library-ops';
import { toastRestoreError } from './restore-error';

const INCLUDE_SETTINGS = HAS_PRO ? 'deleteAll.includeSettings' : HAS_AI ? 'deleteAll.includeSettingsKey' : 'deleteAll.includeSettingsPlain';

/**
 * "Delete everything": says exactly what goes, offers a backup first, and can also clear
 * settings, the NVIDIA key and the license.
 */
function DeleteEverythingDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof wipeSummary>> | null>(null);
  const [includeSettings, setIncludeSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const [backup, setBackup] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  const includeId = useId();
  useEffect(() => {
    if (!open) return;
    setIncludeSettings(false);
    setBackup('idle');
    setSummary(null);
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
    : // Not counted yet, or it failed: what goes is said all the same.
      [t('deleteAll.allPosts'), t('deleteAll.allGroups'), t('deleteAll.recall'), t('deleteAll.history')];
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
            className={DESTRUCTIVE}
            loading={busy}
            disabled={backup === 'busy'}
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
      <div className="space-y-4 text-[13px] leading-5">
        <div>
          <div className="font-medium text-fg">{t('deleteAll.willDelete')}</div>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-fg-2">
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <p className="mt-2 text-fg-2">{t('deleteAll.filesStay')}</p>
          <p className="mt-2 text-fg-2">{t('deleteAll.stops', { button: t('welcome.sync') })}</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-tile px-3 py-2.5">
          <span className="text-fg-2">{t('deleteAll.backupTip')}</span>
          <Button
            size="sm"
            variant="outline"
            loading={backup === 'busy'}
            disabled={busy}
            onClick={async () => {
              setBackup('busy');
              // Said here, not in a toast behind the dialog: the next click can't be undone.
              setBackup(await exportJson().then(() => 'done' as const, () => 'failed' as const));
            }}
          >
            {backup === 'busy' ? null : <Download />} {t('deleteAll.backup')}
          </Button>
          {/* Always there, so that screen readers announce the text when it comes. */}
          <p role="status" className={backup === 'done' ? 'w-full text-fg-2' : 'sr-only'}>
            {backup === 'done' ? t('deleteAll.backupDone') : ''}
          </p>
          {backup === 'failed' ? (
            <p role="alert" className="w-full text-bad">
              {t('export.failed')}
            </p>
          ) : null}
        </div>
        <label htmlFor={includeId} className="grid cursor-pointer grid-cols-[1fr_auto] items-center gap-x-4">
          <span>
            <span className="block font-medium text-fg">{t(INCLUDE_SETTINGS)}</span>
            <span className="mt-0.5 block text-[13px] text-muted">{t(HAS_PRO ? 'deleteAll.includeSettingsHint' : HAS_AI ? 'deleteAll.includeSettingsHintKey' : 'deleteAll.includeSettingsHintPlain')}</span>
          </span>
          <Switch id={includeId} label={t(INCLUDE_SETTINGS)} checked={includeSettings} onCheckedChange={setIncludeSettings} />
        </label>
      </div>
    </Dialog>
  );
}

export function DataSection() {
  const t = useT();
  const lib = useLibrary();
  const fileRef = useRef<HTMLInputElement>(null);
  const [usage, setUsage] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  /** Off on every visit: a file may be meant for someone else. */
  const [notes, setNotes] = useState(false);
  useEffect(() => {
    void navigator.storage?.estimate?.().then((e) => e.usage && setUsage(numberFormat({ style: 'unit', unit: 'megabyte', maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(e.usage / 1024 / 1024)));
  }, [lib.counts.total]);

  /** Run one export; a failure is a plain sentence, never a stack trace. */
  const run = async (kind: string, fn: () => Promise<unknown>) => {
    setBusy(kind);
    await runExport(fn);
    setBusy(null);
  };

  const downloadRow = (kind: 'csv' | 'md' | 'zip' | 'json', label: string, description: string, fn: () => Promise<unknown>) => (
    <Row id={`export-${kind}`} stack label={label} description={description}>
      <Button variant="outline" size="sm" data-export={kind} loading={busy === kind} aria-label={t('settings.downloadWhat', { what: label })} onClick={() => void run(kind, fn)}>
        {busy === kind ? null : <Download />} {t('settings.download')}
      </Button>
    </Row>
  );

  const importFile = async (file: File) => {
    if (isTableFile(file)) return openImport(file);
    setBusy('restore');
    try {
      const r = await importJson(file);
      const also = [r.collections ? t('settings.importedCollections', { count: r.collections }) : null, r.recall ? t('settings.importedRecall') : null, r.settings ? t('settings.importedPrefs') : null].filter(Boolean);
      toast.success(t('settings.importedCounts', { added: fmtNumber(r.added), updated: fmtNumber(r.updated) }), {
        description: [r.joinedNotes ? t('settings.joinedNotes', { count: r.joinedNotes }) : null, also.length ? t('settings.importedAlso', { what: also.join(', ') }) : null].filter(Boolean).join(' ') || undefined,
        duration: 20_000,
        action: undoButton(r.undoId),
      });
    } catch (err) {
      toastRestoreError(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Section title={t('settings.data')} description={t('settings.dataDesc')}>
      <Group title={t('settings.backupGroup')}>
        {downloadRow('json', t('settings.backup'), t(HAS_PRO ? 'settings.backupDesc' : HAS_AI ? 'settings.backupDescKey' : 'settings.backupDescPlain'), () => exportJson())}
        <Row id="restore" stack label={t('settings.restore')} description={t('settings.restoreDesc')}>
          <Button variant="outline" size="sm" loading={busy === 'restore'} onClick={() => fileRef.current?.click()}>
            {busy === 'restore' ? null : <FileUp />} {t('settings.chooseFile')}
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json,.csv,.tsv,.txt"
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
        <Row id="import" stack label={t('importPosts.title')} description={t('importPosts.rowDesc')}>
          <Button variant="outline" size="sm" onClick={() => openImport()}>
            <FileUp /> {t('importPosts.start')}
          </Button>
        </Row>
      </Group>

      <Group title={t('settings.export')}>
        <SwitchRow id="export-notes" label={t('export.includeNotes')} description={t('export.includeNotesDesc')} checked={notes} onChange={setNotes} />
        {downloadRow('csv', t('settings.spreadsheet'), t('settings.spreadsheetDesc'), () => exportCsv(undefined, { notes }))}
        <Row id="export-copy" stack label={t('settings.copyNotion')} description={t('settings.copyNotionDesc')}>
          <Button variant="outline" size="sm" data-export="copy" loading={busy === 'copy'} aria-label={t('settings.copyNotion')} onClick={() => void run('copy', () => copyMarkdown(undefined, { notes }))}>
            {t('settings.copy')}
          </Button>
        </Row>
        {downloadRow('md', t('settings.markdown'), t('settings.markdownDesc'), () => exportMarkdown(undefined, { notes }))}
        {downloadRow('zip', t('settings.obsidian'), t('settings.obsidianDesc'), () => exportObsidian(undefined, { notes }))}
        <Row id="export-ai" stack label={t('forAi.title')} description={t('forAi.desc')}>
          <Button variant="outline" size="sm" data-export="ai" onClick={() => void openForAi(lib.partial ? undefined : lib.bookmarks)}>
            {t('forAi.save')}
          </Button>
        </Row>
      </Group>

      <Group title={t('settings.storage')}>
        <Row id="storage" label={t('settings.storageSummary', { posts: lib.counts.total, collections: lib.collections.length })} description={usage ? t('settings.usage', { size: usage }) : t('settings.storedHere')} />
      </Group>

      <Group apart>
        <Row id="delete-all" stack label={t('settings.deleteEverything')} description={t('settings.deleteEverythingDesc')}>
          <Button variant="outline" size="sm" className={DESTRUCTIVE} onClick={() => setDeleting(true)}>
            <Trash /> {t('common.delete')}
          </Button>
        </Row>
      </Group>

      <DeleteEverythingDialog open={deleting} onOpenChange={setDeleting} />
    </Section>
  );
}
