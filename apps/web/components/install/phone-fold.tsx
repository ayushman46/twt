"use client";

import { useEffect, useRef, type ReactNode } from "react";
import clsx from "clsx";
import { ChevronRight } from "lucide-react";

/**
 * Steps that can only be done on a computer: folded on phones, always open
 * elsewhere, in a narrow window too (`.fold` in app/globals.css, from the first
 * paint). A browser that can't do that in CSS has them opened here.
 * `inSheet`: the line is a row of the sheet it is in, not a button of its own.
 */
export function PhoneFold({ label, inSheet = false, children }: { label: string; inSheet?: boolean; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const reveal = () => {
      const el = details.current;
      const target = window.location.hash && document.getElementById(window.location.hash.slice(1));
      if (!el || !target || !el.contains(target) || el.open) return;
      el.open = true;
      target.scrollIntoView();
    };
    // The same rule as in globals.css: the device when it is known, else the width.
    const { device } = document.documentElement.dataset;
    const computer = device ? device !== "phone" : window.matchMedia("(min-width: 768px)").matches;
    if (computer && !CSS.supports("selector(::details-content)") && details.current) details.current.open = true;
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => window.removeEventListener("hashchange", reveal);
  }, []);

  return (
    <details ref={details} className={clsx("fold group/fold", inSheet && "mt-0!")}>
      <summary
        className={clsx(
          "flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 text-[15px] font-medium text-fg [&::-webkit-details-marker]:hidden",
          inSheet ? "border-t border-line px-5 -outline-offset-2" : "rounded-lg border border-line-strong bg-panel px-4",
        )}
      >
        {label}
        <ChevronRight className="size-4 shrink-0 text-muted transition-transform duration-150 group-open/fold:rotate-90" aria-hidden="true" />
      </summary>
      {children}
    </details>
  );
}
