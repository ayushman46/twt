import { describe, expect, it } from 'vitest';
import { commandScore } from '@/components/CommandPalette';
import { saidCommand } from '../palette-command';

const shelf = { label: 'Shelf', words: 'shelf resources repos papers tools links' };
const settings = { label: 'Settings', words: 'settings preferences options' };
const dark = { label: 'Switch to dark theme', words: 'toggle theme dark light mode appearance', means: ['dark mode', 'dark theme', 'डार्क मोड'] };
const data = { label: 'Data & export', words: 'data export backup restore download', means: ['export', 'download', 'backup', 'back up'] };
const csv = { label: 'Export all as a spreadsheet (CSV)', words: 'export csv spreadsheet excel sheets download' };
const ai = { label: 'Settings: AI features', words: 'ai categorize settings key nvidia' };
const marketing = { label: 'Marketing', words: 'category Marketing' };
const score = (typed: string, e: { label: string; words: string; means?: string[] }, place = true) => commandScore(saidCommand(typed), e, place);

describe('commands said as a sentence', () => {
  it.each([
    ['go to shelf', shelf], ['go to my shelf', shelf], ['open the shelf', shelf], ['take me to the shelf page', shelf], ['Show me my shelf', shelf], ['my shelf', shelf], ['go to papers', shelf],
    ['open settings', settings], ['Open Settings', settings], ['go to preferences', settings],
    ['switch to dark mode', dark], ['turn on dark mode', dark], ['use dark theme', dark], ['डार्क मोड चालू करो', dark],
    ['export my library', data], ['export everything', data], ['download all my bookmarks', data], ['back up my library', data],
  ])('"%s" runs with Enter', (typed, e) => expect(score(typed, e)).toBeGreaterThanOrEqual(3));

  it('lists the formats under "export my library"', () => expect(score('export my library', csv, false)).toBe(2));

  it.each([
    ['open ai', ai], ['open source', shelf], ['go to market', marketing], ['show tools', shelf], ['switch to light mode', dark], ['dark mode', dark], ['shelf', shelf], ['go postgres', settings], ['open', settings], ['go to', settings],
  ])('"%s" is left to the search, or to the plain match', (typed, e) => expect(score(typed, e, e !== ai && e !== dark)).toBeLessThan(3));
});
