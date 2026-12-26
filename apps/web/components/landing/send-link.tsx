"use client";

import { useEffect, useState } from "react";
import { Check, Link2, Mail } from "lucide-react";
import { buttonClasses } from "@/components/ui/button-link";
import type { Dictionary } from "@/lib/i18n/types";
import { mailHref } from "@/lib/send";

/**
 * Phones can't run the extension, so the primary action there is to send the
 * install link to a computer: the phone's own share sheet, or an email when
 * there is none (or no JavaScript). Hidden on computers, where installing works.
 */
export function SendLink({ t, url, note = t.text }: { t: Dictionary["send"]; url: string; note?: string }) {
  const [copied, setCopied] = useState(false);
  const mail = mailHref(t.subject, t.shareText, url);

  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(id);
  }, [copied]);

  return (
    <div className="phone-only max-w-xl">
      <a
        href={mail}
        onClick={(e) => {
          if (typeof navigator.share !== "function") return;
          e.preventDefault();
          // Rejects when the visitor closes the sheet: nothing to do.
          navigator.share({ title: t.subject, text: t.shareText, url }).catch(() => undefined);
        }}
        className={buttonClasses({ size: "lg", className: "w-full" })}
      >
        {t.cta}
      </a>
      <div className="mt-2 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            // Clipboard access can be refused; the two links still work.
            navigator.clipboard?.writeText(url).then(
              () => setCopied(true),
              () => undefined,
            );
          }}
          className={buttonClasses({ variant: "secondary" })}
        >
          {copied ? <Check aria-hidden="true" className="text-good" /> : <Link2 aria-hidden="true" className="text-muted" />}
          {copied ? t.copied : t.copy}
        </button>
        <a href={mail} className={buttonClasses({ variant: "secondary" })}>
          <Mail aria-hidden="true" className="text-muted" />
          {t.email}
        </a>
      </div>
      <p className="mt-3 text-pretty text-[13.5px] leading-relaxed text-muted">{note}</p>
      <span className="sr-only" aria-live="polite">
        {copied ? t.copied : ""}
      </span>
    </div>
  );
}
