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
    expect(matchScore('agents', 'agents')).toBe(4);
    expect(matchScore('dan', 'Jordan Lee')).toBe(1);
  });
});
