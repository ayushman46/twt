import { AI_BATCH_SIZE, AI_MODELS, BRAND, NVIDIA_KEY_PREFIX, NVIDIA_KEYS_URL } from '@twtdash/shared';
import { ChevronDown, ExternalLink, Lock } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useT, type MessageKey } from '@/i18n';
import { aiReady, aiStoppedUntil, requestAiAccess, resumeAutoAi } from '@/lib/ai-config';
import { HAS_PRO } from '@/lib/build';
import { fmtNumber } from '@/lib/format';
import { stopAiRun } from '@/lib/shell-jobs';
import type { Settings } from '@/lib/storage';
import { useLibrary } from '@/hooks/library';
import { useUi } from '@/store/ui';
import { Button, Input, Select, cn } from '@/components/ui/primitives';
import { LicenseForm, perMonthLabel, useLicenseRecheck, usePrices } from './license';
import { ConfirmDialog, Group, openTab, Row, Section, SwitchRow, type Update } from './parts';

/** `#/settings/ai?setup=nvidia` (or `pro`): open that option and put the cursor in its field. */
function useSetupParam(): 'nvidia' | 'pro' | null {
  const read = (): 'nvidia' | 'pro' | null => {
    const v = new URLSearchParams(location.hash.split('?')[1] ?? '').get('setup');
    return v === 'nvidia' || (HAS_PRO && v === 'pro') ? v : null;
  };
  const [value, setValue] = useState(read);
  useEffect(() => {
    const onChange = () => setValue(read());
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return value;
}

/** One way to turn AI on: a plain row that opens its steps underneath. */
function Option({ open, onToggle, title, badge, pitch, children, name }: { open: boolean; onToggle: () => void; title: string; badge?: ReactNode; pitch: string; children: ReactNode; name: string }) {
  const bodyId = useId();
  return (
    <div data-ai-option={name} data-setting={`ai-${name}`} className={cn('-mx-4 transition-colors duration-150 data-[found]:bg-accent-soft has-[>button:active]:bg-tile-active has-[>button:active]:duration-0', open ? 'bg-tile-hover' : 'hover:bg-tile-hover')}>
      <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={onToggle} className="flex w-full items-center gap-3 rounded-xl px-4 py-3 text-left focus-visible:-outline-offset-2">
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 text-[13px] leading-5 font-medium text-fg">
            {title}
            {badge ? <span className="font-normal text-muted">{badge}</span> : null}
          </span>
          <span className="block text-[13px] leading-5 text-muted">{pitch}</span>
        </span>
        <ChevronDown aria-hidden className={cn('size-4 shrink-0 text-muted transition-transform duration-150', open && 'rotate-180')} />
      </button>
      {open ? (
        <div id={bodyId} className="px-4 pt-1.5 pb-5">
          {children}
        </div>
      ) : null}
    </div>
  );
}

function Step({ n, children }: { n: number; children: ReactNode }) {
  return (
    <li className="grid grid-cols-[auto_1fr] gap-x-3">
      <span aria-hidden className="grid size-6 place-items-center rounded-full bg-hover text-[12px] font-medium text-fg-2 tabular-nums">
        {fmtNumber(n)}
      </span>
      <div className="min-w-0 pt-0.5">{children}</div>
    </li>
  );
}

const MODEL_LABEL: MessageKey[] = ['settings.modelFast', 'settings.modelBalanced', 'settings.modelBetter', 'settings.modelBest'];

/** What a build is makes no difference between two renders, so the hook below is always or never called. */
const NO_RECHECK: ReturnType<typeof useLicenseRecheck> = { busy: false, recheck: async () => undefined };

export function AiSection({ settings, update, onAi }: { settings: Settings; update: Update; onAi: (ids?: string[], force?: boolean) => void }) {
  const t = useT();
  const ai = useUi((s) => s.ai);
  const lib = useLibrary();
  // Counted from the library already in memory (it follows every change), never by reading the table again.
  // Null until all of it is there: "All posts organized" is only said once that is known.
  const waiting = useMemo(() => (lib.loading || lib.partial ? null : lib.bookmarks.reduce((n, b) => (b.aiAt || b.partial ? n : n + 1), 0)), [lib.bookmarks, lib.loading, lib.partial]);
  const pending = waiting ?? 0;
  const { labels } = usePrices(settings);
  const lic = settings.license;
  const isPro = HAS_PRO && lic?.status === 'active';
  const savedKey = settings.ai.apiKey;
  const mode = settings.ai.provider;
  const on = aiReady(settings);
  const who = HAS_PRO && mode === 'pro' ? t('settings.whoPro') : 'NVIDIA';
  const setup = useSetupParam();

  const [open, setOpen] = useState<'pro' | 'nvidia' | null>(() => setup ?? (on ? null : !HAS_PRO || mode === 'byok' || savedKey ? 'nvidia' : 'pro'));
  const [key, setKey] = useState('');
  const [checking, setChecking] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [confirmRerun, setConfirmRerun] = useState(false);
  const { busy: rechecking, recheck } = HAS_PRO ? useLicenseRecheck(update) : NO_RECHECK;
  const keyRef = useRef<HTMLInputElement>(null);
  const licenseRef = useRef<HTMLInputElement>(null);
  const keyId = useId();
  const modelId = useId();
  const advancedId = useId();

  // A link such as "Use a free NVIDIA key" on the Ask screen lands here with the steps open.
  useEffect(() => {
    if (!setup) return;
    setOpen(setup);
    const timer = setTimeout(() => {
      const el = setup === 'nvidia' ? keyRef.current : licenseRef.current;
      el?.scrollIntoView({ block: 'center' });
      el?.focus({ preventScroll: true });
    }, 60);
    return () => clearTimeout(timer);
  }, [setup]);

  const saveKey = async () => {
    const trimmed = key.trim();
    if (!trimmed) return;
    if (!trimmed.startsWith(NVIDIA_KEY_PREFIX)) {
      setKeyError(t('settings.notNvidiaKey', { prefix: NVIDIA_KEY_PREFIX }));
      return;
    }
    setKeyError(null);
    if (!(await requestAiAccess('byok'))) {
      setKeyError(t('ask.error.permission'));
      return;
    }
    setChecking(true);
    // AI switches to the key only once it is saved.
    const use = () => update((s) => ({ ai: { ...s.ai, apiKey: trimmed, provider: 'byok' } }));
    try {
      const { testApiKey } = await import('@/lib/ai');
      await testApiKey(trimmed, settings.ai.model);
      await use();
      setKey('');
      toast.success(t('settings.keyWorks'));
    } catch (err) {
      if ((err as { code?: string }).code === 'auth') {
        setKeyError(t('settings.keyRejected'));
      } else {
        // Couldn't confirm (offline, busy, model hiccup): keep the key; the run will report real problems.
        await use();
        setKey('');
        toast.warning(t('settings.keyUnconfirmed', { error: err instanceof Error && err.message ? err.message : t('settings.unknownError') }));
      }
    } finally {
      setChecking(false);
    }
  };

  /** Switch to a provider that is already set up. Refused by the browser: AI stays as it was. */
  const turnOn = async (provider: 'pro' | 'byok') => {
    if (!(await requestAiAccess(provider))) {
      toast.error(t(HAS_PRO && provider === 'pro' ? 'ask.error.consent' : 'ask.error.permission'));
      return;
    }
    await update((s) => ({ ai: { ...s.ai, provider } }));
    toast.success(t(HAS_PRO && provider === 'pro' ? 'settings.proOn' : 'settings.byokOn'));
  };

  // After Stop, the pause ends with AI itself: turning it on again starts afresh.
  const removeKey = async () => {
    if (mode === 'byok') resumeAutoAi();
    await update((s) => ({ ai: { ...s.ai, apiKey: '', provider: s.ai.provider === 'byok' ? 'off' : s.ai.provider } }));
    toast(t('settings.keyRemoved'));
  };

  // The Stop button goes away with the run: the cursor moves to the button that carries on.
  const organizeRef = useRef<HTMLButtonElement>(null);
  const stopped = useRef(false);
  useEffect(() => {
    if (ai.running || !stopped.current) return;
    stopped.current = false;
    organizeRef.current?.focus();
  }, [ai.running]);

  const progress = ai.running ? (ai.total ? t('settings.organizing', { done: ai.done, total: ai.total }) : t('settings.countingPosts')) : null;
  const proInUse = HAS_PRO && on && mode === 'pro';
  const keyInUse = on && mode === 'byok';
  const getPro = HAS_PRO ? (
    <Button variant={on ? 'outline' : 'primary'} onClick={() => openTab(`${BRAND.website}/#pricing`)}>
      {t('settings.getPro')} <ExternalLink />
    </Button>
  ) : null;

  return (
    <Section title={t('settings.aiFeatures')} description={t('settings.aiDesc')}>
      <div role="status" className="flex items-start gap-2.5 text-[13px] leading-5">
        <span aria-hidden className={cn('mt-[7px] size-1.5 shrink-0 rounded-full forced-colors:bg-[CanvasText]', on ? 'bg-good' : 'bg-faint')} />
        <p className="min-w-0 max-w-[62ch] text-muted">
          <span className="font-medium text-fg">{proInUse ? t('settings.aiStatusPro') : keyInUse ? t('settings.aiStatusByok') : t('settings.aiStatusOff')}</span>
          <span className="block">{on ? t('settings.aiStatusOnBody') : t('settings.aiStatusOffBody')}</span>
        </p>
      </div>

      <Group title={t('settings.aiChoose')}>
        {HAS_PRO ? <Option
          name="pro"
          open={open === 'pro'}
          onToggle={() => setOpen(open === 'pro' ? null : 'pro')}
          title="twtdash Pro"
          badge={proInUse ? t('settings.inUse') : t('settings.easiest')}
          pitch={t('settings.aiProPitch', { price: labels.monthly })}
        >
          {proInUse ? (
            <p className="text-[13px] leading-5 text-fg-2">{t('settings.proReady')}</p>
          ) : isPro ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[13px] leading-5 text-fg-2">{t('settings.proReady')}</p>
              <Button
                variant="primary"
                onClick={() => void turnOn('pro')}
              >
                {t('settings.useProNow')}
              </Button>
            </div>
          ) : lic ? (
            <div className="space-y-3">
              <p className="text-[13px] leading-5 text-fg-2">{t('settings.proLapsed')}</p>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" loading={rechecking} onClick={() => void recheck(lic)}>
                  {t('settings.recheck')}
                </Button>
                {getPro}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-[1_1_260px]">
                  <p className="text-[13px] leading-5 text-fg">{t('settings.proPriceLine', { monthly: labels.monthly, yearly: labels.yearly, perMonth: perMonthLabel(labels) })}</p>
                  <p className="mt-0.5 text-[13px] leading-5 text-muted">{t('settings.proHowTo')}</p>
                </div>
                {getPro}
              </div>
              <LicenseForm update={update} switchToPro="always" inputRef={licenseRef} />
            </div>
          )}
        </Option> : null}

        <Option
          name="nvidia"
          open={open === 'nvidia'}
          onToggle={() => setOpen(open === 'nvidia' ? null : 'nvidia')}
          title={t('settings.aiByok')}
          badge={keyInUse ? t('settings.inUse') : null}
          pitch={t('settings.aiByokBody')}
        >
          {savedKey ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="min-w-0 flex-[1_1_240px] text-[13px] leading-5 text-fg-2">{t('settings.keySaved')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => void removeKey()}>
                    {t('settings.removeKey')}
                  </Button>
                  {!keyInUse ? (
                    <Button
                      variant="primary"
                      onClick={() => void turnOn('byok')}
                    >
                      {t('settings.useKeyNow')}
                    </Button>
                  ) : null}
                </div>
              </div>
              <div>
                <button type="button" aria-expanded={advanced} aria-controls={advancedId} onClick={() => setAdvanced(!advanced)} className="-ml-1.5 inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-[13px] font-medium text-muted transition-colors hover:bg-hover hover:text-fg active:bg-active">
                  <ChevronDown aria-hidden className={cn('size-3.5 transition-transform duration-200', advanced ? 'rotate-180' : '')} />
                  {t('settings.advanced')}
                </button>
                {advanced ? (
                  <div id={advancedId} className="mt-3 grid gap-x-6 gap-y-2 @min-[520px]:grid-cols-[1fr_auto] @min-[520px]:items-center">
                    <label htmlFor={modelId} className="min-w-0">
                      <span className="block text-[13px] leading-5 font-medium text-fg">{t('settings.model')}</span>
                      <span className="mt-0.5 block text-[13px] leading-5 text-muted">{t('settings.modelDesc', { requests: Math.ceil(Math.max(pending, 1000) / AI_BATCH_SIZE), posts: Math.max(pending, 1000) })}</span>
                    </label>
                    <Select id={modelId} value={settings.ai.model} onChange={(e) => void update((s) => ({ ai: { ...s.ai, model: e.target.value } }))} wrapperClassName="w-full @min-[520px]:w-auto">
                      {AI_MODELS.map((m, i) => (
                        <option key={m.id} value={m.id}>
                          {MODEL_LABEL[i] ? `${t(MODEL_LABEL[i]!)} · ${m.label}` : m.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <>
              <ol className="space-y-4">
                <Step n={1}>
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <span className="text-[13px] leading-5 text-fg">{t('settings.nvidiaStep1')}</span>
                    <Button size="sm" variant="outline" onClick={() => openTab(NVIDIA_KEYS_URL)}>
                      {t('settings.openNvidia')} <ExternalLink />
                    </Button>
                  </div>
                </Step>
                <Step n={2}>
                  <span className="text-[13px] leading-5 text-fg">{t('settings.nvidiaStep2')}</span>
                </Step>
                <Step n={3}>
                  <span className="block text-[13px] leading-5 text-fg">{t('settings.nvidiaStep3')}</span>
                  <form
                    className="mt-2 flex flex-wrap gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void saveKey();
                    }}
                  >
                    <Input
                      id={keyId}
                      ref={keyRef}
                      type="password"
                      aria-label={t('settings.nvidiaKeyLabel')}
                      value={key}
                      onChange={(e) => {
                        setKey(e.target.value);
                        setKeyError(null);
                      }}
                      placeholder={`${NVIDIA_KEY_PREFIX}…`}
                      autoComplete="off"
                      spellCheck={false}
                      className="min-w-0 flex-[1_1_220px] font-mono text-[13px]"
                      aria-invalid={keyError ? true : undefined}
                      aria-describedby={`${keyId}-note`}
                    />
                    <Button type="submit" variant={key.trim() && !on ? 'primary' : 'outline'} disabled={checking || !key.trim()} loading={checking}>
                      {checking ? t('settings.checking') : t('settings.saveKey')}
                    </Button>
                  </form>
                  <div id={`${keyId}-note`}>
                    {keyError ? (
                      <p role="alert" className="mt-2 text-[13px] leading-5 text-bad">
                        {keyError}
                      </p>
                    ) : null}
                    <p className="mt-2 flex items-start gap-1.5 text-[13px] leading-5 text-muted">
                      <Lock aria-hidden className="mt-[3px] size-3.5 shrink-0" />
                      {t('settings.keyPrivacy')}
                    </p>
                  </div>
                </Step>
              </ol>
            </>
          )}
        </Option>
      </Group>

      {on ? (
        <>
          <Group>
            <Row
              id="organize"
              stack
              label={progress ?? (waiting === null ? t('settings.countingPosts') : pending ? t('settings.waitingForAi', { count: pending }) : t('settings.allOrganized'))}
              description={
                ai.running ? (
                  <span className="mt-2 block h-1 w-full max-w-80 overflow-hidden rounded-full bg-panel-3" role="progressbar" aria-valuemin={0} aria-valuemax={ai.total || undefined} aria-valuenow={ai.total ? ai.done : undefined} aria-label={progress ?? undefined}>
                    <span className="block h-full origin-left rounded-full bg-fg transition-transform duration-300" style={{ transform: `scaleX(${ai.total ? ai.done / ai.total : 0})` }} />
                  </span>
                ) : ai.error ? (
                  <span className="text-bad">{ai.error}</span>
                ) : settings.ai.autoRun && pending && aiStoppedUntil() !== null ? (
                  t('settings.aiStoppedNote')
                ) : (
                  <>
                    {pending ? `${t('settings.organizeSends', { who })} ` : null}
                    {t('settings.handSorted')}
                  </>
                )
              }
            >
              <div className="flex flex-wrap gap-2">
                {ai.running ? (
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={t('settings.stopSorting')}
                    onClick={() => {
                      stopped.current = true;
                      stopAiRun();
                    }}
                  >
                    {t('ask.stop')}
                  </Button>
                ) : null}
                <Button ref={organizeRef} variant="primary" size="sm" disabled={ai.running || !pending} onClick={() => onAi()}>
                  {t('settings.organizeNow')}
                </Button>
              </div>
            </Row>
            <SwitchRow id="write-gists" label={t('settings.writeGists')} description={t('settings.writeGistsDesc')} checked={settings.ai.summaries} onChange={(v) => void update((s) => ({ ai: { ...s.ai, summaries: v } }))} />
            <SwitchRow id="auto-organize" label={t('settings.autoOrganize')} description={t('settings.autoOrganizeDesc')} checked={settings.ai.autoRun} onChange={(v) => {
                if (v) resumeAutoAi();
                void update((s) => ({ ai: { ...s.ai, autoRun: v } }));
              }} />
          </Group>

          <Group apart>
            <Row stack label={t('settings.rerunAll')} description={t('settings.rerunBody')}>
              <Button variant="outline" size="sm" disabled={ai.running} onClick={() => setConfirmRerun(true)}>
                {t('settings.start')}
              </Button>
            </Row>
            <Row id="ai-off" stack label={t('settings.turnOffAi')} description={t('settings.turnOffAiBody')}>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  resumeAutoAi();
                  await update((s) => ({ ai: { ...s.ai, provider: 'off' } }));
                  toast(t('settings.aiTurnedOff'));
                }}
              >
                {t('settings.turnOff')}
              </Button>
            </Row>
          </Group>
        </>
      ) : null}

      <Group title={t('settings.aiSentTitle')} plain>
        <ul data-ai-sent className="max-w-[62ch] space-y-1.5 text-[13px] leading-5 text-muted">
          <li>{t('settings.aiSentSort')}</li>
          <li>{t('settings.aiSentAsk')}</li>
          <li>{t('settings.aiSentTranslate')}</li>
          <li>{t('ask.neverSent')}</li>
        </ul>
      </Group>

      {confirmRerun ? <ConfirmDialog open onOpenChange={setConfirmRerun} title={t('settings.rerunTitle')} body={`${t('settings.rerunSends', { count: lib.bookmarks.reduce((n, b) => (b.partial ? n : n + 1), 0), who })} ${t('settings.rerunBody')}`} confirmLabel={t('settings.rerunAll')} onConfirm={() => onAi(undefined, true)} /> : null}
    </Section>
  );
}
