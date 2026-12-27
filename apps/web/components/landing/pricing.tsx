import { h2Class, Section } from "@/components/ui/section-heading";
import type { Dictionary } from "@/lib/i18n/types";

/**
 * What twtdash costs, which is nothing, and what it doesn't do: someone who compares it with a paid tool finds the
 * limits here and not after installing. The id stays "pricing": the extension and older links point at it.
 */
export function Pricing({ t }: { t: Dictionary["pricing"] }) {
  return (
    <Section id="pricing" labelledBy="pricing-title">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] lg:gap-16">
        <div>
          <h2 id="pricing-title" className={h2Class}>
            {t.title}
          </h2>
          <p className="mt-5 max-w-sm text-pretty text-[17px] leading-relaxed text-muted">{t.description}</p>
        </div>
        <ul className="border-b border-line-strong">
          {t.limits.map((item) => (
            <li key={item} className="border-t border-line-strong py-4 text-pretty text-[15.5px] leading-relaxed text-fg-2">
              {item}
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}
