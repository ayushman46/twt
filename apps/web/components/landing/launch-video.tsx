import type { Dictionary } from "@/lib/i18n/types";
import { launchVideo } from "@/lib/launch-video";
import { VideoPlayer } from "./video-player";

/** The launch video, right after the live search. Renders nothing until the file exists (lib/launch-video.ts). */
export function LaunchVideo({ t, locale }: { t: Dictionary["video"]; locale: Dictionary["locale"] }) {
  const video = launchVideo(locale);
  if (!video) return null;
  return <VideoPlayer {...video} t={t} captionsLang={locale} />;
}
