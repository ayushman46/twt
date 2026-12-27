import { Quote } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '@/i18n';
import { useLibrary } from '@/hooks/library';
import { buildShelf, prepareShelf, resourcesInPost, type Resource } from '@/lib/resources';
import type { Bookmark } from '@/lib/types';
import { Button } from '../ui/primitives';
import { CiteDialog } from './CiteDialog';

/** "Cite" under an open post that links to papers. Nothing for any other post. */
export function CitePapers({ b, touch, className }: { b: Bookmark; touch: boolean; className?: string }) {
  const t = useT();
  const lib = useLibrary();
  const keys = useMemo(() => resourcesInPost(b).flatMap((r) => (r.type === 'paper' ? [r.key] : [])), [b]);
  const [links, setLinks] = useState<readonly Resource[] | null>(null);
  if (!keys.length) return null;
  const open = async () => {
    // As the Shelf has them, with what other posts say about them. An archived post is not on the Shelf.
    const shelf = await prepareShelf(lib.bookmarks);
    const own = buildShelf([b], { includeArchived: true }).byKey;
    setLinks(keys.flatMap((k) => shelf.byKey.get(k) ?? own.get(k) ?? []));
  };
  return (
    <div className={className}>
      <Button size={touch ? 'md' : 'sm'} variant="ghost" data-cite-post className={touch ? '-ml-3 h-11 text-fg-2' : '-ml-2.5 text-fg-2'} onClick={() => void open()}>
        <Quote /> {t('detail.citePapers', { count: keys.length })}
      </Button>
      <CiteDialog links={links} onClose={() => setLinks(null)} />
    </div>
  );
}
