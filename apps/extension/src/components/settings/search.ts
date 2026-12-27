/**
 * What settings search looks through. One entry per row, by the row's `id` (`data-setting` on screen).
 * Pure: `label` and `desc` are message keys, translated when searching, so it works in every language.
 */
import { t, type MessageKey } from '@/i18n/core';
import { en } from '@/i18n/en';
import { HAS_AI, HAS_PRO, HAS_UPDATE_CHECK } from '@/lib/build';

const ALL_SECTIONS = ['general', 'categories', 'ai', 'sync', 'data', 'plan', 'about'] as const;
export type SectionId = (typeof ALL_SECTIONS)[number];
export const SECTION_IDS: readonly SectionId[] = ALL_SECTIONS.filter((s) => (s !== 'ai' || HAS_AI) && (s !== 'plan' || HAS_PRO));

export const SECTION_LABEL: Record<SectionId, MessageKey> = {
  general: 'settings.general',
  categories: 'settings.categories',
  // A build without a section never shows its name.
  ai: HAS_AI ? 'settings.aiFeatures' : 'nav.settings',
  sync: 'settings.sync',
  data: 'settings.data',
  plan: HAS_PRO ? 'settings.plan' : 'nav.settings',
  about: 'settings.about',
};

export interface SettingEntry {
  section: SectionId;
  id: string;
  label: MessageKey;
  desc?: MessageKey;
  /** Other words people type for it. */
  words?: string;
}

