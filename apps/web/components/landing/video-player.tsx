"use client";

import { useEffect, useRef, useState } from "react";
import { Play } from "lucide-react";
import type { Dictionary } from "@/lib/i18n/types";

/**
 * The launch video. Built so it can never slow the page down:
 *
 * - nothing is fetched up front: the <video> has preload="none" and the
 *   poster is only requested once the page has loaded and the block is near
 *   the screen, so neither competes with the hero (LCP);
 * - the poster stays until the film really moves, so a slow connection shows a
 *   picture and not a black box;
 * - it starts muted, either when most of it scrolls into view or when the
 *   play button is pressed, and then shows the browser's own controls
 *   (pause, sound, full screen);
 * - scrolling away pauses it and coming back goes on; a pause by the visitor is
 *   theirs, and nothing starts it again;
 * - visitors who ask for reduced motion or data saving only get the button;
 * - if the file fails to load, the whole section removes itself.
 */
export function VideoPlayer({
  src,
  poster,
  captions,
  captionsLang,
  t,
}: {
  src: string;
  poster: string | null;
  captions: string | null;
  captionsLang: string;
  t: Dictionary["video"];
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);
  /** The film is past its first frames: the poster can go. */
  const [moving, setMoving] = useState(false);
  const [failed, setFailed] = useState(false);
  // The poster is only requested once the block is close to the screen (a plain lazy <img> this near the top is fetched on load).
  const [near, setNear] = useState(false);

  useEffect(() => {
    const video = ref.current;
    if (!video || !("IntersectionObserver" in window)) return;
    const approach = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        setNear(true);
        approach.disconnect();
      },
      { rootMargin: "300px 0px" },
    );
    const watch = () => approach.observe(video);
    if (document.readyState === "complete") watch();
    else window.addEventListener("load", watch, { once: true });
    const stopApproach = () => {
      window.removeEventListener("load", watch);
      approach.disconnect();
    };
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (connection?.saveData || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return stopApproach;

    let autoStarted = false;
    /** The last pause came from scrolling away, not from the visitor. */
    let away = false;
    const onPlay = () => {
      away = false;
    };
    video.addEventListener("play", onPlay);
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (entry.intersectionRatio >= 0.6) {
          if (away) {
            away = false;
            if (video.paused && !video.ended) video.play().catch(() => undefined);
            return;
          }
          // Start once, muted. After that the visitor is in charge: never restart what they paused.
          if (autoStarted || video.currentTime > 0) return;
          autoStarted = true;
          video.muted = true;
          video.play().then(
            () => setStarted(true),
            () => undefined,
          );
        } else if (!video.paused && video.muted && document.pictureInPictureElement !== video && document.fullscreenElement !== video) {
          away = true;
          video.pause();
        }
      },
      { threshold: [0, 0.6] },
    );
    observer.observe(video);
    return () => {
      observer.disconnect();
      video.removeEventListener("play", onPlay);
      stopApproach();
    };
  }, []);

  if (failed) return null;

  const play = () => {
    const video = ref.current;
    if (!video) return;
    video.muted = true;
    setStarted(true);
    video.play().catch(() => undefined);
    video.focus();
  };

  return (
    <section aria-labelledby="video-title" data-launch-video="">
      <div className="container-page grid grid-cols-1 gap-5 pb-6 sm:gap-6 sm:pb-6 lg:pb-4">
        <div className="lg:flex lg:items-baseline lg:justify-between lg:gap-8">
          <h2 id="video-title" className="text-balance text-[1.375rem] font-semibold leading-tight tracking-[-0.025em] text-fg sm:text-[1.75rem]">
            {t.title}
          </h2>
          <p className="mt-2 text-pretty text-[15.5px] leading-relaxed text-fg-2 sm:mt-3 lg:mt-0">{t.description}</p>
        </div>
        <div className="sheet relative aspect-video overflow-hidden">
          <video
            ref={ref}
            className="absolute inset-0 size-full bg-panel object-cover"
            preload="none"
            muted
            playsInline
            controls={started}
            aria-label={t.label}
            tabIndex={started ? 0 : -1}
            onPlay={() => setStarted(true)}
            onTimeUpdate={(e) => {
              if (e.currentTarget.currentTime > 0.1) setMoving(true);
            }}
            onError={() => setFailed(true)}
          >
            <source src={src} type="video/mp4" onError={() => setFailed(true)} />
            {captions ? <track kind="captions" src={captions} srcLang={captionsLang} label={t.label} /> : null}
          </video>
          {poster && near && !moving ? (
            // A frame of the film with the product in it. With reduced motion or data saver it is all that is seen until
            // someone presses play. Decorative next to the labelled button.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={poster} alt="" loading="lazy" decoding="async" className="pointer-events-none absolute inset-0 size-full object-cover" />
          ) : null}
          {started ? null : (
            <button
              type="button"
              onClick={play}
              className="group absolute inset-0 flex items-end justify-start p-3 focus-visible:outline-offset-[-4px] sm:p-4"
            >
              <span className="flex h-11 items-center gap-2 rounded-lg border border-line-strong bg-panel px-4 text-[15px] font-medium text-fg transition-colors duration-150 group-hover:bg-panel-2">
                <Play className="size-4" aria-hidden="true" />
                {t.play}
              </span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
