import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Locale } from "@/lib/i18n/config";

/**
 * The launch video is produced outside this repo and dropped into
 * public/media. The site is built with or without it: this is checked once,
 * at build time, and the video block is simply left out while the file is missing.
 *
 *   public/media/twtdash-launch.mp4          16:9, about 30 s, with sound
 *   public/media/twtdash-launch-poster.webp  a still that shows the product (optional; see MIN_DETAIL in scripts/product-shots.mjs)
 *   public/media/twtdash-launch.vtt          captions (optional; add them if the video has speech)
 *
 * The Hindi pages show the film made in Hindi (twtdash-launch-hi.*) when it is there, else the same one.
 */
const MEDIA_DIR = join(process.cwd(), "public", "media");
const has = (name: string) => existsSync(join(MEDIA_DIR, name));

export interface LaunchVideo {
  src: string;
  poster: string | null;
  captions: string | null;
}

export function launchVideo(locale: Locale): LaunchVideo | null {
  const film = locale === "hi" && has("twtdash-launch-hi.mp4") ? "twtdash-launch-hi" : "twtdash-launch";
  if (!has(`${film}.mp4`)) return null;
  const optional = (name: string) => (has(name) ? `/media/${name}` : null);
  return { src: `/media/${film}.mp4`, poster: optional(`${film}-poster.webp`), captions: optional(`${film}.vtt`) };
}
