import { useContext } from 'react';
import { useT, type MessageKey } from '@/i18n';
import type { Settings } from '@/lib/storage';
import { FieldLabelContext } from '@/components/ui/overlays';
import { cn } from '@/components/ui/primitives';
import { useRadioKeys } from '@/components/ui/segmented';

type Theme = Settings['theme'];

const CHOICES: ReadonlyArray<{ value: Theme; label: MessageKey }> = [
  { value: 'system', label: 'settings.themeSystem' },
  { value: 'light', label: 'settings.themeLight' },
  { value: 'dark', label: 'settings.themeDark' },
];

/** Fixed colours: each picture shows its own theme whatever is on now. Desk, sheet, posts, the current row. */
const LIGHT = ['#ebeae7', '#ffffff', '#e4e4e0', '#c9c9c4'] as const;
const DARK = ['#0a0a0b', '#131315', '#2c2c31', '#47474d'] as const;

/** The app in 104 × 64: the sidebar on the desk, the sheet beside it with a wall of posts. */
function Miniature({ colors: [desk, sheet, post, row] }: { colors: typeof LIGHT | typeof DARK }) {
  return (
    <>
      <rect width="104" height="64" fill={desk} />
      <rect x="26" y="5" width="84" height="66" rx="5" fill={sheet} />
      <rect x="6" y="10" width="14" height="3" rx="1.5" fill={row} />
      <rect x="6" y="18" width="12" height="3" rx="1.5" fill={post} />
      <rect x="6" y="25" width="14" height="3" rx="1.5" fill={post} />
      <rect x="33" y="13" width="30" height="22" rx="3" fill={post} />
      <rect x="33" y="39" width="30" height="30" rx="3" fill={post} />
      <rect x="67" y="13" width="30" height="32" rx="3" fill={post} />
      <rect x="67" y="49" width="30" height="20" rx="3" fill={post} />
    </>
  );
}

/** System, Light or Dark, each drawn as what it looks like. A radio group: arrow keys move and choose. Named by the row it sits in. */
export function ThemePicker({ value, onChange }: { value: Theme; onChange: (theme: Theme) => void }) {
  const t = useT();
  const labelledBy = useContext(FieldLabelContext);
  const { selected, radio } = useRadioKeys({ value, onChange, options: CHOICES });
  return (
    // Each choice has 4px of padding for its ring, so 4 + 4 + 4 between pictures reads as 12.
    <div role="radiogroup" aria-labelledby={labelledBy} data-theme-picker className="-mx-1 grid w-[344px] max-w-[calc(100%+8px)] grid-cols-3 gap-1">
      {CHOICES.map((c, i) => {
        const on = i === selected;
        return (
          <button
            key={c.value}
            {...radio(i)}
            data-theme-choice={c.value}
            className={cn('group/choice min-w-0 rounded-xl p-1 text-center text-[13px] leading-5 transition-colors duration-150 focus-visible:outline-offset-0', on ? 'font-medium text-fg' : 'text-muted hover:text-fg')}
          >
            <svg
              aria-hidden
              viewBox="0 0 104 64"
              className={cn(
                'block h-auto w-full rounded-lg transition-shadow duration-150 forced-colors:outline-solid',
                on
                  ? 'shadow-[0_0_0_2px_var(--tile),0_0_0_4px_var(--accent)] forced-colors:outline-3 forced-colors:outline-offset-1 forced-colors:outline-[HighlightText]'
                  : 'shadow-[0_0_0_1px_var(--line-strong)] group-hover/choice:shadow-[0_0_0_1px_var(--faint)] forced-colors:outline-1 forced-colors:outline-[ButtonText]',
              )}
            >
              <Miniature colors={c.value === 'dark' ? DARK : LIGHT} />
              {c.value === 'system' ? (
                // The right half of the same picture, in the dark colours.
                <svg x="52" width="52" height="64" viewBox="52 0 52 64">
                  <Miniature colors={DARK} />
                </svg>
              ) : null}
            </svg>
            <span className="mt-2 block truncate">{t(c.label)}</span>
          </button>
        );
      })}
    </div>
  );
}
