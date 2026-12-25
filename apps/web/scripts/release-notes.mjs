/**
 * The release notes that version.json should carry, in English and Hindi.
 * Used by publish-downloads.mjs; tested in tests/unit/site.test.mjs.
 *
 * Notes given now win. Without any, the ones already published are kept while
 * the version stays the same. New English notes without Hindi ones drop the old
 * Hindi: it would describe something else, and the Hindi pages then show none.
 */
export function releaseNotes({ version, previous = null, notes = null, notesHi = null }) {
  const same = previous?.version === version;
  const en = notes ?? (same ? (previous.notes ?? "") : "");
  const hi = notesHi ?? (same && en === (previous.notes ?? "") ? (previous.notesHi ?? "") : "");
  return { notes: en, ...(hi ? { notesHi: hi } : {}) };
}
