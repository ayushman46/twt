import type { Dictionary } from "./i18n/types";
import { storeLive } from "./site";

/**
 * Labels for install buttons. With a store listing live they say "Add to
 * Chrome"; until then they are what actually happens: a download, with a
 * "Manual install · 2 minutes" note next to them.
 */
export function installLabels(dict: Dictionary) {
  const { store, manual } = dict.installCta;
  const chrome = storeLive("chrome");
  const firefox = storeLive("firefox");
  return {
    chrome: chrome ? store.chrome : manual.chrome,
    chromeLong: chrome ? store.chromeLong : manual.chrome,
    chromeShort: chrome ? store.chrome : manual.chromeShort,
    firefox: firefox ? store.firefox : manual.firefox,
    /** Shown under the buttons while either browser still needs a manual install. */
    note: chrome && firefox ? null : manual.note,
  };
}
