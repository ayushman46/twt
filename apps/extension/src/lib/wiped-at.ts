import { storage } from 'wxt/utils/storage';

/**
 * When the library was last deleted, for this browser session: a page of X that is still loading must not
 * bring it back. Not in ./storage: the script on x.com loads that file, and may not touch session storage.
 */
export const wipedAtItem = storage.defineItem<number>('session:wipedAt', { fallback: 0 });
