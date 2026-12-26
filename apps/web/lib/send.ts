/** Opens the mail program with the message and the link in it; the person picks who gets it. */
export const mailHref = (subject: string, text: string, url: string) => `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(`${text} ${url}`)}`;
