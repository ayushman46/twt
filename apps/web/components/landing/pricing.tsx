import { Section, SectionHeading } from "@/components/ui/section-heading";
import type { Dictionary } from "@/lib/i18n/types";

/** What twtdash costs: nothing. The id stays "pricing": the extension and older links point at it. */
export function Pricing({ t }: { t: Dictionary["pricing"] }) {
  return (
    <Section id="pricing" labelledBy="pricing-title">
      <SectionHeading id="pricing-title" title={t.title} description={t.description} />
    </Section>
  );
}
