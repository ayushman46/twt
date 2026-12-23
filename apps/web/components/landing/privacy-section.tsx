import Link from "next/link";
import { ArrowRight, FileCheck2, Globe, HardDrive, KeyRound, LogOut, UserX } from "lucide-react";
import { Section, SectionHeading } from "@/components/ui/section-heading";
import { localePath } from "@/lib/i18n/config";
import type { Dictionary } from "@/lib/i18n/types";
import { formatReleaseDate, RELEASE } from "@/lib/release";

type T = Dictionary["trust"];

const ICONS = [HardDrive, UserX, KeyRound, Globe, FileCheck2, LogOut] as const;

/**
 * Privacy and trust. Only things a visitor can check for themselves: where the
 * data lives, what is ever sent anywhere, the permissions and the checksums.
 * No testimonials, ratings, logos or user counts.
 */
export function PrivacySection({ t, locale }: { t: T; locale: Dictionary["locale"] }) {
  return (
    <Section id="privacy" labelledBy="privacy-title">
      <SectionHeading id="privacy-title" title={t.title} description={t.description} />

      <ul className="mt-12 grid grid-cols-1 gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {t.facts.map((fact, i) => {
          const Icon = ICONS[i] ?? HardDrive;
          return (
            <li key={fact.title}>
              <div className="flex items-center gap-2.5">
                <Icon className="size-4 shrink-0 text-muted" aria-hidden="true" />
                <h3 className="text-[15px] font-semibold tracking-[-0.01em] text-fg">{fact.title}</h3>
              </div>
              <p className="mt-1.5 text-pretty text-[14.5px] leading-relaxed text-muted">{fact.body}</p>
            </li>
          );
        })}
      </ul>

      <div className="mt-14 overflow-hidden rounded-lg border border-line bg-panel">
        <table className="block w-full text-left text-[14px] sm:table">
          <caption className="block border-b border-line px-5 py-4 text-left sm:table-caption">
            <span className="block text-[15px] font-semibold tracking-[-0.01em] text-fg">{t.leaves.title}</span>
            <span className="mt-0.5 block text-[13.5px] text-muted">{t.leaves.caption}</span>
          </caption>
          <thead className="sr-only sm:not-sr-only sm:table-header-group">
            <tr>
              {t.leaves.columns.map((column) => (
                <th key={column} scope="col" className="border-b border-line px-5 py-2.5 text-[12.5px] font-medium text-muted">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="block sm:table-row-group">
            {t.leaves.rows.map((row) => (
              <tr key={row.when} className="block border-b border-line px-5 py-4 last:border-b-0 sm:table-row sm:p-0">
                <th scope="row" className="block align-top font-medium text-fg sm:table-cell sm:w-[30%] sm:px-5 sm:py-3.5">
                  {row.when}
                </th>
                <td className="mt-1 block align-top leading-relaxed text-fg-2 sm:mt-0 sm:table-cell sm:px-5 sm:py-3.5">{row.what}</td>
                <td className="mt-1 block align-top leading-relaxed text-muted sm:mt-0 sm:table-cell sm:w-[30%] sm:px-5 sm:py-3.5">
                  <span className="sm:hidden">{t.leaves.columns[2]}: </span>
                  {row.where}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-6 flex flex-col gap-x-8 gap-y-3 text-[14px] sm:flex-row sm:flex-wrap sm:items-center">
        <p className="text-muted sm:mr-auto">{t.release(RELEASE.version, formatReleaseDate(locale))}</p>
        {(
          [
            ["/privacy", t.links.privacy],
            ["/install#verify", t.links.verify],
          ] as const
        ).map(([href, label]) => (
          <Link key={href} href={localePath(locale, href)} className="group inline-flex min-h-6 items-center gap-1.5 font-medium text-accent">
            {label}
            <ArrowRight className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden="true" />
          </Link>
        ))}
      </div>
    </Section>
  );
}
