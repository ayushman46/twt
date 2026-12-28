"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Check } from "lucide-react";
import { buttonClasses } from "@/components/ui/button-link";
import { mailHref, type SendCopy } from "@/lib/send";

/**
 * Phones can't run the extension, so the primary action there is to send the
 * install link to a computer: the phone's own share sheet, or an email when
 * there is none (or no JavaScript). The sheet has email too, so that is not a button of its own. Hidden on computers, where installing works.
 */
export function SendLink({ t, url, note }: { t: SendCopy; url: string; note: ReactNode }) {
  const [copied, setCopied] = useState(false);
  /** Copying was refused, or this browser has none: the address is shown instead, to copy by hand. */
  const [failed, setFailed] = useState(false);
  const mail = mailHref(t.subject, t.shareText, url);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(id);
  }, [copied]);

  return (
    <div className="phone-only max-w-xl">
      {/* Side by side; on the narrowest phones one above the other. */}
      <div className="flex flex-wrap gap-2">
        <a
          href={mail}
          onClick={(e) => {
            if (typeof navigator.share !== "function") return;
            e.preventDefault();
            // Rejects when the visitor closes the sheet: nothing to do.
            navigator.share({ title: t.subject, text: t.shareText, url }).catch(() => undefined);
          }}
          className={buttonClasses({ size: "lg", className: "grow px-3" })}
        >
          {t.cta}
        </a>
        <button
          type="button"
          onClick={() => {
            // Clipboard access can be refused, or missing: the address is then shown to copy by hand.
            const written = navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject(new Error("no clipboard"));
            written.then(
              () => {
                setCopied(true);
                setFailed(false);
              },
              () => setFailed(true),
            );
          }}
          className={buttonClasses({ variant: "secondary", size: "lg", className: "grow px-3" })}
        >
          {copied ? <Check aria-hidden="true" className="text-good" /> : null}
          {copied ? t.copied : t.copy}
        </button>
      </div>
      {failed ? (
        <p data-copy-failed="" className="mt-3 text-[14.5px] leading-relaxed text-fg-2">
          {t.copyFailed} <span className="block select-all break-all font-medium text-fg">{url}</span>
        </p>
      ) : null}
      <p className="mt-3 text-pretty text-[13.5px] leading-relaxed text-muted">{note}</p>
      <span className="sr-only" aria-live="polite">
        {copied ? t.copied : failed ? t.copyFailed : ""}
      </span>
    </div>
  );
}
