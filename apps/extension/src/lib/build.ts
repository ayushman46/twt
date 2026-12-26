/**
 * What this build has. A build for the extension stores (WXT_STORE=1) comes without the update check, the Pro plan and,
 * unless WXT_STORE_AI=1, without AI: stores update extensions themselves, and what is not offered is not mentioned.
 * Vite writes the values in while building, so what they switch off is left out of the files.
 */
export const STORE = import.meta.env.WXT_STORE === '1';
/** Sorting, answers and translations by an AI service. */
export const HAS_AI = !STORE || import.meta.env.WXT_STORE_AI === '1';
/** The paid plan, its licence and its server. twtdash is free: only a build made with WXT_PRO=1 has them. */
export const HAS_PRO = !STORE && import.meta.env.WXT_PRO === '1';
/** Asking twtdash's site for a newer version. */
export const HAS_UPDATE_CHECK = !STORE;
