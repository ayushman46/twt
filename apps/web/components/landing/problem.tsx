import { Section, SectionHeading } from "@/components/ui/section-heading";
import type { Dictionary } from "@/lib/i18n/types";

/** Why saved posts are lost, in two sentences. */
export function Problem({ t }: { t: Dictionary["problem"] }) {
  return (
    <Section labelledBy="problem-title">
      <SectionHeading id="problem-title" title={t.title} description={t.body} />
    </Section>
  );
}
