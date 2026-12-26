import { Info } from "lucide-react";
import type { Dictionary } from "@/lib/i18n/types";
import { FIREFOX_ADDON_URL } from "@/lib/site";

/** For people whose browser can't keep twtdash. Shown by `data-device` on <html> (lib/head-script.ts), before the first paint. */
export function BrowserNotice({ t, className = "" }: { t: Dictionary["browser"]; className?: string }) {
  const notices = [["on-safari", t.safari], ...(FIREFOX_ADDON_URL ? [] : [["on-firefox", t.firefox]])] as const;
  return notices.map(([shown, text]) => (
    <p key={shown} data-browser-notice="" className={`${shown} flex max-w-xl gap-3 rounded-lg border border-line-strong bg-panel p-4 text-[14.5px] leading-relaxed text-fg ${className}`}>
      <Info className="mt-1 size-4 shrink-0 text-muted" aria-hidden="true" />
      <span>{text}</span>
    </p>
  ));
}
