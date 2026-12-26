import { Toolbar } from 'radix-ui';
import { CircleCheck, CircleDot, Download, Quote, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type ComponentPropsWithRef } from 'react';
import { useT } from '@/i18n';
import type { CiteFormat } from '@/lib/shelf-cite';
import { dropBottomBar, setBottomBar } from '@/lib/scroll-room';
import { Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger, Tip } from '../ui/overlays';
import { Button, cn } from '../ui/primitives';

const PHONE = '(max-width: 639px)';
const subscribePhone = (cb: () => void) => {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
};

/** One Tab stop for the bar; the arrows move inside it. */
const Item = (props: ComponentPropsWithRef<typeof Toolbar.Button>) => <Toolbar.Button asChild {...props} />;

interface LinkBarProps {
  count: number;
  /** Links in view. */
  total: number;
  allRead: boolean;
  onAll: () => void;
  onRead: () => void;
  onCite: (format: CiteFormat, how: 'copy' | 'save') => void;
  onMarkdown: () => void;
  onClose: () => void;
}

/** What to do with the links picked on the Shelf. It looks and stands like the bar for posts (BulkBar): floating ink, and docked paper on a phone. */
export function LinkBar({ count, total, allRead, onAll, onRead, onCite, onMarkdown, onClose }: LinkBarProps) {
  const t = useT();
  const phone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE).matches);
  const outer = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<{ left: number; width: number }>();

  // Centred on the page, clear of the sidebar and of a post open beside the links.
  useLayoutEffect(() => {
    const main = document.getElementById('main');
    if (phone || !main) return;
    const measure = () => {
      const { left, width } = main.getBoundingClientRect();
      setPage((p) => (p?.left === left && p.width === width ? p : { left, width }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(main);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [phone]);

  // Toasts, with their Undo, stay above it.
  useLayoutEffect(() => {
    const el = outer.current;
    if (!el) return;
    const by = {};
    const lift = () => setBottomBar(by, el.offsetHeight + (phone ? 12 : 32), el.offsetHeight + (phone ? 0 : 32));
    lift();
    const ro = new ResizeObserver(lift);
    ro.observe(el);
    return () => {
      ro.disconnect();
      dropBottomBar(by);
    };
  }, [phone]);

  const none = !count;
  const cls = phone ? 'h-11 flex-1 px-2 text-fg-2' : 'active:text-fg data-[state=open]:bg-active data-[state=open]:text-fg';
  const row = 'pointer-coarse:h-11';

  const said = (
    <span data-bulk-count className={cn('font-medium whitespace-nowrap text-fg tabular-nums', phone ? 'min-w-0 flex-1 truncate pl-3 text-[15px]' : 'px-2 text-[13px]')}>
      {t('shelf.selected', { count })}
    </span>
  );
  const all =
    count < total ? (
      <Item>
        <Button size="sm" variant="ghost" className={phone ? 'h-11 px-3 text-[15px]' : cls} onClick={onAll} aria-keyshortcuts="Control+A">
          {t('bulk.selectAll', { count: total })}
        </Button>
      </Item>
    ) : null;
  const close = (
    <Tip label={t('library.doneSelecting')} shortcut="Esc">
      <Item>
        <Button size="icon-sm" variant="ghost" className={phone ? 'size-11 max-sm:size-11' : cn(cls, 'rounded-lg')} onClick={onClose} aria-label={t('library.doneSelecting')} aria-keyshortcuts="Escape">
          <X />
        </Button>
      </Item>
    </Tip>
  );
  const actions = (
    <>
      <Item disabled={none}>
        <Button size="sm" variant="ghost" className={cls} disabled={none} onClick={onRead} aria-keyshortcuts="R">
          {allRead ? <CircleDot /> : <CircleCheck />} {t(allRead ? 'shelf.actUnread' : 'shelf.actRead')}
        </Button>
      </Item>
      <Menu>
        <MenuTrigger asChild disabled={none}>
          <Item disabled={none}>
            <Button size="sm" variant="ghost" className={cls} disabled={none}>
              <Quote /> {t('shelf.cite')}
            </Button>
          </Item>
        </MenuTrigger>
        <MenuContent side="top" align="center" className="w-64">
          <MenuItem className={row} onSelect={() => onCite('bibtex', 'copy')}>{t('shelf.citeCopy', { format: 'BibTeX' })}</MenuItem>
          <MenuItem className={row} onSelect={() => onCite('ris', 'copy')}>{t('shelf.citeCopy', { format: 'RIS' })}</MenuItem>
          <MenuSeparator />
          <MenuItem className={row} onSelect={() => onCite('bibtex', 'save')}>{t('shelf.citeSave', { format: 'BibTeX (.bib)' })}</MenuItem>
          <MenuItem className={row} onSelect={() => onCite('ris', 'save')}>{t('shelf.citeSave', { format: 'RIS (.ris)' })}</MenuItem>
          <p className="px-2.5 pt-1 pb-1.5 text-[12px] leading-[18px] text-muted">{t('shelf.citeNote')}</p>
        </MenuContent>
      </Menu>
      <Item disabled={none}>
        <Button size="sm" variant="ghost" className={cls} disabled={none} onClick={onMarkdown}>
          <Download /> {t('shelf.saveList')}
        </Button>
      </Item>
    </>
  );

  if (phone) {
    return (
      <div ref={outer} className="fixed inset-x-0 bottom-0 z-[33] animate-sheet-in border-t border-line bg-bg pb-[env(safe-area-inset-bottom)]">
        <Toolbar.Root data-bulk aria-label={t('shelf.toolbar')} loop className="px-1">
          <div className="flex flex-wrap items-center">
            {said}
            {all}
            {close}
          </div>
          <div className="flex flex-wrap items-center gap-1">{actions}</div>
        </Toolbar.Root>
      </div>
    );
  }
  return (
    <div ref={outer} className="pointer-events-none fixed inset-x-3 bottom-5 z-30 flex justify-center" style={page ? { left: page.left + 12, width: page.width - 24 } : undefined}>
      <Toolbar.Root data-bulk aria-label={t('shelf.toolbar')} loop className="on-ink pointer-events-auto flex max-w-full animate-rise flex-wrap items-center justify-center gap-0.5 rounded-xl border border-transparent bg-ink p-1.5 text-ink-fg shadow-pop">
        {said}
        {all}
        <Toolbar.Separator className="mx-1 h-5 w-px bg-line" />
        {actions}
        <Toolbar.Separator className="mx-1 h-5 w-px bg-line" />
        {close}
      </Toolbar.Root>
    </div>
  );
}
