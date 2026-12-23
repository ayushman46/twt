import clsx from "clsx";
import type { ShotName } from "@/lib/i18n/types";
import manifest from "@/lib/product-shots.json";

/*
 * A capture of the real dashboard, made by scripts/capture-product.mjs.
 * Each shot exists as a desktop window ("wide") and a narrow window
 * ("narrow", for phones), in dark and light, at 1x and 2x. The browser picks
 * one with <picture> media queries, so there is no JavaScript and the right
 * theme is on screen from the first paint. The site follows the OS colour
 * scheme (app/globals.css), and so do these.
 */

type Size = { width: number; height: number };
type Shot = { wide: Size; narrow: Size };

const SHOTS = manifest as Partial<Record<ShotName, Shot>>;

const file = (name: ShotName, format: "wide" | "narrow", theme: "dark" | "light", scale: 1 | 2) =>
  `/media/product/${name}-${format}-${theme}-${scale}x.webp`;

const srcSet = (name: ShotName, format: "wide" | "narrow", theme: "dark" | "light", width: number) =>
  `${file(name, format, theme, 1)} ${width}w, ${file(name, format, theme, 2)} ${width * 2}w`;

/** Below this width the narrow capture is shown (Tailwind's `sm`). */
const NARROW = "(max-width: 639px)";
const LIGHT = "(prefers-color-scheme: light)";

export function shotSize(name: ShotName): Shot {
  const shot = SHOTS[name];
  if (!shot) throw new Error(`No capture named "${name}". Run \`node scripts/capture-product.mjs\` (see lib/product-shots.json).`);
  return shot;
}

export function ProductShot({
  name,
  alt,
  sizes,
  priority = false,
  className,
}: {
  name: ShotName;
  alt: string;
  /** `sizes` for the wide capture (from 640px up). Phones always get the full-width narrow capture. */
  sizes: string;
  /** Above the fold: load eagerly with high priority. Everything else is lazy. */
  priority?: boolean;
  className?: string;
}) {
  const { wide, narrow } = shotSize(name);
  return (
    <picture>
      <source media={`${NARROW} and ${LIGHT}`} srcSet={srcSet(name, "narrow", "light", narrow.width)} sizes="100vw" width={narrow.width} height={narrow.height} />
      <source media={NARROW} srcSet={srcSet(name, "narrow", "dark", narrow.width)} sizes="100vw" width={narrow.width} height={narrow.height} />
      <source media={LIGHT} srcSet={srcSet(name, "wide", "light", wide.width)} sizes={sizes} width={wide.width} height={wide.height} />
      <img
        src={file(name, "wide", "dark", 1)}
        srcSet={srcSet(name, "wide", "dark", wide.width)}
        sizes={sizes}
        width={wide.width}
        height={wide.height}
        alt={alt}
        loading={priority ? "eager" : "lazy"}
        // The hero is decoded with the first paint: decoded later, it became the last thing to appear and a slower LCP.
        decoding={priority ? "sync" : "async"}
        fetchPriority={priority ? "high" : undefined}
        className={clsx("block", className)}
      />
    </picture>
  );
}
