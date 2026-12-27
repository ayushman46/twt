import Link from "next/link";
import { BRAND } from "@twtdash/shared";
import { PhoneFold } from "@/components/install/phone-fold";
import { h3Class, Section, SectionHeading } from "@/components/ui/section-heading";
import { localePath } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/types";
import { formatReleaseDate, RELEASE } from "@/lib/release";

type T = Dictionary["trust"];

const link = "link-inline inline-flex min-h-11 items-center text-[15px] md:min-h-6";

/** What happens to everybody; the rows after these need something to be turned on or used. tests/unit/site.test.mjs holds the texts to this. */
const ALWAYS = 3;

/** Four things to check, each with the place to check it. Lines, not cards. */
function Check({ t, locale }: { t: T["check"]; locale: Dictionary["locale"] }) {
  const items = [
    { ...t.source, href: BRAND.repoUrl },
    { ...t.permissions, href: localePath(locale, "/privacy#permissions") },
    { ...t.tests, href: `${BRAND.repoUrl}#what-has-been-tested` },
    { ...t.download, body: t.download.body.replace("{version}", RELEASE.version).replace("{date}", formatReleaseDate(locale)), href: localePath(locale, "/install#verify") },
  ];
  return (
    <div className="mt-10 sm:mt-14">
      <h3 className={h3Class}>{t.title}</h3>
      <ul className="mt-5 grid grid-cols-1 gap-x-12 md:grid-cols-2">
        {items.map((item) => (
          <li key={item.href} className="border-t border-line-strong py-4 md:py-5">
            {item.href.startsWith("/") ? (
              <Link href={item.href} className={link}>
                {item.link}
              </Link>
            ) : (
              <a href={item.href} className={link}>
                {item.link}
              </a>
            )}
            <p className="max-w-lg text-pretty text-[15px] leading-relaxed text-fg-2 md:mt-1">{item.body}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Two tables that must line up take their columns from here, not from their words. */
const Columns = () => (
  <colgroup>
    <col className="w-[30%]" />
    <col />
    <col className="w-[27%]" />
  </colgroup>
);

function Rows({ rows, where }: { rows: T["leaves"]["rows"]; where: string }) {
  return (
    <tbody className="block md:table-row-group">
      {rows.map((row) => (
        <tr key={row.when} className="block border-t border-line px-5 py-5 md:table-row md:p-0">
          <th scope="row" className="block text-pretty align-top font-medium leading-relaxed text-fg md:table-cell md:px-8 md:py-5">
            {row.when}
          </th>
          <td className="mt-1.5 block text-pretty align-top leading-relaxed text-fg-2 md:mt-0 md:table-cell md:px-8 md:py-5">{row.what}</td>
          <td className="mt-1.5 block text-pretty align-top leading-relaxed text-muted md:mt-0 md:table-cell md:px-8 md:py-5">
            <span className="md:hidden">{where}: </span>
            {row.where}
          </td>
        </tr>
      ))}
    </tbody>
  );
}

/**
 * Privacy as a table a visitor can check, not a promise: everything the
 * extension ever sends, when, and to whom. Then where to check it. The source
 * is public to read, not to reuse (LICENSE): never call it open source.
 */
export function PrivacySection({ t, locale }: { t: T; locale: Dictionary["locale"] }) {
  const { title, caption, columns, rows, more } = t.leaves;
  const table = "block w-full text-left text-[15px] md:table md:table-fixed";
  return (
    <Section id="privacy" labelledBy="privacy-title">
      <SectionHeading
        id="privacy-title"
        title={t.title}
        description={
          <>
            {t.description}{" "}
            <Link href={localePath(locale, "/privacy")} className="link-inline whitespace-nowrap">
              {t.check.privacy}
            </Link>
          </>
        }
      />

      <div className="sheet mt-10 sm:mt-14">
        <table className={table}>
          <caption className="block px-5 pb-4 pt-6 text-left md:table-caption md:px-8 md:pt-7">
            {/* The heading above says it already: this is for someone who comes to the table by itself. */}
            <span className="sr-only">{title}. </span>
            <span className="block text-pretty text-fg-2">{caption}</span>
          </caption>
          <Columns />
          <thead className="sr-only md:not-sr-only md:table-header-group">
            <tr>
              {columns.map((column) => (
                <th key={column} scope="col" className="px-8 pb-2.5 pt-1 text-[13px] font-normal text-muted">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <Rows rows={rows.slice(0, ALWAYS)} where={columns[2]} />
        </table>
        {/* On phones the rest waits behind its own line; on computers it simply goes on (`.fold` in app/globals.css). */}
        <PhoneFold label={more(rows.length - ALWAYS)} inSheet>
          <table className={table}>
            <caption className="sr-only">{more(rows.length - ALWAYS)}</caption>
            <Columns />
            <thead className="sr-only">
              <tr>
                {columns.map((column) => (
                  <th key={column} scope="col">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <Rows rows={rows.slice(ALWAYS)} where={columns[2]} />
          </table>
        </PhoneFold>
      </div>

      <Check t={t.check} locale={locale} />
    </Section>
  );
}
