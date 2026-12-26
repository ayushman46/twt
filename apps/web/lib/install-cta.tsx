import type { ReactNode } from "react";
import type { Dictionary } from "./i18n/types";
import { storeLive } from "./site";

/**
 * The words for the visitor's browser. All of them are in the page and CSS
 * shows one (`data-device`, set by lib/head-script.ts before the first paint):
 * Chrome and Edge get the download with one click, so the button says so.
 * Elsewhere, or without JavaScript, it leads to the guide.
 */
export function ManualLabel({ chrome, edge, guide }: { chrome: string; edge: string; guide: string }) {
  return (
    <>
      <span className="on-chrome">{chrome}</span>
      <span className="on-edge">{edge}</span>
      <span className="off-chromium">{guide}</span>
    </>
  );
}

/** For buttons that are the download itself, in any browser. */
export function DownloadLabel({ chrome, edge }: { chrome: string; edge: string }) {
  return (
    <>
      <span className="off-edge">{chrome}</span>
      <span className="on-edge">{edge}</span>
    </>
  );
}

/**
 * Labels for install buttons. With a store listing live they say "Add to
 * Chrome"; until then they are what actually happens: a download, with a
 * note next to them that it is installed by hand.
 */
export function installLabels(dict: Dictionary): Record<"chrome" | "chromeLong" | "chromeShort", ReactNode> & { note: string | null } {
  const { store, manual } = dict.installCta;
  const live = storeLive("chrome");
  const label = <ManualLabel chrome={manual.chrome} edge={manual.edge} guide={manual.guide} />;
  return {
    chrome: live ? store.chrome : label,
    chromeLong: live ? store.chromeLong : label,
    chromeShort: live ? store.chrome : <ManualLabel chrome={manual.chromeShort} edge={manual.edgeShort} guide={manual.guide} />,
    /** Shown under the buttons while either browser still needs a manual install. */
    note: live && storeLive("firefox") ? null : manual.note,
  };
}
