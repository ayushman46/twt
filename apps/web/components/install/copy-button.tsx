"use client";

import { useEffect, useState } from "react";
import clsx from "clsx";
import { Check, Copy } from "lucide-react";

export type CopyLabels = { lang: string; copy: string; copied: string; announce: string };
const EN_LABELS: CopyLabels = { lang: "en", copy: "Copy", copied: "Copied", announce: "Copied to clipboard" };

/** Inline code snippet with a copy-to-clipboard button (browsers block links to chrome:// and about: pages). */
export function CopyCode({
  value,
  className,
  labels = EN_LABELS,
  name,
}: {
  value: string;
  className?: string;
  /** Button and announcement wording in the page's language. */
  labels?: CopyLabels;
  /** What the button copies, for its accessible name (default: the value itself). */
  name?: string;
}) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(t);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard access can be denied; the value is still selectable.
    }
  }

  return (
    <span
      lang={labels.lang}
      className={clsx(
        "inline-flex max-w-full items-center gap-1 rounded-lg border border-line bg-inset py-0.5 pl-3 pr-0.5 align-middle font-mono text-[13px] text-fg",
        className,
      )}
    >
      <code lang="en" className="min-w-0 select-all break-all">{value}</code>
      <button
        type="button"
        onClick={copy}
        className="inline-flex size-11 sm:size-9 shrink-0 items-center justify-center rounded-md text-muted transition-colors duration-150 hover:bg-panel-2 hover:text-fg active:scale-95"
        aria-label={`${copied ? labels.copied : labels.copy} ${name ?? value}`}
      >
        {copied ? <Check className="size-3.5 text-good" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
      </button>
      <span className="sr-only" aria-live="polite">
        {copied ? labels.announce : ""}
      </span>
    </span>
  );
}
