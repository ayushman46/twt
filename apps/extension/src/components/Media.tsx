import { ChevronLeft, ChevronRight, LoaderCircle, Play, X } from 'lucide-react';
import { Dialog as D } from 'radix-ui';
import { useEffect, useRef, useState } from 'react';
import { useT } from '@/i18n';
import { fmtDuration, mediaUrl } from '@/lib/format';
import { useOverlayHistory } from '@/lib/menu-history';
import type { Media } from '@/lib/types';
import { Button, cn } from './ui/primitives';

/** X sometimes gives no file for a video or GIF: only its still picture can be shown. */
const plays = (m: Media) => m.type !== 'photo' && !!m.videoUrl;

/** What the lightbox shows: every item that does not play in its tile. */
const stills = (media: Media[]) => media.filter((m) => !plays(m));

/** `whole`: the full picture on the page itself, no fill behind it. `onRatio` reports its real shape once loaded. */
function Tile({ m, onOpen, className, tall, whole, onRatio }: { m: Media; onOpen: () => void; className?: string; tall?: boolean; whole?: boolean; onRatio?: (r: number) => void }) {
  const t = useT();
  const [playing, setPlaying] = useState(false);
  const isVideo = plays(m);
  if (playing && isVideo) {
    return (
      <video
        src={m.videoUrl}
        poster={mediaUrl(m.url, 'medium')}
        className={cn('size-full bg-black object-contain', className)}
        controls={m.type === 'video'}
        autoPlay
        muted={m.type === 'gif'}
        loop={m.type === 'gif'}
        playsInline
        onClick={(e) => e.stopPropagation()}
      />
    );
  }
  /** What the corner says; the name of the button has to have it too. */
  const kind = m.type === 'photo' ? '' : m.type === 'gif' ? 'GIF' : fmtDuration(m.durationMs) || t('media.video');
  const action = isVideo ? (kind === t('media.video') ? t('media.playVideo') : `${t('media.playVideo')} ${kind}`) : kind ? `${t('media.openImage')} ${kind}` : t('media.openImage');
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        if (isVideo) setPlaying(true);
        else onOpen();
      }}
      data-picture
      className={cn('group/tile relative block size-full overflow-hidden', !whole && 'bg-panel-2', className)}
      aria-label={m.alt ? `${action}: ${m.alt}` : action}
    >
      <img
        src={mediaUrl(m.url, tall ? 'large' : 'medium')}
        alt={m.alt ?? ''}
        loading="lazy"
        decoding="async"
        onLoad={onRatio && ((e) => e.currentTarget.naturalHeight && onRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight))}
        className={cn('size-full transition-transform duration-150 motion-safe:group-hover/tile:scale-[1.02]', whole ? 'object-contain' : 'object-cover')}
      />
      {m.type !== 'photo' ? (
        <>
          {isVideo ? (
            <span className="absolute inset-0 grid place-items-center">
              <span className="grid size-12 place-items-center rounded-full bg-black/60 text-white transition-transform motion-safe:group-hover/tile:scale-105">
                <Play className="size-5 translate-x-px fill-white" />
              </span>
            </span>
          ) : null}
          <span className="absolute bottom-2 left-2 rounded-md bg-black/65 px-1.5 py-0.5 text-[11px] font-semibold text-white">
            {kind}
          </span>
        </>
      ) : null}
    </button>
  );
}

/**
 * `all`: every picture of the post, for the viewer, where the page shows only some of them.
 * `fit` (px): a single picture is shown whole, no taller than this, at the left edge. Two or more keep the grid.
 */
