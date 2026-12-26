import { describe, expect, it } from 'vitest';
import { matchScore } from '@/components/CommandPalette';
import { defaultOption, tagOptions } from '@/components/TagCombobox';

const TAGS: Array<[string, number]> = [
  ['agents', 11],
  ['rag', 9],
  ['llm', 7],
  ['system design', 3],
  ['design', 2],
];

describe('tag box: what Enter takes', () => {
  const enter = (typed: string, exclude: string[] = []) => {
    const options = tagOptions(TAGS, typed, exclude);
    const o = options[defaultOption(options, typed)];
    return o ? `${o.create ? '+' : ''}${o.tag}` : null;
  };

  it('exactly what was typed: an existing tag only when the text is that tag', () => {
    expect(enter('agents')).toBe('agents');
    expect(enter('#Design')).toBe('design');
    // #agents and #design are offered, one arrow key away, never assumed.
    expect(tagOptions(TAGS, 'ag', []).map((o) => o.tag)).toEqual(['agents', 'rag', 'ag']);
    expect(enter('ag')).toBe('+ag');
    expect(enter('des')).toBe('+des');
  });

  it('creates the typed tag when existing tags only contain it somewhere inside', () => {
    // The post already has #agents, so the only suggestion left for "ag" is #rag.
    expect(tagOptions(TAGS, 'ag', ['agents']).map((o) => o.tag)).toEqual(['rag', 'ag']);
    expect(enter('ag', ['agents'])).toBe('+ag');
    expect(enter('gent')).toBe('+gent');
    expect(enter('sign')).toBe('+sign');
  });

  it('highlights nothing for an empty field, or when the exact tag is already on the post', () => {
    expect(enter('')).toBeNull();
    expect(enter('   ')).toBeNull();
    expect(enter('rag', ['rag'])).toBeNull();
  });

  it('never offers a comma-separated list as one tag', () => {
    expect(tagOptions(TAGS, 'ai, agents', [])).toEqual([]);
    expect(tagOptions(TAGS, 'rag,', []).some((o) => o.create)).toBe(false);
    // A tag with a comma in it from before is still offered, but Enter adds the two.
    const old: Array<[string, number]> = [['ai, agents', 1]];
    expect(tagOptions(old, 'ai, agents', [])).toEqual([{ tag: 'ai, agents', count: 1 }]);
    expect(defaultOption(tagOptions(old, 'ai, agents', []), 'ai, agents')).toBe(-1);
  });
});

describe('palette matching prefers word starts', () => {
  it('ranks a label that starts with the text above one that only contains it', () => {
    expect(matchScore('star', 'Starred', 'starred favorites')).toBe(4);
    expect(matchScore('star', 'Restart sync', 'sync')).toBe(1);
    expect(matchScore('star', 'Quick start', 'help')).toBe(3);
    expect(matchScore('star', 'Home', 'home')).toBe(0);
  });

  it('finds a person by name or handle, and a tag by its name', () => {
    expect(matchScore('dan', 'Dan Ortiz')).toBe(4);
    expect(matchScore('ortiz', 'Dan Ortiz')).toBe(3);
    expect(matchScore('devdan', 'devdan_codes')).toBe(4);
    expect(matchScore('agents', 'agents')).toBe(5);
    expect(matchScore('dan', 'Jordan Lee')).toBe(1);
  });

  it('puts the whole name above a longer label that starts with it', () => {
    expect(matchScore('AI', 'ai')).toBe(5);
    expect(matchScore('system  design', 'System design')).toBe(5);
    expect(matchScore('new', 'New collection')).toBe(4);
    expect(matchScore('ai', 'Settings: AI categorization')).toBe(3);
  });

  it('does not take a piece of a word for a match', () => {
    expect(matchScore('ui', 'Sync bookmarks', 'quick sync')).toBe(0);
    expect(matchScore('art', 'Insights', 'insights charts')).toBe(0);
    expect(matchScore('ui', 'Quick start')).toBe(0);
    expect(matchScore('田中', '株式会社田中')).toBe(1);
  });

  it('reads a word in brackets', () => {
    expect(matchScore('csv', 'Export all as a spreadsheet (CSV)')).toBe(3);
    expect(matchScore('json', 'Download backup (JSON)')).toBe(3);
  });
});
