import Link from "next/link";
import { ButtonLink } from "@/components/ui/button-link";
import { localePath } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/types";
import { installLabels } from "@/lib/install-cta";
import { installHref, SITE_URL } from "@/lib/site";
import { BrowserNotice } from "@/components/site/browser-notice";
import { SendLink } from "./send-link";

/**
 * The page's primary action (top and bottom). On a computer: the download (it
 * starts as the guide opens), with what it involves. On a phone: send the link
 * to a computer. `data-primary-cta` lets the header keep its own install button
 * quiet while this one is on screen.
 */
export function InstallCta({ dict }: { dict: Dictionary }) {
  const cta = installLabels(dict);
  const guide = localePath(dict.locale, "/install");
  const small = "text-[13.5px] leading-relaxed text-muted";
  return (
    <div data-primary-cta="">
      <SendLink t={dict.send} url={`${SITE_URL}${guide}`} />
      <p className="phone-only mt-1">
        <Link href={guide} className="link-inline inline-flex min-h-11 items-center text-[14px]">
          {dict.send.onComputer}
        </Link>
      </p>
      <div className="desk-only">
        <BrowserNotice t={dict.browser} className="mb-4" />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ButtonLink href={installHref("chrome", dict.locale)} size="lg">
            {cta.chromeLong}
          </ButtonLink>
          {cta.note ? <span className={small}>{cta.note}</span> : null}
        </div>
        <p className={`mt-3 ${small}`}>
          <span className="off-edge">{dict.hero.otherBrowsers}</span>
          <span className="on-edge">{dict.hero.otherBrowsersEdge}</span>{" "}
          <a href={installHref("firefox", dict.locale)} className="link-inline">
            {dict.hero.firefox}
          </a>
        </p>
      </div>
    </div>
  );
}