export function MediaGrid({ media, all = media, className, compact, fit }: { media: Media[]; all?: Media[]; className?: string; compact?: boolean; fit?: number }) {
  const [open, setOpen] = useState<number | null>(null);
  const [loadedRatio, setLoadedRatio] = useState<number | null>(null);
  if (!media.length) return null;
  const items = media.slice(0, 4);
  const n = items.length;
  const first = items[0]!;
  const known = first.width && first.height ? first.width / first.height : null;
  const ratio = known ?? 16 / 9;
  const whole = n === 1 && fit !== undefined;
  const wholeRatio = known ?? loadedRatio ?? ratio;
  const photos = stills(all);

  return (
    <>
      <div
        className={cn('overflow-hidden border border-line', whole ? 'rounded-lg' : 'rounded-xl', n > 1 && 'grid gap-0.5', n === 2 && 'grid-cols-2', n >= 3 && 'grid-cols-2 grid-rows-2', className)}
        style={whole ? { aspectRatio: String(wholeRatio), width: `min(100%, ${Math.round(fit * wholeRatio)}px)` } : n === 1 ? { aspectRatio: String(Math.max(0.75, Math.min(ratio, 2))), maxHeight: compact ? 260 : 440 } : { aspectRatio: n === 2 ? '16 / 9' : '4 / 3' }}
      >
        {items.map((m, i) => (
          <Tile key={m.url + i} m={m} tall={n === 1} whole={whole} onRatio={whole && !known ? setLoadedRatio : undefined} onOpen={() => setOpen(i)} className={cn(n === 3 && i === 0 && 'row-span-2')} />
        ))}
      </div>
      {open !== null ? (
        <Lightbox thumb={n === 1 ? 'large' : 'medium'} media={photos} index={Math.max(0, photos.indexOf(items[open]!))} onClose={() => setOpen(null)} />
      ) : null}
    </>
  );
}

type Size = 'medium' | 'large' | 'orig';
/** The longest side X serves at each size. A thumbnail shorter than that is the whole picture. */
const LONGEST = { medium: 1200, large: 2048, orig: Infinity };

/** X's "large" is up to 2048px: the original only where the screen can show more of it. */
const bigSize = (): Size => (Math.max(window.innerWidth, window.innerHeight) * window.devicePixelRatio > 2048 ? 'orig' : 'large');

/**
 * One picture in the box it will have, whatever has loaded: first the size the tile already holds, then the large one on top.
 * `thumb`: the size the tile asked for, so it comes from the cache.
 */
