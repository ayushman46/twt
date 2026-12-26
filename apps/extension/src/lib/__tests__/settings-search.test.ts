import { describe, expect, it } from 'vitest';
import { SECTION_IDS, searchSettings, SETTINGS_INDEX } from '@/components/settings/search';

const ids = (q: string) => searchSettings(q).map((e) => e.id);

describe('settings search', () => {
  it('finds settings by name, description and everyday words', () => {
    expect(ids('')).toEqual([]);
    expect(ids('theme')[0]).toBe('theme');
    expect(ids('dark mode')).toContain('theme');
    expect(ids('csv')).toContain('export-csv');
    expect(ids('api key')).toContain('ai-nvidia');
    expect(ids('हिन्दी')).toContain('language');
    expect(ids('contrast')).toContain('contrast');
    expect(ids('zzzz')).toEqual([]);
  });

  it('has one entry per row, each in a real section', () => {
    expect(new Set(SETTINGS_INDEX.map((e) => e.id)).size).toBe(SETTINGS_INDEX.length);
    for (const id of SECTION_IDS) expect(SETTINGS_INDEX.some((e) => e.section === id)).toBe(true);
  });
});
