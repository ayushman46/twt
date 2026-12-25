import { DEFAULT_CATEGORIES } from "@twtdash/shared";
import type { Locale } from "./config";

/** Category names as the extension shows them in Hindi (apps/extension/src/i18n/locales/hi.ts, `cat.*`). */
const HI: Record<string, string> = {
  ai: "AI और ML",
  dev: "प्रोग्रामिंग",
  design: "डिज़ाइन और UI",
  startups: "स्टार्टअप और बिज़नेस",
  marketing: "मार्केटिंग और ग्रोथ",
  finance: "फ़ाइनेंस और निवेश",
  crypto: "क्रिप्टो और Web3",
  productivity: "प्रोडक्टिविटी और माइंडसेट",
  career: "करियर और नौकरी",
  science: "विज्ञान और टेक",
  health: "सेहत और फ़िटनेस",
  learning: "पढ़ाई और रिसोर्स",
  tools: "टूल्स और ऐप्स",
  news: "ख़बरें और राजनीति",
  sports: "खेल",
  culture: "मनोरंजन और संस्कृति",
  humor: "हंसी-मज़ाक और मीम्स",
  other: "अन्य",
};

export function categoryNames(locale: Locale): Record<string, string> {
  return locale === "hi" ? HI : Object.fromEntries(DEFAULT_CATEGORIES.map((c) => [c.id, c.name]));
}
