import Link from "next/link";
import { Section, SectionHeading } from "@/components/ui/section-heading";
import { localePath } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/types";
import { formatReleaseDate, RELEASE } from "@/lib/release";

type T = Dictionary["trust"];

/**
 * Privacy as a table a visitor can check, not a promise: everything the
 * extension ever sends, when, and to whom. Then the other facts that can be
 * verified. No testimonials, ratings, logos or user counts.
 */
export function PrivacySection({ t, locale }: { t: T; locale: Dictionary["locale"] }) {
  return (
    <Section id="privacy" labelledBy="privacy-title">
      <SectionHeading id="privacy-title" title={t.title} />

      <div className="sheet mt-10 sm:mt-14">
        <table className="block w-full text-left text-[15px] md:table">
          <caption className="block px-5 pb-4 pt-6 text-left md:table-caption md:px-8 md:pt-7">
            <span className="block text-[1.25rem] font-semibold tracking-[-0.02em] text-fg">{t.leaves.title}</span>
            <span className="mt-0.5 block text-muted">{t.leaves.caption}</span>
          </caption>
          <thead className="sr-only md:not-sr-only md:table-header-group">
            <tr>
              {t.leaves.columns.map((column) => (
                <th key={column} scope="col" className="px-8 pb-2.5 pt-1 text-[13px] font-normal text-muted">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="block md:table-row-group">
            {t.leaves.rows.map((row) => (
              <tr key={row.when} className="block border-t border-line px-5 py-5 md:table-row md:p-0">
                <th scope="row" className="block text-pretty align-top font-medium leading-relaxed text-fg md:table-cell md:w-[30%] md:px-8 md:py-5">
                  {row.when}
                </th>
                <td className="mt-1.5 block text-pretty align-top leading-relaxed text-fg-2 md:mt-0 md:table-cell md:px-8 md:py-5">{row.what}</td>
                <td className="mt-1.5 block text-pretty align-top leading-relaxed text-muted md:mt-0 md:table-cell md:w-[27%] md:px-8 md:py-5">
                  <span className="md:hidden">{t.leaves.columns[2]}: </span>
                  {row.where}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <dl className="mt-10 grid grid-cols-1 gap-x-12 sm:mt-14 md:grid-cols-2">
        {t.facts.map((fact) => (
          <div key={fact.title} className="border-t border-line-strong py-5">
            <dt className="text-[17px] font-semibold tracking-[-0.015em] text-fg">{fact.title}</dt>
            <dd className="mt-1 text-pretty text-[15px] leading-relaxed text-muted">{fact.body}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-4 flex flex-col gap-x-8 text-[14px] md:flex-row md:items-center">
        <p className="py-2 text-muted md:mr-auto">{t.release(RELEASE.version, formatReleaseDate(locale))}</p>
        {(
          [
            ["/privacy", t.links.privacy],
            ["/install#verify", t.links.verify],
          ] as const
        ).map(([href, label]) => (
          <Link key={href} href={localePath(locale, href)} className="link-inline inline-flex min-h-11 items-center md:min-h-6">
            {label}
          </Link>
        ))}
      </div>
    </Section>
  );
}
