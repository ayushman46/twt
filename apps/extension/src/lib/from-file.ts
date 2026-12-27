/** Posts that came from another tool's file (lib/import-posts), and what can honestly be said about them until a sync finds them. */
import { t } from '@/i18n/core';
import type { Author, Bookmark } from './types';

/** It came from a file, and no sync has found it yet. */
export const isFromFile = (b: Pick<Bookmark, 'partial' | 'sources' | 'removedFromX'>): boolean => !!b.partial && !b.sources.length && !b.removedFromX;

/** Only its link (and maybe who posted it) is known. */
export const isLinkOnly = (b: Partial<Pick<Bookmark, 'partial' | 'sources' | 'media' | 'card' | 'article' | 'quoted'>> & Pick<Bookmark, 'text'>): boolean =>
  !!b.partial && !b.sources?.length && !b.text.trim() && !b.media?.length && !b.card && !b.article && !b.quoted;

/** What stands for the words of a post without any. */
export const wordless = (b: Parameters<typeof isLinkOnly>[0], picture: 'common.mediaPost' | 'export.mediaPost' = 'common.mediaPost'): string => t(isLinkOnly(b) ? 'card.linkOnly' : picture);

/** A link like x.com/i/status/1 does not even say who posted it. */
export const authorName = ({ name, handle }: Pick<Author, 'name' | 'handle'>): string => name || (handle ? `@${handle}` : t('card.unknownAuthor'));
