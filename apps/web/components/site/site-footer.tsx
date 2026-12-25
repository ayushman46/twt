import Link from "next/link";
import type { Dictionary } from "@/lib/i18n/types";
import type { Locale } from "@/lib/i18n/config";
import { SUPPORT_EMAIL } from "@/lib/site";
import { Wordmark } from "./logo";

const linkClass = "inline-flex min-h-11 items-center text-[14px] sm:min-h-6 text-muted transition-colors duration-150 hover:text-fg";

export function SiteFooter({ locale, t, homeAria }: { locale: Locale; t: Dictionary["footer"]; homeAria: string }) {
  return (
    <footer>
      <div className="container-page grid grid-cols-2 gap-x-6 gap-y-8 pb-10 pt-12 md:grid-cols-[minmax(0,1.6fr)_repeat(3,minmax(0,1fr))] md:gap-8">
        <div className="col-span-2 flex max-w-xs flex-col gap-3 md:col-span-1">
          <Link href={locale === "en" ? "/" : "/hi"} aria-label={homeAria} className="-m-1 flex min-h-11 w-fit items-center rounded-md p-1">
            <Wordmark />
          </Link>
          <p className="text-[13.5px] leading-relaxed text-muted">{t.tagline}</p>
          {/* Who makes this and how to write to them privately: shown once lib/site.ts has the owner's real details. */}
          {t.publisher || SUPPORT_EMAIL ? (
            <p className="text-[13px] leading-relaxed text-muted" data-maker="">
              {t.publisher}
              {t.publisher && SUPPORT_EMAIL ? " · " : null}
              {SUPPORT_EMAIL ? (
                <a href={`mailto:${SUPPORT_EMAIL}`} className="link-inline">
                  {SUPPORT_EMAIL}
                </a>
              ) : null}
            </p>
          ) : null}
        </div>
        {t.columns.map((col) => (
          <nav key={col.title} aria-label={col.title}>
            <h2 className="text-[13px] font-medium text-fg">{col.title}</h2>
            <ul className="mt-1 flex flex-col sm:mt-3 sm:gap-1.5">
              {col.links.map((link) => (
                <li key={link.href}>
                  {/^https?:/.test(link.href) || link.hrefLang ? (
                    // Other-language pages live under a different root layout: use a plain link.
                    <a href={link.href} hrefLang={link.hrefLang} lang={link.hrefLang} className={linkClass}>
                      {link.label}
                    </a>
                  ) : (
                    <Link href={link.href} className={linkClass}>
                      {link.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="container-page">
        <div className="flex flex-col gap-1.5 border-t border-line-strong py-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>{t.rights}</p>
          <p>{t.disclaimer}</p>
        </div>
      </div>
    </footer>
  );
}
