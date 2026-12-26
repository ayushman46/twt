import { useLiveQuery } from 'dexie-react-hooks';
import { readKeys } from '@/lib/shelf-read';

const NONE: ReadonlySet<string> = new Set();

/** Keys of the links marked read, as they are in the database now, whichever tab marked them. Null until they are known. */
export function useReadLinks(): ReadonlySet<string> | null {
  return (
    useLiveQuery(
      () =>
        readKeys().catch((err) => {
          // The links are worth more than their marks: show them.
          console.error('[twtdash] read marks not loaded', err);
          return NONE;
        }),
      [],
    ) ?? null
  );
}
