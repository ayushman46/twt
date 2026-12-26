/** Under a row's words, when they do not show what was searched for: where the post has it. One line of 20px. */
import { useT } from '@/i18n';
import { REASON_LABEL, type MatchReason } from '@/lib/match-reason';
import { Highlight } from '@/components/TweetText';

export function MatchLine({ reason, re }: { reason: MatchReason; re: RegExp | null }) {
  const t = useT();
  return (
    <p data-match={reason.field} className="flex min-w-0 gap-1.5 text-[12px] leading-5 text-muted">
      <span className="shrink-0">{t(REASON_LABEL[reason.field])}</span>
      <span dir="auto" className="min-w-0 truncate text-fg-2">
        <Highlight text={reason.text} re={re} />
      </span>
    </p>
  );
}