export const SETTINGS_INDEX: readonly SettingEntry[] = [
  { section: 'general', id: 'language', label: 'settings.language', desc: 'settings.languageDesc', words: 'hindi हिन्दी translate locale' },
  { section: 'general', id: 'theme', label: 'settings.theme', words: 'dark mode light mode night appearance colour color' },
  { section: 'general', id: 'contrast', label: 'settings.contrast', desc: 'settings.contrastDesc', words: 'accessibility bold readable edges' },
  { section: 'general', id: 'layout', label: 'settings.defaultLayout', words: 'grid list table gallery view' },
  { section: 'general', id: 'density', label: 'settings.density', desc: 'settings.densityDesc', words: 'density compact comfortable' },
  { section: 'general', id: 'rail', label: 'settings.sidebarRail', desc: 'settings.sidebarRailDesc', words: 'collapse' },
  ...(HAS_AI ? ([{ section: 'general', id: 'gists', label: 'settings.showGists', desc: 'settings.showGistsDesc', words: 'summary' }] satisfies SettingEntry[]) : []),
  { section: 'general', id: 'single-key', label: 'settings.singleKey', desc: 'settings.singleKeyDesc', words: 'keyboard hotkeys' },
  { section: 'general', id: 'shortcuts', label: 'shortcuts.title', desc: 'settings.shortcutsDesc', words: 'keyboard hotkeys' },
  { section: 'general', id: 'anywhere', label: 'settings.openAnywhere', desc: 'settings.openAnywhereDesc', words: 'keyboard hotkey' },
  { section: 'general', id: 'address-bar', label: 'settings.addressBar', desc: 'settings.addressBarDesc', words: 'omnibox url keyword tw' },
  { section: 'categories', id: 'resort', label: 'settings.resortTitle', desc: 'settings.resortDesc', words: 'recategorize organise' },
  ...(HAS_AI ? ([{ section: 'categories', id: 'keep-ai', label: 'settings.keepAi', desc: 'settings.keepAiDesc' }] satisfies SettingEntry[]) : []),
  { section: 'categories', id: 'add-category', label: 'settings.addCategory', words: 'new create folder' },
  { section: 'categories', id: 'categories', label: 'settings.yourCategories', words: 'keywords rename order delete hide' },
  ...(HAS_PRO
    ? ([
        { section: 'ai', id: 'ai-pro', label: 'settings.aiChoose', words: 'pro artificial intelligence' },
      ] satisfies SettingEntry[])
    : []),
  ...(HAS_AI
    ? ([
        { section: 'ai', id: 'ai-nvidia', label: 'settings.aiByok', desc: 'settings.aiByokBody', words: 'api key byok model' },
        { section: 'ai', id: 'organize', label: 'settings.organizeNow', desc: 'settings.handSorted', words: 'sort organize' },
        { section: 'ai', id: 'write-gists', label: 'settings.writeGists', desc: 'settings.writeGistsDesc', words: 'summary' },
        { section: 'ai', id: 'auto-organize', label: 'settings.autoOrganize', desc: 'settings.autoOrganizeDesc' },
        { section: 'ai', id: 'ai-off', label: 'settings.turnOffAi', desc: 'settings.turnOffAiBody', words: 'disable' },
      ] satisfies SettingEntry[])
    : []),
  { section: 'sync', id: 'sync-quick', label: 'sync.quick', desc: 'sync.quickDesc', words: 'refresh update' },
  { section: 'sync', id: 'sync-full', label: 'sync.full', desc: 'sync.fullDesc', words: 'import' },
  { section: 'sync', id: 'sync-likes', label: 'sync.importLikes', desc: 'sync.importLikesDesc' },
  { section: 'sync', id: 'mirror', label: 'settings.mirror', desc: 'settings.mirrorDesc', words: 'unbookmark delete' },
  { section: 'sync', id: 'capture-likes', label: 'settings.captureLikes', desc: 'settings.captureLikesDesc' },
  { section: 'sync', id: 'toasts', label: 'settings.toasts', desc: 'settings.toastsDesc', words: 'notification popup' },
  { section: 'sync', id: 'page-button', label: 'settings.pageButton', desc: 'settings.pageButtonDesc', words: 'floating pill' },
  { section: 'sync', id: 'recent-syncs', label: 'settings.recentSyncs', words: 'history log' },
  { section: 'data', id: 'export-json', label: 'settings.backup', desc: HAS_PRO ? 'settings.backupDesc' : HAS_AI ? 'settings.backupDescKey' : 'settings.backupDescPlain', words: 'json export' },
  { section: 'data', id: 'restore', label: 'settings.restore', desc: 'settings.restoreDesc', words: 'import' },
  { section: 'data', id: 'import', label: 'importPosts.title', desc: 'importPosts.rowDesc', words: 'csv links other app move migrate' },
  { section: 'data', id: 'export-notes', label: 'export.includeNotes', desc: 'export.includeNotesDesc', words: 'private export copy' },
  { section: 'data', id: 'export-csv', label: 'settings.spreadsheet', desc: 'settings.spreadsheetDesc', words: 'csv export excel' },
  { section: 'data', id: 'export-copy', label: 'settings.copyNotion', desc: 'settings.copyNotionDesc', words: 'export' },
  { section: 'data', id: 'export-md', label: 'settings.markdown', desc: 'settings.markdownDesc', words: 'export' },
  { section: 'data', id: 'export-zip', label: 'settings.obsidian', desc: 'settings.obsidianDesc', words: 'export' },
  { section: 'data', id: 'export-ai', label: 'forAi.title', desc: 'forAi.desc', words: 'claude chatgpt gemini ai export txt copy' },
  { section: 'data', id: 'storage', label: 'settings.storage', words: 'space size disk' },
  { section: 'data', id: 'delete-all', label: 'settings.deleteEverything', desc: 'settings.deleteEverythingDesc', words: 'erase wipe reset clear' },
  ...(HAS_PRO
    ? ([
        { section: 'plan', id: 'plans', label: 'settings.upgrade', words: 'price cost billing subscription free' },
        { section: 'plan', id: 'currency', label: 'settings.currencyLabel', words: 'rupees dollars inr usd currency' },
        { section: 'plan', id: 'license', label: 'settings.license', words: 'licence key activate pro' },
      ] satisfies SettingEntry[])
    : []),
  { section: 'about', id: 'version', label: 'settings.version', words: HAS_UPDATE_CHECK ? 'update' : undefined },
  ...(HAS_UPDATE_CHECK ? ([{ section: 'about', id: 'update-check', label: 'settings.checkUpdates', desc: 'settings.checkUpdatesSends' }] satisfies SettingEntry[]) : []),
  { section: 'about', id: 'links', label: 'settings.support', words: 'help contact privacy policy website' },
];

const fold = (s: string) => s.toLocaleLowerCase().normalize('NFKC');

/** Rows that contain every word typed: names first, then descriptions and synonyms. English always works too. */
export function searchSettings(query: string): SettingEntry[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const hits: Array<{ e: SettingEntry; rank: number }> = [];
  for (const e of SETTINGS_INDEX) {
    const name = fold(`${t(e.label)} ${en[e.label]}`);
    const all = fold([name, e.desc ? `${t(e.desc)} ${en[e.desc]}` : '', e.words ?? '', t(SECTION_LABEL[e.section]), en[SECTION_LABEL[e.section]]].join(' '));
    if (!words.every((w) => all.includes(w))) continue;
    hits.push({ e, rank: name.startsWith(words[0]!) ? 0 : words.every((w) => name.includes(w)) ? 1 : 2 });
  }
  return hits.sort((a, b) => a.rank - b.rank).map((h) => h.e);
}
