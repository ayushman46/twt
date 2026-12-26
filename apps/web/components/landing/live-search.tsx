"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";
import { Search, X } from "lucide-react";
import { buttonClasses } from "@/components/ui/button-link";
import type { DemoCopy } from "@/lib/i18n/types";
import { fold, markWords, type DemoPost, type Term } from "./demo/mark";

/*
 * twtdash's search, running on its own sample posts. The server runs the first
 * query and renders its results, so the page is complete without JavaScript and
 * nothing moves when it loads. The posts and the search follow once the page is
 * done (or at the first touch of the box), so they never hold it up.
 *
 * The sheet has a fixed height: results change, the page around them does not.
 * Longer lists scroll inside it; on phones, where that would trap the thumb,
 * three posts show and a button opens the rest. The phone's minimum height is
 * three posts, the first with a picture, which grows with the screen.
 */

/** Posts a phone shows before "Show all". */
const FEW = 3;

function Marked({ text, terms }: { text: string; terms: Term[] }) {
  return markWords(text, terms).map((run, i) => (run.hit ? <mark key={i}>{run.text}</mark> : run.text));
}

/** Matched words that aren't what was typed ("learn" for "padhai"): shows why a post is there. */
function otherWords(texts: string[], terms: Term[]): string[] {
  const out: string[] = [];
  for (const text of texts) {
    for (const run of markWords(text, terms)) {
      const word = run.text.toLowerCase();
      if (!run.hit || out.length === 3) continue;
      if (terms.some((t) => word.includes(t.text)) || out.some((w) => word.startsWith(w) || w.startsWith(word))) continue;
      out.push(word);
    }
  }
  return out;
}

/** "Grace Park" → "GP", like the avatars in the app. */
const initials = (name: string) =>
  name
    .split(" ")
    .slice(0, 2)
    .map((w) => [...w][0])
    .join("");

/** Room for the sentence and the buttons under it, whatever is pasted into the box. */
function shorten(query: string): string {
  const letters = [...query.trim()];
  return letters.length > 60 ? `${letters.slice(0, 60).join("").trimEnd()}…` : letters.join("");
}

type Engine = { posts: DemoPost[]; search: (query: string) => { posts: DemoPost[]; terms: Term[]; partial?: boolean } };

async function loadEngine(names: Record<string, string>): Promise<Engine> {
  const [{ DEMO_POSTS }, { indexPosts, search }] = await Promise.all([import("./demo/posts"), import("./demo/search")]);
  const index = indexPosts(DEMO_POSTS, names);
  return { posts: DEMO_POSTS, search: (query) => search(DEMO_POSTS, index, query) };
}

