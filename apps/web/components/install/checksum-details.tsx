"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * The folded checksum in step 1. A link to it (“Verify your download” on the
 * home page) opens it, so nobody lands on a closed row. This runs on mount,
 * which covers a direct load and a click-through from another page alike.
 */
export function ChecksumDetails({ id, summary, children }: { id: string; summary: ReactNode; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (details.current && window.location.hash === `#${id}`) details.current.open = true;
  }, [id]);

  return (
    <div id={id}>
      <details ref={details} className="group">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-md text-[13.5px] text-muted transition-colors duration-150 hover:text-fg sm:min-h-6 [&::-webkit-details-marker]:hidden">
          {summary}
        </summary>
        {children}
      </details>
    </div>
  );
}
