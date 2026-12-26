import { describe, expect, it } from 'vitest';
import { parseHash, scopeHash } from '@/hooks/route';

describe('parseHash', () => {
  it('knows every page, and sends the rest Home', () => {
    for (const page of ['home', 'library', 'insights', 'settings', 'welcome', 'recall', 'shelf', 'ask', 'wrapped']) expect(parseHash(`#/${page}`).page).toBe(page);
    for (const hash of ['', '#', '#/', '#/nowhere', '#/%']) expect(parseHash(hash).page).toBe('home');
  });

  it('takes an address that is not valid percent-encoding as it is', () => {
    expect(parseHash('#/library/tag/100%').scope).toEqual({ kind: 'tag', value: '100%' });
    expect(parseHash('#/library/author/%E0%A4').scope).toEqual({ kind: 'author', value: '%E0%A4' });
    expect(parseHash('#/settings/%').section).toBe('%');
  });

  it('reads back what the app writes', () => {
    for (const value of ['100%', 'a/b', 'हिन्दी', 'c++ & go?']) expect(parseHash(scopeHash({ kind: 'tag', value })).scope.value).toBe(value);
  });
});
