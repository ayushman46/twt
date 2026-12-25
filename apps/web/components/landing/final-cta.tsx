import { h2Class } from "@/components/ui/section-heading";
import type { Dictionary } from "@/lib/i18n/types";
import { InstallCta } from "./install-cta";

export function FinalCta({ dict }: { dict: Dictionary }) {
  return (
    <section aria-labelledby="cta-title" className="container-page pb-20 pt-10 sm:pb-28 lg:pb-36 lg:pt-16">
      <div className="grid grid-cols-1 gap-x-12 gap-y-6 lg:grid-cols-12 lg:items-end">
        <h2 id="cta-title" className={`${h2Class} lg:col-span-7 lg:text-[4.5rem] lg:leading-[0.98]`}>
          {dict.cta.title}
        </h2>
        <div className="lg:col-span-5">
          <p className="max-w-xl text-pretty text-[17px] leading-relaxed text-fg-2">{dict.cta.body}</p>
          <div className="mt-6">
            <InstallCta dict={dict} />
          </div>
        </div>
      </div>
    </section>
  );
}
