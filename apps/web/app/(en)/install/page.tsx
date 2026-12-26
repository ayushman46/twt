import type { Metadata } from "next";
import { InstallGuide } from "@/components/install/install-guide";
import { en } from "@/lib/i18n/en";
import { pageMetadata } from "@/lib/metadata";

export const metadata: Metadata = pageMetadata({
  title: en.meta.install.title,
  description: en.meta.install.description,
  path: "/install",
  translated: "/install",
  card: "install",
  ogAlt: en.meta.install.ogAlt,
});

export default function InstallPage() {
  return <InstallGuide locale="en" />;
}
