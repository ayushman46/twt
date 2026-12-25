import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * The launch video is produced outside this repo and dropped into
 * public/media. The site is built with or without it: this is checked once,
 * at build time, and the video block is simply left out while the file is missing.
 *
 *   public/media/twtdash-launch.mp4          16:9, about 25 s, with sound
 *   public/media/twtdash-launch-poster.webp  a still that shows the product (optional; see MIN_DETAIL in scripts/product-shots.mjs)
 *   public/media/twtdash-launch.vtt          captions (optional; add them if the video has speech)
 */
const MEDIA_DIR = join(process.cwd(), "public", "media");
const has = (name: string) => existsSync(join(MEDIA_DIR, name));

export interface LaunchVideo {
  src: string;
  poster: string | null;
  captions: string | null;
}

export function launchVideo(): LaunchVideo | null {
  if (!has("twtdash-launch.mp4")) return null;
  return {
    src: "/media/twtdash-launch.mp4",
    poster: has("twtdash-launch-poster.webp") ? "/media/twtdash-launch-poster.webp" : null,
    captions: has("twtdash-launch.vtt") ? "/media/twtdash-launch.vtt" : null,
  };
}
