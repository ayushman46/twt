/**
 * Permission to read X. Until the button under the explanation on the welcome screen (or in the notice for a library
 * from before it was asked) has been pressed, nothing that X shows is stored or read. (While a page of X starts, before the script
 * in it has been told the answer, it holds X's requests and unread answers for a few seconds: see x-main.content.ts.)
 *
 * On its own rather than among the settings, so that no backup can bring it along. No message sets it either: only
 * twtdash's own pages do, and a script in a page of X can't.
 */
import { storage } from 'wxt/utils/storage';

/** When it was given; 0: not given. */
export const consentItem = storage.defineItem<number>('local:captureConsentAt', { fallback: 0 });

/** "Not now" on the notice in an existing library: it is shown once, not on every visit. */
export const consentPutOffItem = storage.defineItem<boolean>('local:captureConsentPutOff', { fallback: false });

const given = (at: unknown): at is number => typeof at === 'number' && at > 0;

/** When it was given, or 0. If it can't be read, it was not. */
export async function consentGivenAt(): Promise<number> {
  const at = await consentItem.getValue().catch(() => 0);
  return given(at) ? at : 0;
}

export const giveConsent = () => consentItem.setValue(Date.now());

/** "Delete everything" asks again: without this the emptied library would fill up by itself. */
export const withdrawConsent = () => Promise.all([consentItem.removeValue(), consentPutOffItem.removeValue()]);
