import { useContext, useId, useState, type ReactNode } from 'react';
import { useT } from '@/i18n';
import type { Settings } from '@/lib/storage';
import { Dialog, FieldLabelContext, Switch } from '@/components/ui/overlays';
import { Button, cn } from '@/components/ui/primitives';
import { Segmented, type SegmentedOption } from '@/components/ui/segmented';

export type Update = (patch: Partial<Settings> | ((s: Settings) => Partial<Settings>)) => Promise<Settings>;

export const openTab = (url: string) => window.open(url, '_blank', 'noopener');

/** What a destructive button looks like once it is offered: outlined in red, never filled. */
export const DESTRUCTIVE = 'border-bad/50 text-bad hover:bg-bad/10 active:bg-bad/15';

/** One settings section: its title, a sentence only where the section needs explaining, then groups of rows. */
export function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className="animate-fade-in">
      <h2 tabIndex={-1} className="text-title text-fg">
        {title}
      </h2>
      {description ? <p className="mt-1.5 max-w-[62ch] text-[13px] leading-5 text-muted">{description}</p> : null}
      <div className="mt-5 space-y-10">{children}</div>
    </section>
  );
}

/**
 * The tile rows sit in. It clips its corners, so a control that fills a row draws its focus ring inside
 * (`-outline-offset-2`), with the tile's own radius.
 */
export const TILE = 'divide-y divide-line overflow-hidden rounded-xl bg-tile px-4';

/** Rows that belong together, on one tile with a hairline between them. `plain`: no tile (a form, running text). `apart`: a little further down, for what cannot be undone. */
export function Group({ title, children, apart, plain }: { title?: string; children: ReactNode; apart?: boolean; plain?: boolean }) {
  return (
    <div className={apart ? 'pt-2' : undefined}>
      {title ? <h3 className="mb-2 text-section text-fg">{title}</h3> : null}
      <div className={plain ? undefined : TILE}>{children}</div>
    </div>
  );
}

/**
 * One setting: its name and a muted sentence on the left, the control on the right.
 * `stack` puts a wide control under the text on phones. `id` is how settings search finds the row (see ./search).
 */
export function Row({ id, label, description, children, htmlFor, stack }: { id?: string; label: ReactNode; description?: ReactNode; children?: ReactNode; htmlFor?: string; stack?: boolean }) {
  const labelId = useId();
  const Text = htmlFor ? 'label' : 'div';
  return (
    <div data-setting={id} className={cn(ROW, stack ? 'grid-cols-1 @min-[520px]:grid-cols-[1fr_auto]' : 'grid-cols-[1fr_auto]')}>
      <Text {...(htmlFor ? { htmlFor } : {})} className="min-w-0">
        <span id={labelId} className="block text-[13px] leading-5 font-medium text-fg">
          {label}
        </span>
        {description ? <span className="block max-w-[58ch] text-[13px] leading-5 text-muted">{description}</span> : null}
      </Text>
      {children ? (
        // Switches and segmented controls inside are named by this row's label.
        <FieldLabelContext.Provider value={labelId}>
          <div className={cn('flex min-w-0 items-center gap-2', stack ? '@min-[520px]:justify-self-end' : 'justify-self-end')}>{children}</div>
        </FieldLabelContext.Provider>
      ) : null}
    </div>
  );
}

/** The "here it is" highlight of settings search reaches the tile's edges without moving the text. */
export const FOUND = 'transition-colors duration-150 data-[found]:-mx-4 data-[found]:bg-accent-soft data-[found]:px-4';

export const ROW = `grid min-h-12 items-center gap-x-8 gap-y-2.5 py-3 ${FOUND}`;

/** A row whose whole label toggles the switch. */
export function SwitchRow({ id, label, description, checked, onChange, disabled }: { id?: string; label: ReactNode; description?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  const control = useId();
  return (
    <Row id={id} label={label} description={description} htmlFor={control}>
      <Switch id={control} checked={checked} onCheckedChange={onChange} disabled={disabled} />
    </Row>
  );
}

/** The shared segmented control, named by the row it sits in. Its track is a step darker than the tile under it. */
export function RowSegmented<T extends string>(props: { value: T; onChange: (v: T) => void; options: ReadonlyArray<SegmentedOption<T>> }) {
  const labelledBy = useContext(FieldLabelContext);
  return <Segmented {...props} labelledBy={labelledBy} className="bg-active" />;
}

/** An in-app question with Cancel and one confirming button (never the browser's own confirm box). */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  destructive,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={body}
      className="max-w-md"
      footer={
        <>
          <Button variant="ghost" className="ml-auto" onClick={() => onOpenChange(false)}>
            {t('common.cancel')}
          </Button>
          <Button
            data-confirm
            variant={destructive ? 'outline' : 'primary'}
            className={destructive ? DESTRUCTIVE : undefined}
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                onOpenChange(false);
              } finally {
                setBusy(false);
              }
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      {null}
    </Dialog>
  );
}
