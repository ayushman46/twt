import { BRAND } from "@twtdash/shared";
import type { Dictionary } from "@/lib/i18n/types";

/** What has and has not been shown about sync, said where people decide to download. The same words everywhere. */
export function SyncStatus({ t, className = "" }: { t: Dictionary["syncStatus"]; className?: string }) {
  return (
    <p data-sync-status="" className={`max-w-xl text-pretty text-[14.5px] leading-relaxed text-fg-2 ${className}`}>
      {t.text}{" "}
      <a href={`${BRAND.repoUrl}#what-has-been-tested`} className="link-inline whitespace-nowrap">
        {t.link}
      </a>
    </p>
  );
}
