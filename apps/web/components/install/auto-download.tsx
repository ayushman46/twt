"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";

/**
 * "Download for Chrome" on the other pages leads to /install?start=chrome#chrome:
 * one click starts the download and shows the steps. Only for a click on this
 * site: a link from somewhere else must not put a file on anyone's computer, so
 * it just shows the button. `start` leaves the address right away, so reloading
 * or going back doesn't download again.
 */

/** Whether the address this document was opened at is still to be judged. After that, any `start` is a click on this site. */
let opening = true;

function askedFor(): boolean {
  const url = new URL(window.location.href);
  if (url.searchParams.get("start") !== "chrome") return false;
  url.searchParams.delete("start");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  const first = opening;
  opening = false;
  const device = document.documentElement.dataset.device;
  if (device !== "chrome" && device !== "edge") return false;
  const [opened] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  // Opened at another address: this is a click inside the site.
  if (!first || !opened || !new URL(opened.name).searchParams.has("start")) return true;
  return opened.type === "navigate" && document.referrer.startsWith(`${window.location.origin}/`);
}

export function AutoDownload({ file, t, children }: { file: string; t: { started: string; missed: string; again: string }; children: ReactNode }) {
  const [started, setStarted] = useState(false);

  useEffect(() => {
    // After the router has taken over the address (its effects run after this one).
    const id = setTimeout(() => {
      if (!askedFor()) return;
      const link = document.createElement("a");
      link.href = file;
      link.download = "";
      link.click();
      setStarted(true);
    }, 0);
    return () => clearTimeout(id);
  }, [file]);

  return (
    <div data-primary-cta="">
      <div role="status">
        {started ? (
          <p className="flex gap-2 text-[15px] leading-relaxed text-fg">
            <Check className="mt-1 size-4 shrink-0 text-good" aria-hidden="true" />
            <span>
              <strong className="font-medium">{t.started}</strong> {t.missed}{" "}
              <a href={file} download className="link-inline">
                {t.again}
              </a>
            </span>
          </p>
        ) : null}
      </div>
      {started ? null : children}
    </div>
  );
}
