import type { Metadata } from "next";
import { InstallGuide } from "@/components/install/install-guide";
import { hi } from "@/lib/i18n/hi";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: hi.meta.install.title,
  description: hi.meta.install.description,
  path: "/install",
  locale: "hi",
  translated: "/install",
  card: "install",
  ogAlt: hi.meta.install.ogAlt,
});

export default function HindiInstallPage() {
  return <InstallGuide locale="hi" />;
}