export function LiveSearch({
  t,
  categories,
  total,
  first,
}: {
  t: DemoCopy;
  /** With the number of sample posts in each. */
  categories: Array<{ id: string; name: string; count: number }>;
  total: number;
  /** What the first query finds. */
  first: { posts: DemoPost[]; terms: Term[] };
}) {
  const [query, setQuery] = useState(t.initial);
  const [category, setCategory] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const [all, setAll] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** The button that was pressed goes away with the empty state: carry on from the posts it finds. */
  const toList = useRef(false);

  const names = useMemo(() => Object.fromEntries(categories.map((c) => [c.id, c.name])), [categories]);
  const [engine, setEngine] = useState<Engine | "failed" | null>(null);
  const asked = useRef(false);
  const load = useCallback(() => {
    if (asked.current) return;
    asked.current = true;
    loadEngine(names).then(setEngine, () => {
      asked.current = false;
      setEngine("failed");
    });
  }, [names]);
  useEffect(() => {
    if (document.readyState === "complete") return load();
    window.addEventListener("load", load, { once: true });
    return () => window.removeEventListener("load", load);
  }, [load]);

  const found = useMemo(() => {
    if (!live || !engine) return { ...first, partial: false };
    if (engine === "failed") return { posts: [], terms: [], partial: false };
    return category ? { posts: engine.posts.filter((p) => p.category === category), terms: [], partial: false } : engine.search(query);
  }, [live, engine, category, query, first]);
  const { terms, partial, posts: results } = found;
  /** Typed before the posts have arrived: what is shown isn't the answer yet. */
  const waiting = live && !engine;
  const failed = live && engine === "failed";
  const others = useMemo(() => otherWords(results.flatMap((p) => [p.text, p.title ?? ""]), terms), [results, terms]);

  useEffect(() => {
    if (!toList.current) return;
    toList.current = false;
    list.current?.focus({ preventScroll: true });
  }, [results]);

  const show = (value: string, id: string | null) => {
    load();
    setLive(true);
    setAll(false);
    setQuery(value);
    setCategory(id);
    list.current?.scrollTo(0, 0);
  };
  const type = (value: string) => show(value, null);
  const pick = (id: string | null) => show("", id);

  const count = t.count.replace("{n}", String(results.length)).replace("{total}", String(total));
  const typed = fold(query).trim();
  const meaning = results.length && Object.hasOwn(t.meanings, typed) ? t.meanings[typed] : undefined;
  const also = meaning ? t.means.replace("{word}", typed).replace("{meaning}", meaning) : others.length ? t.also.replace("{words}", others.map((w) => `“${w}”`).join(", ")) : "";

  return (
    <div className="demo lg:grid lg:grid-cols-[196px_minmax(0,1fr)] lg:gap-3" data-live={live || undefined}>
      {/* The app's sidebar, lying straight on the page. */}
      <div role="group" aria-label={t.categories} className="needs-js hidden pt-1 lg:block">
        {[{ id: null, name: t.all, count: total }, ...categories].map((c) => {
          const active = category === c.id && (c.id !== null || !query);
          return (
            <button
              key={c.id ?? "all"}
              type="button"
              aria-pressed={active}
              onClick={() => pick(c.id)}
              className={clsx(
                "flex h-[30px] w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left text-[13px] transition-colors duration-150",
                active ? "bg-panel-3 font-medium text-fg" : "text-fg-2 hover:bg-panel-3",
              )}
            >
              <span className="truncate">{c.name}</span>
              <span className="tabular-nums text-muted">{c.count}</span>
            </button>
          );
        })}
      </div>

      <div className="sheet flex flex-col overflow-hidden max-sm:min-h-[calc(714px+52.4vw)] sm:h-[650px] lg:h-[548px]">
        <form role="search" onSubmit={(e) => e.preventDefault()} className="relative shrink-0 border-b border-line">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted sm:left-5" aria-hidden="true" />
          <input
            ref={input}
            type="search"
            value={query}
            onChange={(e) => type(e.target.value)}
            onFocus={(e) => {
              load();
              if (!live) e.target.select();
            }}
            aria-label={t.label}
            placeholder={t.placeholder.replace("{total}", String(total))}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
            className="h-16 w-full rounded-t-xl bg-transparent pl-12 pr-14 text-[19px] font-medium text-fg placeholder:font-normal placeholder:text-muted focus-visible:outline-offset-[-3px] sm:pl-14 sm:text-[21px]"
          />
          <button
            type="button"
            aria-label={t.clear}
            hidden={!query}
            onClick={() => {
              type("");
              input.current?.focus();
            }}
            className="needs-js absolute right-2.5 top-1/2 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-lg text-muted transition-colors duration-150 hover:bg-panel-2 hover:text-fg"
          >
            <X className="size-[18px]" aria-hidden="true" />
          </button>
        </form>

        <div className="flex shrink-0 flex-col gap-x-6 px-4 pt-2 sm:flex-row sm:items-center sm:justify-between sm:px-5 sm:pt-3">
          <p role="status" className="order-2 min-h-5 truncate text-[13px] leading-5 text-muted sm:order-none">
            {failed || waiting ? null : count}
            {also && !failed && !waiting ? <span className="text-fg-2"> · {also}</span> : null}
          </p>
          <div className={clsx("needs-js -mx-4 flex items-center overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:shrink-0 sm:px-0", !results.length && "invisible")}>
            <span className="shrink-0 pr-1 text-[13px] text-muted">{t.tryLabel}</span>
            {t.suggestions.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => type(s)}
                className="h-11 shrink-0 rounded-lg px-2.5 text-[13.5px] font-medium text-fg-2 underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:bg-panel-2 hover:text-fg sm:h-8 sm:px-2"
              >
                {s}
              </button>
            ))}
          </div>
        </div>

        {/* Always there, so that a screen reader hears the sentence when it appears. */}
        <div role="status" className="shrink-0 px-4 sm:px-5">
          {failed ? <p className="sr-only">{t.failed}</p> : partial ? <p className="pt-1 text-[13px] leading-5 text-fg-2">{t.partial}</p> : null}
        </div>

        {failed ? (
          <div className="flex flex-1 flex-col px-6 pb-16 max-sm:pt-8 sm:justify-center sm:px-12">
            {/* Read out by the status above. */}
            <p aria-hidden="true" className="max-w-lg text-balance text-[21px] font-medium leading-snug text-fg">
              {t.failed}
            </p>
          </div>
        ) : results.length ? (
          <div ref={list} tabIndex={0} role="region" aria-label={count} aria-busy={waiting || undefined} className="mt-3 min-h-0 flex-1 overflow-hidden transition-opacity duration-150 focus-visible:outline-offset-[-3px] aria-busy:opacity-50 sm:overflow-y-auto">
            <ul className="columns-1 gap-3 px-3 pb-3 sm:columns-2 sm:px-4 xl:columns-3">
              {results.map((p, i) => {
                const short = p.text.length < 90;
                const tags = terms.length ? p.tags.filter((tag) => markWords(tag, terms).some((run) => run.hit)) : [];
                return (
                  <li key={p.id} className={clsx("mb-3 break-inside-avoid rounded-xl bg-tile p-4 max-sm:flex max-sm:flex-col", all || "max-sm:nth-[n+4]:hidden")}>
                    {p.image ? (
                      // Bleeds to the tile's edges, cropped like a picture in the app. The box is sized before the file arrives.
                      // On phones it follows the words: the first screen then ends on the match, and doesn't wait for a picture (LCP).
                      <span
                        className={clsx(
                          "-mx-4 -mt-4 mb-3.5 block aspect-[1.91/1] overflow-hidden rounded-t-xl bg-panel-3 max-sm:order-1 max-sm:mb-0 max-sm:mt-3 max-sm:rounded-none",
                          // The three posts a phone shows have room for one picture: any search is then as tall as the next.
                          i > 0 && !all && "max-sm:hidden",
                        )}
                      >
                        {/* A 3 to 11 KB file at its only size: nothing for next/image to do. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`/media/demo/${p.image}.webp`}
                          alt=""
                          width={1200}
                          height={800}
                          // The first result's picture is in or near the first screen: fetched with the CSS, shown with the first paint.
                          loading={i < FEW ? undefined : "lazy"}
                          decoding={i === 0 ? "sync" : "async"}
                          fetchPriority={i === 0 ? "high" : undefined}
                          className="size-full object-cover"
                        />
                      </span>
                    ) : null}
                    <p
                      lang={p.lang}
                      className={clsx("whitespace-pre-line text-fg max-sm:line-clamp-3", short ? "text-[18px] font-medium leading-[26px] tracking-[-0.01em]" : "text-[15px] leading-[23px]")}
                    >
                      <Marked text={p.text} terms={terms} />
                    </p>
                    {p.title ? (
                      <p className="mt-2 truncate text-[13px] text-muted max-sm:order-2">
                        <Marked text={p.title} terms={terms} />
                      </p>
                    ) : null}
                    <p className="mt-3 flex items-center justify-between gap-3 text-[12.5px] text-muted max-sm:order-2">
                      <span className="flex min-w-0 items-center gap-2 text-fg-2">
                        <span aria-hidden="true" className="flex size-5 shrink-0 items-center justify-center rounded-full bg-panel-3 text-[8.5px] font-medium">
                          {initials(p.name)}
                        </span>
                        <span className="truncate">
                          <Marked text={p.name} terms={terms} />
                        </span>
                      </span>
                      <span className="shrink-0">
                        {tags.length ? <Marked text={`#${tags[0]} · `} terms={terms} /> : null}
                        <Marked text={names[p.category] ?? ""} terms={terms} />
                      </span>
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <div className="flex flex-1 flex-col px-6 pb-16 max-sm:pt-8 sm:justify-center sm:px-12">
            <p className="max-w-lg text-balance text-[21px] font-medium leading-snug text-fg [overflow-wrap:anywhere]">{t.none.replace("{query}", () => shorten(query))}</p>
            <p className="mt-2 text-[15px] text-muted">{t.noneHint.replace("{total}", String(total))}</p>
            <div className="mt-5 flex flex-wrap gap-2">
              {t.suggestions.slice(0, 3).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => {
                    toList.current = true;
                    type(s);
                  }}
                  className={buttonClasses({ variant: "secondary" })}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {!all && results.length > FEW ? (
          <button
            type="button"
            onClick={() => {
              setAll(true);
              // The button goes away: carry on from the posts, not from the top of the page.
              list.current?.focus({ preventScroll: true });
            }}
            className="needs-js h-12 shrink-0 border-t border-line text-[14px] font-medium text-fg transition-colors duration-150 hover:bg-panel-2 focus-visible:outline-offset-[-3px] sm:hidden"
          >
            {t.showAll.replace("{n}", String(results.length))}
          </button>
        ) : null}
      </div>
    </div>
  );
}
