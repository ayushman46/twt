/** Opens WhatsApp with the message and the link; the person picks who gets it. */
export const whatsappHref = (shareText: string, url: string) => `https://wa.me/?text=${encodeURIComponent(`${shareText} ${url}`)}`;
