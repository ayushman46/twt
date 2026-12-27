import { useRef, useState, type CSSProperties } from 'react';
import { mediaUrl } from '@/lib/format';
import type { Bookmark, LinkCard, Media } from '@/lib/types';
import { ExternalLink } from 'lucide-react';
import { useT } from '@/i18n';
import { MediaGrid } from '../Media';
import { LinkPreview } from '../TweetParts';
import { Kbd } from '../ui/primitives';
import { usePictureRoom } from './room';

interface Size {
  w: number;
  h: number;
}

/** Real sizes of the pictures loaded so far, by address: X does not send them for links, nor an old backup for photos. */
const sizes = new Map<string, Size>();
const sizeOf = (img: HTMLImageElement): Size | undefined => (img.naturalHeight ? { w: img.naturalWidth, h: img.naturalHeight } : undefined);

const photoSrc = (media: Media[]) => mediaUrl(media[0]!.url, media.length === 1 ? 'large' : 'medium');
const linkSrc = (card: LinkCard) => mediaUrl(card.image!, 'medium');

/** Loads the pictures of the post that comes next, so it opens with them in place and in their own shape. */
export function warmPictures(b: Bookmark) {
  const urls = b.media.length ? [photoSrc(b.media)] : b.card?.image ? [linkSrc(b.card)] : [];
  for (const u of urls) {
    const img = new Image();
    img.onload = () => {
      const s = sizeOf(img);
      if (s) sizes.set(u, s);
    };
    img.src = u;
  }
}

/** The frame is the picture's own shape, at the left edge of the text. A hairline keeps a white picture from running into the page. */
const FRAME = "relative rounded-xl border-0 bg-tile after:pointer-events-none after:absolute after:inset-0 after:rounded-[inherit] after:inset-ring after:inset-ring-fg/8 after:content-['']";
const LINK_FRAME =
  'mt-6 [&_a>img]:mb-(--gap)! [&_a>img]:aspect-(--shape)! [&_a>img]:w-[min(100%,var(--wide))]! [&_a>img]:rounded-xl [&_a>img]:bg-tile [&_a>img]:outline-1 [&_a>img]:-outline-offset-1 [&_a>img]:outline-fg/8 [&_a>img]:outline-solid';

/** This much over is nothing beside the space under a picture; a frame that stops just short of the text's edge looks like a mistake. */
const NEARLY = 16;
/** How tall a picture of a known size may be: whole, never enlarged, and as wide as the text when it nearly is already. */
function tallest({ w, h }: Size, room: number, width: number): number {
  const full = (width * h) / w;
  return Math.min(h, full > room && full - room <= NEARLY ? full : room);
}

/**
 * The post's own pictures. A single one is shown whole, never larger than it is. Its place is kept from the first
 * frame: by its size when that is known, else by a 16:9 box that the picture then stands in, so nothing under it moves.
 */
export function PostPictures({ media, post }: { media: Media[]; post: Bookmark }) {
  const box = useRef<HTMLDivElement>(null);
  const { room, width } = usePictureRoom(box);
  const m = media[0]!;
  const [known] = useState<Size | undefined>(() => (m.width && m.height ? { w: m.width, h: m.height } : sizes.get(photoSrc(media))));
  if (media.length > 1)
    return (
      <div ref={box} data-recall-picture className="mt-6">
        <MediaGrid media={media} post={post} className="border-0" />
      </div>
    );
  const fit = known ? Math.ceil(tallest(known, room, width)) : Math.floor(Math.min(room, (width * 9) / 16));
  return (
    <div ref={box} data-recall-picture className="mt-6" style={known ? undefined : { minHeight: fit }}>
      <MediaGrid media={known ? [{ ...m, width: known.w, height: known.h }] : media} post={post} className={FRAME} fit={fit} />
    </div>
  );
}

/** The shape link pictures usually have, until theirs is known. */
const LINK_SHAPE = 1.91;
/** What a link says is in its name: the picture only helps to recognise it. */
const linkTallest = () => (window.innerWidth < 640 ? 160 : 240);
/** Smaller than a photo may be: the button under it has to be in sight. */
const LINK_SMALLEST = 112;
/** Its name as large as the text of a note: it is what there is to read. (LinkPreview draws it for tiles.) */
const LINK_NAME = '[&_a>span:last-child]:text-[15px] [&_a>span:last-child]:leading-[23px]';
/** Between a link's picture and its name. */
const GAP = 10;

/** A link with its whole picture, framed like the post's own. The name under it stays where it is when the picture arrives. */
export function LinkPicture({ card, noImage, keys }: { card: LinkCard; noImage: boolean; keys: boolean }) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const { room, width } = usePictureRoom(box, GAP, linkTallest, LINK_SMALLEST);
  const [known] = useState(() => (card.image ? sizes.get(linkSrc(card)) : undefined));
  const [loaded, setLoaded] = useState<Size>();
  const size = known ?? loaded;
  const shape = size ? size.w / size.h : LINK_SHAPE;
  const tall = known ? tallest(known, room, width) : Math.min(room, width / LINK_SHAPE);
  const wide = Math.round(Math.min(tall * shape, size?.w ?? Infinity));
  const gap = known ? GAP : GAP + Math.max(0, tall - Math.min(wide, width) / shape);
  return (
    <div
      ref={box}
      data-recall-picture
      className={`${LINK_FRAME} ${LINK_NAME}`}
      style={{ '--shape': String(shape), '--wide': `${wide}px`, '--gap': `${gap}px` } as CSSProperties}
      onLoadCapture={(e) => {
        const s = e.target instanceof HTMLImageElement ? sizeOf(e.target) : undefined;
        if (!s) return;
        sizes.set(linkSrc(card), s);
        setLoaded(s);
      }}
    >
      <LinkPreview card={card} noImage={noImage} fit={room} />
      <a
        href={card.url}
        target="_blank"
        rel="noreferrer noopener"
        data-recall-link
        aria-keyshortcuts={keys ? 'L' : undefined}
        className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg border border-line-strong bg-panel px-3 text-[13px] font-medium text-fg transition-colors duration-[120ms] ease-out hover:bg-panel-2 active:bg-panel-3 max-sm:h-11 max-sm:px-4"
      >
        <ExternalLink aria-hidden className="size-4" /> {t('recall.openLink')}
        <span className="sr-only">: {card.domain}</span> {keys ? <Kbd className="ml-0.5 hidden sm:inline-flex">L</Kbd> : null}
      </a>
    </div>
  );
}
