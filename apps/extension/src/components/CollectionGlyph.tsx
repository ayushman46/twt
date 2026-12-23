import {
  BookOpen,
  Bookmark,
  Bot,
  Brain,
  ChartLine,
  Clapperboard,
  Code,
  Dumbbell,
  FlaskConical,
  Flame,
  Folder,
  Headphones,
  Heart,
  Lightbulb,
  Palette,
  PenLine,
  Plane,
  Puzzle,
  Rocket,
  Sprout,
  Star,
  Target,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import type { MessageKey } from '@/i18n';
import { cn } from './ui/primitives';

/** The collection icon set: one quiet line icon each, named in plain words for the picker. */
export const COLLECTION_ICONS: ReadonlyArray<{ id: string; Icon: LucideIcon; label: MessageKey }> = [
  { id: 'bookmark', Icon: Bookmark, label: 'collectionIcon.bookmark' },
  { id: 'folder', Icon: Folder, label: 'collectionIcon.folder' },
  { id: 'star', Icon: Star, label: 'collectionIcon.star' },
  { id: 'idea', Icon: Lightbulb, label: 'collectionIcon.idea' },
  { id: 'brain', Icon: Brain, label: 'collectionIcon.brain' },
  { id: 'tools', Icon: Wrench, label: 'collectionIcon.tools' },
  { id: 'rocket', Icon: Rocket, label: 'collectionIcon.rocket' },
  { id: 'design', Icon: Palette, label: 'collectionIcon.design' },
  { id: 'code', Icon: Code, label: 'collectionIcon.code' },
  { id: 'ai', Icon: Bot, label: 'collectionIcon.ai' },
  { id: 'chart', Icon: ChartLine, label: 'collectionIcon.chart' },
  { id: 'money', Icon: Wallet, label: 'collectionIcon.money' },
  { id: 'trending', Icon: Flame, label: 'collectionIcon.trending' },
  { id: 'heart', Icon: Heart, label: 'collectionIcon.heart' },
  { id: 'goal', Icon: Target, label: 'collectionIcon.goal' },
  { id: 'science', Icon: FlaskConical, label: 'collectionIcon.science' },
  { id: 'growth', Icon: Sprout, label: 'collectionIcon.growth' },
  { id: 'writing', Icon: PenLine, label: 'collectionIcon.writing' },
  { id: 'film', Icon: Clapperboard, label: 'collectionIcon.film' },
  { id: 'music', Icon: Headphones, label: 'collectionIcon.music' },
  { id: 'travel', Icon: Plane, label: 'collectionIcon.travel' },
  { id: 'fitness', Icon: Dumbbell, label: 'collectionIcon.fitness' },
  { id: 'reading', Icon: BookOpen, label: 'collectionIcon.reading' },
  { id: 'puzzle', Icon: Puzzle, label: 'collectionIcon.puzzle' },
];

const BY_ID = new Map(COLLECTION_ICONS.map((i) => [i.id, i]));

/** Collections made before icons stored an emoji; each one maps to the nearest icon. */
const LEGACY_EMOJI: Record<string, string> = {
  '📌': 'bookmark',
  '🔖': 'bookmark',
  '⭐': 'star',
  '🏆': 'star',
  '📚': 'reading',
  '💡': 'idea',
  '🧠': 'brain',
  '🛠': 'tools',
  '🚀': 'rocket',
  '🎨': 'design',
  '💻': 'code',
  '🤖': 'ai',
  '📈': 'chart',
  '💰': 'money',
  '🔥': 'trending',
  '❤': 'heart',
  '🎯': 'goal',
  '👀': 'goal',
  '🧪': 'science',
  '🌱': 'growth',
  '🧘': 'growth',
  '✍': 'writing',
  '📝': 'writing',
  '🎬': 'film',
  '🎧': 'music',
  '✈': 'travel',
  '🏋': 'fitness',
  '🧩': 'puzzle',
  '🗂': 'folder',
  '📁': 'folder',
};

export const DEFAULT_COLLECTION_ICON = 'bookmark';

/** The icon id to show for a collection: its own icon, else its legacy emoji's match, else a folder. */
export function collectionIconId(c: { icon?: string; emoji?: string } | undefined): string {
  if (c?.icon && BY_ID.has(c.icon)) return c.icon;
  // Strip variation selectors and skin tones so "🛠️" and "🛠" match.
  const e = (c?.emoji ?? '').replace(/[︎️\u{1F3FB}-\u{1F3FF}‍]/gu, '').trim();
  return (e && LEGACY_EMOJI[e]) || 'folder';
}

/** A collection's icon. Inherits colour and size (1em) from its parent. */
export function CollectionGlyph({ collection, className }: { collection: { icon?: string; emoji?: string } | undefined; className?: string }) {
  const Icon = BY_ID.get(collectionIconId(collection))?.Icon ?? Folder;
  return <Icon aria-hidden strokeWidth={1.75} className={cn('size-[1em] shrink-0', className)} />;
}
