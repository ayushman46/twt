"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import clsx from "clsx";
import { Menu, X } from "lucide-react";
import { ButtonLink } from "@/components/ui/button-link";
import { LOCALE_META, LOCALES, switchLocaleHref, type Locale } from "@/lib/i18n/config";
import type { HeaderCopy } from "@/lib/i18n/types";
import { Wordmark } from "./logo";

/**
 * English ↔ हिन्दी switch. Each language has its own root layout, so this is a
 * plain link (a full page load) rather than a client-side navigation.
 */
function LanguageSwitch({ locale, label, compact = false }: { locale: Locale; label: string; compact?: boolean }) {
  const pathname = usePathname() ?? "/";
  if (compact) {
    const other: Locale = locale === "en" ? "hi" : "en";
    const meta = LOCALE_META[other];
    return (
      <a
        href={switchLocaleHref(pathname, other)}
        hrefLang={meta.htmlLang}
        lang={meta.htmlLang}
        className="inline-flex h-11 items-center rounded-lg px-3 text-[15px] font-medium text-fg-2 transition-colors duration-150 hover:bg-panel-2 hover:text-fg"
      >
        <span className="sr-only">{label}: </span>
        {meta.native}
      </a>
    );
  }
  return (
    <div role="group" aria-label={label} className="flex h-8 items-center text-[13px]">
      {LOCALES.map((l) => {
        const meta = LOCALE_META[l];
        const active = l === locale;
        return (
          <a
            key={l}
            href={switchLocaleHref(pathname, l)}
            hrefLang={meta.htmlLang}
            lang={meta.htmlLang}
            aria-current={active ? "true" : undefined}
            className={clsx(
              "flex h-full items-center rounded-md px-2 transition-colors duration-150",
              active ? "font-medium text-fg" : "text-muted hover:text-fg",
            )}
          >
            {meta.native}
          </a>
        );
      })}
    </div>
  );
}

export function SiteHeader({
  locale,
  t,
  chromeHref,
  chromeZip,
}: {
  locale: Locale;
  t: HeaderCopy;
  chromeHref: string;
  /** The file itself, while there is no store listing. */
  chromeZip: string | null;
}) {
  const pathname = usePathname();
  // “Download for Chrome” leads to the install guide. On the guide itself there is nowhere left to go: it downloads.
  const download = chromeZip !== null && pathname === t.installGuide.href;
  const [scrolled, setScrolled] = useState(false);
  // One ink button per screen: the header's stays quiet while the page's own install button is in view.
  const [quiet, setQuiet] = useState(true);
  const [open, setOpen] = useState(false);
  const [lastPathname, setLastPathname] = useState(pathname);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const home = locale === "en" ? "/" : "/hi";

  // Close the mobile menu after navigating to another page.
  if (pathname !== lastPathname) {
    setLastPathname(pathname);
    setOpen(false);
  }

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const visible = new Set<Element>();
    const observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target);
        else visible.delete(e.target);
      }
      setQuiet(visible.size > 0);
    });
    document.querySelectorAll("[data-primary-cta]").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Focus inside the menu would be lost when it hides: hand it back to the toggle.
      if (document.getElementById("mobile-nav")?.contains(document.activeElement)) toggleRef.current?.focus();
      setOpen(false);
    };
    const onResize = () => {
      if (window.matchMedia("(min-width: 768px)").matches) setOpen(false);
    };
    // Tabbing past the last menu item would move focus to page content hidden under the
    // open menu (it covers most of the screen at 200% zoom): close the menu instead.
    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as Node | null;
      if (!target || target === document.body) return;
      if (document.getElementById("mobile-nav")?.contains(target) || toggleRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [open]);

  const solid = scrolled || open;

  return (
    <header
      className={clsx(
        "sticky top-0 z-50 border-b bg-bg transition-[border-color] duration-200",
        solid ? "border-line" : "border-transparent",
      )}
    >
      <div className="container-page flex h-14 items-center justify-between gap-3">
        <div className="flex items-center gap-8">
          <Link href={home} aria-label={t.homeAria} className="-m-1 flex min-h-11 items-center rounded-md p-1">
            <Wordmark />
          </Link>
          <nav aria-label={t.mainNav} className="hidden md:block">
            <ul className="flex items-center gap-1">
              {t.nav.map((link) => (
                // Tablets have room for four links: the steps are also on the install page.
                <li key={link.href} className={link.href.endsWith("#how") ? "hidden lg:block" : undefined}>
                  <Link
                    href={link.href}
                    className="inline-flex h-8 items-center whitespace-nowrap rounded-md px-2.5 text-[13.5px] text-muted transition-colors duration-150 hover:text-fg"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
              <li className="hidden lg:block">
                <Link
                  href={t.installGuide.href}
                  aria-current={pathname === t.installGuide.href ? "page" : undefined}
                  className="inline-flex h-8 items-center whitespace-nowrap rounded-md px-2.5 text-[13.5px] text-muted transition-colors duration-150 hover:text-fg aria-[current=page]:text-fg"
                >
                  {t.installGuide.label}
                </Link>
              </li>
            </ul>
          </nav>
        </div>

        <div className="flex items-center gap-1 md:gap-3">
          <div className="hidden md:block">
            <LanguageSwitch locale={locale} label={t.language} />
          </div>
          <div className="md:hidden">
            <LanguageSwitch locale={locale} label={t.language} compact />
          </div>
          {/* Phones can't install extensions, and a narrow window has no room next to the menu, which links to the guide. */}
          <div className="desk-only max-md:hidden">
            <ButtonLink href={download ? chromeZip : chromeHref} download={download || undefined} size="sm" variant={quiet ? "secondary" : "primary"}>
              {download ? t.download : t.cta}
            </ButtonLink>
          </div>
          <button
            ref={toggleRef}
            type="button"
            className="inline-flex size-11 -mr-2.5 items-center justify-center rounded-lg text-fg-2 transition-colors duration-150 hover:bg-panel-2 hover:text-fg md:hidden"
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? t.closeMenu : t.openMenu}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X className="size-[18px]" aria-hidden="true" /> : <Menu className="size-[18px]" aria-hidden="true" />}
          </button>
        </div>
      </div>

      <div id="mobile-nav" hidden={!open} className="max-h-[calc(100dvh-3.5rem)] overflow-y-auto overscroll-contain border-t border-line bg-bg md:hidden">
        <nav aria-label={t.mobileNav} className="container-page py-3">
          <ul className="flex flex-col">
            {[...t.nav, t.installGuide].map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={() => setOpen(false)}
                  aria-current={pathname === link.href ? "page" : undefined}
                  className="flex min-h-12 items-center rounded-lg px-2 text-[17px] text-fg-2 transition-colors duration-150 hover:bg-panel-2 hover:text-fg aria-[current=page]:bg-panel-2 aria-[current=page]:text-fg"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
