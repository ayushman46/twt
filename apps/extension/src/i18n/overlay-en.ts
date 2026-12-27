/**
 * Strings for the on-x.com overlay (content script). English is built in;
 * extension pages write the active language's versions to storage so the
 * content script never has to bundle other languages.
 *
 * Syntax: `{name}` placeholders and `{count, plural, one {…} other {…}}`
 * (see `ot()` in the overlay). Every key here is also an `en` message key,
 * so translations live in the normal locale files.
 */
import { storage } from 'wxt/utils/storage';

export const OVERLAY_EN = {
  'overlay.found': 'found',
  'overlay.new': 'new',
  'overlay.openDashboard': 'Open dashboard',
  'overlay.stop': 'Stop',
  'overlay.close': 'Close',
  'overlay.sync': 'Sync',
  'overlay.open': 'Open',
  'overlay.hideButton': 'Hide twtdash button',
  'overlay.saved': 'Saved to twtdash',
  'overlay.likeSaved': 'Like saved to twtdash',
  'overlay.yourLibrary': 'Your library',
  'overlay.inTwtdash': '{count} in twtdash',
  'overlay.syncingBookmarks': 'Syncing your bookmarks…',
  'overlay.syncingLikes': 'Syncing your likes…',
  'overlay.paused': 'Sync paused',
  'overlay.pausedSub': 'X only loads posts while this tab is in front. Come back to continue.',
  'overlay.quickSub': 'Quick sync — stops when it reaches posts you already have.',
  'overlay.fullSub': 'Full sync — scrolling through everything you saved.',
  'overlay.hint': 'Keep this tab open and in front. You can use other windows.',
  'overlay.needsAttention': 'Sync needs attention',
  'overlay.stopped': 'Sync stopped',
  'overlay.stoppedSub': 'Saved {count} so far. Resume any time — nothing is lost.',
  'overlay.allBookmarksSynced': 'All bookmarks synced',
  'overlay.allLikesSynced': 'All likes synced',
  'overlay.addedBookmarks': '{count, plural, one {# new bookmark added and sorted.} other {# new bookmarks added and sorted.}}',
  'overlay.addedLikes': '{count, plural, one {# new like added and sorted.} other {# new likes added and sorted.}}',
  'overlay.upToDate': 'Your library is up to date.',
  'overlay.finishedEarly': 'Sync finished early',
  'overlay.finishedEarlySub': 'X stopped loading older posts. Press Sync again later to get the rest.',
  'overlay.loggedOutTitle': 'You’re logged out of X',
  'overlay.loggedOut': 'Log in to X in this tab, then try again.',
  'overlay.logInFirst': 'Log in to X first',
  'overlay.logInImport': 'Log in here and the import starts by itself.',
  'overlay.logInSync': 'Log in here and the sync starts by itself.',
  'overlay.noneBookmarks': 'No bookmarks found on X',
  'overlay.noneBookmarksSub': 'Bookmark something on X and it will appear in twtdash.',
  'overlay.noneLikes': 'No likes found on X',
  'overlay.noneLikesSub': 'Posts you like on X can be imported later.',
  'overlay.importLikesInstead': 'Import likes instead',
  'overlay.skipped': '{count, plural, one {# post you removed from twtdash was left out.} other {# posts you removed from twtdash were left out.}}',
  'overlay.logIn': 'Log in to X',
  'overlay.tryAgain': 'Try again',
  'overlay.resume': 'Resume',
  'overlay.closeTab': 'Close tab',
  'overlay.seeNewBookmarks': '{count, plural, one {See # new bookmark} other {See # new bookmarks}}',
  'overlay.seeNewLikes': '{count, plural, one {See # new like} other {See # new likes}}',
  'overlay.noProfile': 'Couldn’t find your profile. Make sure you’re logged in to X.',
  'overlay.rateLimited': 'X is limiting requests right now. Wait a few minutes, then try again — what’s saved stays saved.',
  'overlay.slowDown': 'X asked us to slow down — retrying in {seconds}s…',
  'overlay.retrying': 'X didn’t send the next posts. Trying again in {seconds}s…',
  'overlay.offline': 'You’re offline. The sync goes on when the connection is back.',
  'overlay.offlineEnd': 'There was no connection for several minutes. What came in is saved. Resume when you’re back online.',
  'overlay.covered': 'X is showing something over the list. Close it, and the sync goes on.',
  'overlay.coveredEnd': 'Something X shows lay over the list. Close it, then resume. What came in is saved.',
  'overlay.syncedShown': 'Synced what X showed',
  'overlay.noMore': 'X showed no more.',
  'overlay.quietEnd': 'X stopped here without saying that this was all. If older ones are missing, run a Full resync.',
  'overlay.nothingNew': 'Nothing new.',
  'overlay.loadFailed': 'Couldn’t load your bookmarks. Make sure you’re logged in, then try again.',
  'overlay.loadFailedLikes': 'Couldn’t load your likes. Make sure you’re logged in, then try again.',
  'overlay.waiting': 'Waiting for X…',
  'overlay.partly': 'Partly synced',
  'overlay.partlySub': 'Saved {count}, but part of the list, often the newest posts, didn’t come through. Try again to get it.',
  'overlay.xChanged': 'X changed its page',
  'overlay.xChangedSub': 'twtdash can’t read it yet. Nothing in your library was changed. A report helps us fix it.',
  'overlay.xChangedSome': 'twtdash can’t read the rest yet. {count} saved before that. A report helps us fix it.',
  'overlay.noList': 'X opened, but its bookmarks list never arrived. Check that your bookmarks open on X, then try again.',
  'overlay.noListLikes': 'X opened, but its likes list never arrived. Check that your likes open on X, then try again.',
  'overlay.lockedTitle': 'X needs you first',
  'overlay.locked': 'X is asking you to confirm your account. Do that on X first. twtdash has stopped.',
  'overlay.unread': '{count, plural, one {# post could not be read and was not saved.} other {# posts could not be read and were not saved.}}',
  'overlay.seeReport': 'See report',
  'overlay.sorting': 'Sorting…',
  'overlay.sortedInto': 'Sorted into {category}',
  'overlay.alreadySaved': 'Already in your library',
  'overlay.undo': 'Undo',
  'overlay.removed': 'Removed from twtdash',
  'overlay.undoneSub': 'Still bookmarked on X.',
  'overlay.kept': 'Kept in twtdash',
  'overlay.keptSub': 'You added a note, tag, star, category or collection.',
  'overlay.searchYours': 'Search your bookmarks',
  'overlay.barSearch': 'Search your bookmarks for “{query}”',
  'overlay.barEmpty': 'Open twtdash to bring in your bookmarks',
};

export type OverlayKey = keyof typeof OVERLAY_EN;

export interface OverlayStrings {
  /** BCP 47 locale for number formatting, e.g. "hi-IN-u-nu-latn". */
  locale: string;
  /** Translated overlay strings (missing keys fall back to English), plus `cat.<id>` category names. */
  strings: Partial<Record<OverlayKey, string>> & Record<string, string | undefined>;
}

export const overlayStringsItem = storage.defineItem<OverlayStrings | null>('local:i18nOverlay', { fallback: null });
