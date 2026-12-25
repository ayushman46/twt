import { BadgeCheck } from 'lucide-react';
import { useState } from 'react';
import { t } from '@/i18n/core';
import { avatarUrl, initials } from '@/lib/format';
import { cn } from './ui/primitives';

/** twtdash mark: a flat accent-fill tile (a deeper indigo than --accent in the dark theme, so the tile is not lavender), a white bookmark and an accent pill cut into it. Same geometry as the toolbar icon. */
export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 128 128" className={cn('size-7 shrink-0', className)} aria-hidden="true">
      <rect width="128" height="128" rx="28" className="fill-accent-fill" />
      <path transform="translate(-2 0)" d="M44 24h44a7 7 0 0 1 7 7v71.2a3.2 3.2 0 0 1-5 2.6L66 88 42 104.8a3.2 3.2 0 0 1-5-2.6V31a7 7 0 0 1 7-7z" className="fill-white" />
      <rect x="52" y="49" width="24" height="9" rx="4.5" className="fill-accent-fill" />
    </svg>
  );
}

/** The name, set in one colour. */
export function Wordmark({ className }: { className?: string }) {
  return <span className={cn('font-semibold tracking-[-0.02em] text-fg', className)}>twtdash</span>;
}

export function Avatar({ src, name, handle, size = 40, className }: { src?: string; name: string; handle: string; size?: number; className?: string }) {
  const [failed, setFailed] = useState(false);
  const url = src && !failed ? avatarUrl(src, size > 48 ? '200x200' : 'bigger') : '';
  return (
    <span
      aria-hidden
      className={cn(
        'relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-panel-3 font-medium text-fg-2 select-none',
        className,
      )}
      style={{ width: size, height: size, fontSize: Math.max(8, size * 0.38) }}
    >
      {url ? <img src={url} alt="" loading="lazy" decoding="async" className="size-full object-cover" onError={() => setFailed(true)} /> : initials(name || handle)}
    </span>
  );
}

export function Verified({ className }: { className?: string }) {
  // One quiet colour everywhere (muted badge, sheet-coloured tick): the accent is kept for state such as unread.
  return <BadgeCheck role="img" className={cn('size-4 shrink-0 fill-muted text-bg forced-colors:fill-[CanvasText]', className)} aria-label={t('brand.verified')} />;
}