function Picture({ m, thumb, big, onReady }: { m: Media; thumb: Size; big: Size; onReady: () => void }) {
  const t = useT();
  const [state, setState] = useState<'loading' | 'slow' | 'ready' | 'failed'>('loading');
  const [tries, setTries] = useState(0);
  const [seen, setSeen] = useState<{ w: number; h: number } | null>(null);
  const w = m.width || seen?.w || 0;
  const h = m.height || seen?.h || 0;
  useEffect(() => {
    if (state !== 'loading') return;
    const timer = setTimeout(() => setState('slow'), 300);
    return () => clearTimeout(timer);
  }, [state]);
  // Never larger than the picture itself, when its real size is known: from X, or from a thumbnail that is all there is.
  const real = !!m.width || (!!seen && Math.max(seen.w, seen.h) < LONGEST[thumb]);
  const box = w && h ? { aspectRatio: `${w} / ${h}`, width: `min(92vw, ${((92 * w) / h).toFixed(2)}dvh${real ? `, ${w}px` : ''})` } : { width: 'min(92vw, 640px)', aspectRatio: '4 / 3' };
  return (
    <div data-lightbox-picture data-state={state} aria-busy={state === 'loading' || state === 'slow'} style={box} className="relative grid animate-fade-in place-items-center overflow-hidden rounded-lg" onClick={(e) => e.stopPropagation()}>
      {/* Stays under the large one, which fades in over it. */}
      <img src={mediaUrl(m.url, thumb)} alt="" onLoad={(e) => !seen && setSeen({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} className={cn('absolute inset-0 size-full object-contain', state === 'failed' && 'opacity-30')} />
      {state === 'failed' ? (
        <div role="alert" className="relative flex flex-col items-center gap-3 rounded-xl bg-panel px-5 py-4 text-[13px] text-fg">
          {t('media.failed')}
          <Button
            size="sm"
            className="pointer-coarse:h-11"
            onClick={() => {
              setTries((n) => n + 1);
              setState('loading');
            }}
          >
            {t('ask.tryAgain')}
          </Button>
        </div>
      ) : (
        <img
          key={tries}
          src={mediaUrl(m.url, big)}
          alt={m.alt ?? ''}
          decoding="async"
          onLoad={() => {
            setState('ready');
            onReady();
          }}
          onError={() => setState('failed')}
          className={cn('absolute inset-0 size-full object-contain transition-opacity duration-150', state !== 'ready' && 'opacity-0')}
        />
      )}
      {state === 'slow' ? (
        <span aria-hidden className="absolute grid size-11 place-items-center rounded-full bg-black/60 text-white">
          <LoaderCircle className="size-5 animate-spin" />
        </span>
      ) : null}
    </div>
  );
}

const ROUND = 'grid size-11 place-items-center rounded-full bg-black/60 text-white hover:bg-black/80 focus-visible:outline-white';

export function Lightbox({ media, index, thumb = 'medium', onClose }: { media: Media[]; index: number | null; thumb?: Size; onClose: () => void }) {
  const t = useT();
  const [i, setI] = useState(index ?? 0);
  useEffect(() => {
    if (index !== null) setI(index);
  }, [index]);
  // Chosen once: turning the phone or resizing the window must not load the picture again.
  const [big] = useState(bigSize);
  const open = index !== null && media.length > 0;
  // On a phone Back closes the picture, and only it.
  useOverlayHistory(open, onClose);
  const m = media[i];
  const n = media.length;
  const go = (d: number) => n > 1 && setI((x) => (x + d + n) % n);

  // The next picture, once this one is there: loading them together would slow down the one being looked at. Not on a data saver.
  const ahead = useRef<HTMLImageElement | null>(null);
  const loadNext = () => {
    if (n < 2 || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
    ahead.current = Object.assign(new Image(), { src: mediaUrl(media[(i + 1) % n]!.url, big) });
  };

  return (
    <D.Root open={open} onOpenChange={(o) => !o && onClose()}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-[90] bg-black/85 data-[state=open]:animate-fade-in" />
        <D.Content
          data-lightbox
          className="fixed inset-0 z-[91] grid place-items-center outline-none"
          onClick={(e) => (e.stopPropagation(), onClose())}
          onKeyDown={(e) => {
            if (e.key === 'ArrowRight') go(1);
            if (e.key === 'ArrowLeft') go(-1);
          }}
        >
          <D.Title className="sr-only">{t('media.image')}</D.Title>
          <D.Description className="sr-only">{m?.alt || t('media.imageFromPost')}</D.Description>
          {m ? <Picture key={m.url} m={m} thumb={thumb} big={big} onReady={loadNext} /> : null}
          {n > 1 ? (
            <>
              <button type="button" onClick={(e) => (e.stopPropagation(), go(-1))} className={cn(ROUND, 'absolute top-1/2 left-4 -translate-y-1/2')} aria-label={t('common.previous')}>
                <ChevronLeft />
              </button>
              <button type="button" onClick={(e) => (e.stopPropagation(), go(1))} className={cn(ROUND, 'absolute top-1/2 right-4 -translate-y-1/2')} aria-label={t('common.next')}>
                <ChevronRight />
              </button>
              <p role="status" className="absolute top-4 left-4 flex h-11 items-center rounded-full bg-black/60 px-4 text-[13px] text-white tabular-nums">
                {t('media.position', { n: i + 1, total: n })}
                {/* A dialog's description is read when it opens, not when the picture changes. */}
                {m?.alt ? <span className="sr-only">, {m.alt}</span> : null}
              </p>
            </>
          ) : null}
          <D.Close className={cn(ROUND, 'absolute top-4 right-4')} aria-label={t('common.close')}>
            <X className="size-5" />
          </D.Close>
          {m?.alt ? <p className="pointer-events-none absolute bottom-6 mx-4 line-clamp-3 max-w-2xl rounded-lg bg-black/75 px-3 py-2 text-center text-[13px] leading-5 text-white">{m.alt}</p> : null}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
