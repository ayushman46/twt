import Link from "next/link";
import { ButtonLink } from "@/components/ui/button-link";
import { localePath } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/types";
import { installLabels } from "@/lib/install-cta";
import { sendCopy } from "@/lib/send";
import { installHref, SITE_URL } from "@/lib/site";
import { BrowserNotice } from "@/components/site/browser-notice";
import { SyncStatus } from "@/components/site/sync-status";
import { SendLink } from "./send-link";

/**
 * The page's primary action (top and bottom). On a computer: the download (it
 * starts as the guide opens), with what it involves. On a phone: send the link
 * to a computer. `data-primary-cta` lets the header keep its own install button
 * quiet while this one is on screen. `sendNote` replaces the words under the phone buttons.
 * `full`: with what to know before deciding. Once on a page; the second button doesn't repeat it.
 */
export function InstallCta({ dict, sendNote, full = false }: { dict: Dictionary; sendNote?: string; full?: boolean }) {
  const cta = installLabels(dict);
  const guide = localePath(dict.locale, "/install");
  const small = "text-[13.5px] leading-relaxed text-muted";
  return (
    <div data-primary-cta="">
      <SendLink
        t={sendCopy(dict.send)}
        url={`${SITE_URL}${guide}`}
        note={
          <>
            {sendNote ?? dict.send.text}{" "}
            <Link href={guide} className="link-inline whitespace-nowrap">
              {dict.send.onComputer}
            </Link>
            {full && cta.note ? <span className="mt-1.5 block">{dict.send.byHand}</span> : null}
          </>
        }
      />
      <div className="desk-only">
        <BrowserNotice t={dict.browser} className="mb-4" />
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
          <ButtonLink href={installHref("chrome", dict.locale)} size="lg">
            {cta.chromeLong}
          </ButtonLink>
          {cta.note ? <span className={`max-w-xs text-pretty ${small}`}>{cta.note}</span> : null}
        </div>
        {full ? (
          <p className={`mt-3 ${small}`}>
            <span className="off-edge">{dict.hero.otherBrowsers}</span>
            <span className="on-edge">{dict.hero.otherBrowsersEdge}</span>{" "}
            <a href={installHref("firefox", dict.locale)} className="link-inline">
              {dict.hero.firefox}
            </a>
          </p>
        ) : null}
      </div>
      {full ? <SyncStatus t={dict.syncStatus} className="mt-3" /> : null}
    </div>
  );
}
