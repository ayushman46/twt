import type { Dictionary } from "@/lib/i18n/types";

/** What the send buttons need, and no more: everything a client component gets is in the page a second time. */
export type SendCopy = Pick<Dictionary["send"], "cta" | "subject" | "shareText" | "copy" | "copied" | "copyFailed">;
export const sendCopy = ({ cta, subject, shareText, copy, copied, copyFailed }: Dictionary["send"]): SendCopy => ({ cta, subject, shareText, copy, copied, copyFailed });

/** Opens the mail program with the message and the link in it; the person picks who gets it. */
export const mailHref = (subject: string, text: string, url: string) => `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${text} ${url}`)}`;
