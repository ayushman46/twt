import { cn } from '@/components/ui/primitives';

/** A link inside running text or at the end of a list: ink, with a quiet underline. */
export const TEXT_LINK = 'rounded font-medium text-fg-2 underline decoration-line-strong underline-offset-4 transition-colors duration-150 hover:text-fg hover:decoration-current';

/** The link at the right end of a section's heading line. On a phone it can be pressed 44px high. */
export const HEADING_LINK = `${TEXT_LINK} relative ml-auto shrink-0 text-[13px] leading-5 max-sm:after:absolute max-sm:after:-inset-3`;

/** One line that ends in an ellipsis. It cuts sideways only: cut at the top too, it shaves the strokes above Indian letters. */
export const ONE_LINE = 'overflow-x-clip text-ellipsis whitespace-nowrap';

/** A post in a list: its fill reaches 12px past the words, so the words keep the column's edge. */
export const itemClass = (open: boolean) => cn('-mx-3 block w-[calc(100%+24px)] rounded-xl p-3 text-left transition-colors duration-150 ease-out hover:bg-tile', open && 'bg-tile-hover hover:bg-tile-hover');
