import { describe, expect, it } from 'vitest';
import { bookTitle } from '../bookTitle';

const LIST = 'Books that changed how I think, in no particular order: The Beginning of Infinity, Thinking in Systems, The Mom Test, Working.';

describe('a book known only by its address', () => {
  it('takes the name the post gives it', () => {
    expect(bookTitle('Beginning Infinity Explanations Transform World', [LIST])).toBe('The Beginning of Infinity');
    expect(bookTitle('Thinking Systems Donella H Meadows', [LIST])).toBe('Thinking in Systems');
    expect(bookTitle('Atomic Habits Proven Build Break', ['Atomic habits, but practical: put the guitar on the stand.'])).toBe('Atomic Habits');
    expect(bookTitle('Atomic Habits Proven Build Break', ['nothing here', 'Started Atomic Habits again today'])).toBe('Atomic Habits');
  });

  it('drops the edition', () => {
    expect(bookTitle('Deep Work Rules Focused Success ebook', [])).toBe('Deep Work Rules Focused Success');
    expect(bookTitle('Atomic habits Kindle Edition', [])).toBe('Atomic habits');
  });

  it('never cuts or makes up a name the post does not clearly give', () => {
    const slug = 'Rich Dad Poor Teach Middle';
    // Words that only happen to follow each other, a longer name, and no mention at all.
    for (const text of ['my rich dad mindset', 'Rich Dad Poor Dad changed my life', 'A great read', '']) expect(bookTitle(slug, [text])).toBe(slug);
    expect(bookTitle('Working', ['Working on it'])).toBe('Working');
  });

  it('keeps the whole address when the post says all of it', () => {
    expect(bookTitle('Psychology of money', ['Read The Psychology of Money twice'])).toBe('The Psychology of Money');
  });
});
