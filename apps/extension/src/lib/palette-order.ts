/**
 * The order of the command palette's groups while something is typed. They keep their places from letter to letter; only
 * the best match moves: it is the first row, under a heading of its own.
 */
export interface RankedGroup<E> {
  id: string;
  heading: string;
  /** Best first. */
  entries: E[];
  /** Score of the first entry. */
  best: number;
}

/**
 * On a tie the group that stands higher wins. The entry is moved, not copied: a row must be in the list once.
 * `atLeast`: a best match below this score stays in its group, and there is no `best`.
 */
export function orderGroups<E>(groups: ReadonlyArray<RankedGroup<E>>, atLeast = 0): { best: E | undefined; rest: Array<RankedGroup<E>> } {
  const matched = groups.filter((g) => g.entries.length);
  const top = matched.reduce<RankedGroup<E> | undefined>((a, g) => (g.best >= atLeast && (!a || g.best > a.best) ? g : a), undefined);
  return {
    best: top?.entries[0],
    rest: matched.map((g) => (g === top ? { ...g, entries: g.entries.slice(1) } : g)).filter((g) => g.entries.length),
  };
}
