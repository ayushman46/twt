/** Share a saved post: its words, its author and its address on X. Never what was added to it here (note, tags, category, collections). */
import { toast } from 'sonner';
import { t, type MessageKey } from '@/i18n';
import { cutAtWord } from '@/components/TweetText';
import type { Bookmark } from './types';

const MAX_WORDS = 200;

type Shareable = Pick<Bookmark, 'text' | 'author' | 'url'>;

/** The post's words (at most 200 characters), then who wrote them on a line of their own. Half an emoji from a broken import would stop the link from being made. */
export function shareWords(b: Shareable): string {
  return [cutAtWord(b.text.trim(), MAX_WORDS), b.author.name || (b.author.handle && `@${b.author.handle}`)].filter(Boolean).join('\n').replace(/\p{Surrogate}/gu, '\uFFFD');
}

/** WhatsApp's chat picker with the message ready. */
export const whatsappUrl = (b: Shareable) => `https://wa.me/?text=${encodeURIComponent(`${shareWords(b)}\n${b.url}`)}`;

const canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function';

/** What the share action is called here: the system's share sheet, or WhatsApp where there is none. */
export const shareLabel = (): MessageKey => (canShare() ? 'menu.share' : 'wrapped.shareOnWhatsApp');

export async function sharePost(b: Shareable): Promise<void> {
  if (!canShare()) {
    window.open(whatsappUrl(b), '_blank', 'noopener');
    return;
  }
  try {
    await navigator.share({ text: shareWords(b), url: b.url });
  } catch (e) {
    // Closed without choosing an app.
    if (e instanceof DOMException && e.name === 'AbortError') return;
    // The system refused: the link is the part that matters.
    await navigator.clipboard.writeText(b.url).then(
      () => toast.success(t('common.linkCopied')),
      () => toast.error(t('common.linkCopyFailed')),
    );
  }
}
