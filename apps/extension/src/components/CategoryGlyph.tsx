import {
  Bitcoin,
  Briefcase,
  ChartLine,
  Clapperboard,
  Code,
  Cpu,
  FlaskConical,
  GraduationCap,
  HeartPulse,
  Laugh,
  Megaphone,
  Newspaper,
  PenTool,
  Rocket,
  Shapes,
  Tag,
  Timer,
  Trophy,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { cn } from './ui/primitives';

/** One quiet line icon per built-in category. A category the user made shows a tag, or the emoji they picked in an older version. */
const ICONS: Record<string, LucideIcon> = {
  ai: Cpu,
  dev: Code,
  design: PenTool,
  startups: Rocket,
  marketing: Megaphone,
  finance: ChartLine,
  crypto: Bitcoin,
  productivity: Timer,
  career: Briefcase,
  science: FlaskConical,
  health: HeartPulse,
  learning: GraduationCap,
  tools: Wrench,
  news: Newspaper,
  sports: Trophy,
  culture: Clapperboard,
  humor: Laugh,
  other: Shapes,
};

export interface GlyphCategory {
  id: string;
  emoji?: string;
  builtin?: boolean;
}

/** Renders a category's icon. Inherits colour from its parent (use `text-muted` or the category colour). */
export function CategoryGlyph({ category, className }: { category: GlyphCategory; className?: string }) {
  const Icon = category.builtin !== false ? ICONS[category.id] : undefined;
  // "🏷️" was the automatic emoji of every custom category: it was never the user's choice.
  const emoji = category.emoji && !/^\u{1F3F7}\uFE0F?$/u.test(category.emoji) ? category.emoji : '';
  const Glyph = Icon ?? (emoji ? null : Tag);
  if (Glyph) return <Glyph aria-hidden strokeWidth={1.75} className={cn('size-[1em] shrink-0', className)} />;
  return (
    <span aria-hidden className={cn('inline-block shrink-0 leading-none', className)}>
      {emoji}
    </span>
  );
}
