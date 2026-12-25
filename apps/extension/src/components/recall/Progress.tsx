import { useT } from '@/i18n';
import { cn } from '../ui/primitives';

/** One mark per post: done in ink, the current one half-lit. Past 40 posts the marks would be dust, so it becomes a plain bar. */
export function Progress({ done, total, className }: { done: number; total: number; className?: string }) {
  const t = useT();
  return (
    <div role="progressbar" aria-label={t('recall.progress')} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-valuetext={t('recall.position', { n: Math.min(done + 1, total), total })} className={cn('flex h-[3px] gap-[3px]', className)}>
      {total <= 40 ? (
        Array.from({ length: total }, (_, i) => <span key={i} className={cn('h-full flex-1 rounded-full transition-colors duration-150', i < done ? 'bg-ink' : i === done ? 'bg-faint' : 'bg-active')} />)
      ) : (
        <span className="h-full flex-1 overflow-hidden rounded-full bg-active">
          <span className="block h-full rounded-full bg-ink transition-[width] duration-150 ease-out" style={{ width: `${(done / total) * 100}%` }} />
        </span>
      )}
    </div>
  );
}
