import { describe, expect, it } from 'vitest';
import { bookmarkTimeFromSortIndex, parseBookmarkFolders, parseTimeline } from '../parse';
import { folderOfRoute, listPath, loginPath, routeKind, routePattern } from '../x-route';
import { embeddedAnswers, isEmptyList, isShapeLine, listOfOp, readAnswer, safeName, saysEnd, shapeOf, timelineKind, toClassic, xOperation } from '../x-shape';
import { bookmarksPage } from './fixtures';
import { ana, cursor, embeddedA, embeddedB, entry, newBookmarks, newFolder, newFolderList, newId, newLikes, newPage1, newPage2, newPost, SAMPLES, savedOn, writtenOn } from './fixtures-new-x';

describe('requests', () => {
  it.each([
    ['https://x.com/i/api/graphql/abc-_1/Bookmarks?variables=%7B%7D', 'Bookmarks'],
    ['/i/api/graphql/abc/Likes', 'Likes'],
    ['https://api.x.com/graphql/abc/BookmarkTimeline', 'BookmarkTimeline'],
    ['https://api.twitter.com/graphql/abc/likesQuery?x=1', 'likesQuery'],
    ['https://evil.test/graphql/abc/Bookmarks', undefined],
    ['https://x.com.evil.test/graphql/abc/Bookmarks', undefined],
    ['http://x.com/i/api/graphql/abc/Bookmarks', undefined],
    ['https://x.com/i/api/1.1/graphql', undefined],
    ['https://pbs.twimg.com/graphql/a/b', undefined],
    ['blob:https://x.com/1', undefined],
    ['http://[', undefined],
  ])('%s', (url, op) => expect(xOperation(url)).toBe(op));

  it('names that are not lists, also those every object has', () => {
    expect(['constructor', 'toString', 'HomeTimeline'].map(listOfOp)).toEqual([undefined, undefined, undefined]);
  });
});

describe('which list an answer is', () => {
  it('goes by its own keys, whatever the request was called', () => {
    expect(timelineKind(newPage1, 'zqXv')).toBe('bookmark');
    expect(timelineKind(newFolder([]), 'zqXv')).toBe('folder');
    expect(timelineKind(newLikes([]), 'zqXv')).toBe('like');
    // The folder's own request keeps it a folder when its key looks like the main list's.
    expect(timelineKind(newPage1, 'BookmarkFolderTimeline')).toBe('folder');
  });
  it('goes by the request where the key says nothing: likes on the old site, or a renamed key', () => {
    const profile = { data: { user: { result: { timeline: { timeline: { instructions: [] } } } } } };
    expect([timelineKind(profile, 'Likes'), timelineKind(profile, 'UserTweets'), timelineKind({ data: { renamed: { instructions: [] } } }, 'Bookmarks')]).toEqual(['like', undefined, 'bookmark']);
    expect(timelineKind({ data: {} }, 'Bookmarks')).toBeUndefined();
  });
  it('empty is only a list we know with nothing in it', () => {
    expect([isEmptyList(newBookmarks([])), isEmptyList(newPage1), isEmptyList({ data: {} }), isEmptyList({ data: { t: { instructions: [{ type: 'TimelineAddEntries', items: [1] }] } } })]).toEqual([true, false, false, false]);
    const end = (direction: string) => ({ data: { t: { instructions: [{ type: 'TimelineTerminateTimeline', direction }] } } });
    expect([saysEnd(end('Bottom')), saysEnd(end('Top')), saysEnd(newPage1)]).toEqual([true, false, false]);
  });
});

describe('posts of the rebuilt site', () => {
  const read = (page: unknown) => new Map(parseTimeline(page as never).tweets.map((t) => [t.tweet.id, t]));

  it('both nestings are read whole', () => {
    const one = parseTimeline(newPage1);
    const two = parseTimeline(newPage2);
    expect([one.tweets.length, one.unreadable, one.cursorTop, one.cursorBottom]).toEqual([5, 0, 'TOP-1', 'BOTTOM-1']);
    expect([two.tweets.length, two.unreadable, two.cursorBottom]).toEqual([3, 0, 'BOTTOM-2']);
  });

  it('text, author, counts and dates', () => {
    const { tweet, sortIndex } = read(newPage1).get(newId(1))!;
    expect(tweet).toMatchObject({
      text: 'A plain sample post & nothing else.',
      createdAt: writtenOn(1),
      lang: 'en',
      author: { id: '101', name: 'Ana Example', handle: 'ana_example', verified: true },
      metrics: { likes: 31, retweets: 7, replies: 5, quotes: 2, bookmarks: 4, views: 900 },
    });
    expect(tweet.author.avatar).toContain('/101/');
    expect(bookmarkTimeFromSortIndex(sortIndex, tweet.createdAt, savedOn(0))).toBe(savedOn(1));
  });

  it('links, pictures, videos, long posts, quotes, articles, replies', () => {
    const one = read(newPage1);
    const two = read(newPage2);
    const two_ = one.get(newId(2))!.tweet;
    expect(two_.links).toMatchObject([{ url: 'https://example.com/guide' }]);
    expect(two_.media).toMatchObject([{ type: 'photo', url: 'https://pbs.twimg.com/media/sample1.jpg', width: 1200, height: 800 }]);
    expect(two_.text).not.toContain('smplPic001');
    expect(one.get(newId(3))!.tweet.media).toMatchObject([{ type: 'video', videoUrl: 'https://video.twimg.com/s/low.mp4', durationMs: 9000 }]);
    expect(one.get(newId(4))!.tweet).toMatchObject({ isNote: true, links: [{ url: 'https://example.com/notes' }] });
    expect(one.get(newId(4))!.tweet.text).toContain('and all the rest');
    expect(one.get(newId(6))!.tweet.quoted).toMatchObject({ id: newId(5), text: 'The quoted original', author: { handle: 'ana_example' } });
    expect(two.get(newId(7))!.tweet.article).toMatchObject({ title: 'A sample article', preview: 'Its first lines', cover: 'https://pbs.twimg.com/media/sample3.jpg' });
    expect(two.get(newId(8))!.tweet.text).toBe('Behind a visibility wrapper');
    expect(two.get(newId(9))!.tweet).toMatchObject({ isReply: true, replyTo: 'ben_sample', mentions: ['ben_sample'] });
  });

  it.each([
    ['text renamed', JSON.parse(JSON.stringify(newPage1).replaceAll('"full_text"', '"body_text"').replaceAll('"text"', '"words"'))],
    ['author moved', JSON.parse(JSON.stringify(newPage1).replaceAll('"core"', '"writer"'))],
    ['handle renamed', JSON.parse(JSON.stringify(newPage1).replaceAll('"screen_name"', '"at_name"'))],
    ['post moved', newBookmarks([1, 2, 3, 4, 5].map((n) => ({ entry_id: `tweet-${newId(n)}`, content: { __typename: 'TimelineTimelineItem', payload: {} } })))],
    ['a stub', newBookmarks([1, 2, 3, 4, 5].map((n) => entry({ __typename: 'Tweet', rest_id: newId(n) }, n)))],
  ])('changed again (%s): every post counts as unread, none is blank', (_, page) => {
    const r = parseTimeline(page);
    expect([r.tweets.filter((t) => !t.tweet.quoted).length, r.tweets.every((t) => t.tweet.text && t.tweet.author.handle)]).toEqual([0, true]);
    expect(r.unreadable).toBe(5 - r.tweets.length);
    expect(r.unreadable).toBeGreaterThanOrEqual(5);
  });

  it('a post whose account is gone is still a post; one X has withdrawn is not', () => {
    const page = newBookmarks([
      entry(newPost(1, { user_results: { result: { __typename: 'UserUnavailable' } } }, 'Still here'), 1),
      entry({ __typename: 'TweetTombstone', rest_id: newId(2) }, 2),
    ]);
    expect(parseTimeline(page).tweets.map((t) => t.tweet.text)).toEqual(['Still here']);
  });

  it('the old layout goes through unharmed, and X’s own object is never changed', () => {
    const before = JSON.stringify([bookmarksPage, newPage1]);
    expect(parseTimeline(toClassic(bookmarksPage)).tweets).toEqual(parseTimeline(bookmarksPage).tweets);
    parseTimeline(newPage1);
    expect(JSON.stringify([bookmarksPage, newPage1])).toBe(before);
  });

  it('folders', () => expect(parseBookmarkFolders(newFolderList)).toEqual([{ id: '7001', name: 'Sample folder' }, { id: '7002', name: 'Second folder' }]));
});

describe('the first page, written into X’s own page', () => {
  const tricky = newBookmarks([entry(newPost(1, ana, 'He said "no" \\ </script><!-- it’s\nfine 🎉 \u2028 end'), 1), cursor('Bottom', 'B')]);

  it.each([
    ['settled query', embeddedA],
    ['relay message', embeddedB],
  ])('%s', (_, write) => {
    const [a, ...rest] = embeddedAnswers(write(tricky));
    expect(rest).toEqual([]);
    expect(a!.json).toEqual(tricky);
  });

  it('JavaScript that JSON does not know: \\x3C and \\\'', () => {
    const [a] = embeddedAnswers(String.raw`f("{\"data\":{\"t\":\"it\'s \x3Cb>\"}}")`);
    expect(a!.json).toEqual({ data: { t: 'it\'s <b>' } });
  });

  it('nothing in it is run', () => {
    const w = globalThis as { ran?: boolean };
    embeddedAnswers(`globalThis.ran=true;${embeddedA(newPage1)};(()=>{globalThis.ran=true})()`);
    expect(w.ran).toBeUndefined();
  });

  it('cut short: which list it was, and not one post', () => {
    const whole = embeddedA(newPage1);
    const [a] = embeddedAnswers(whole.slice(0, whole.length / 2));
    expect([a!.json, a!.list]).toEqual([undefined, 'bookmark']);
  });

  it('other scripts hold nothing, and a long one is read quickly', () => {
    expect(embeddedAnswers('var a="b"')).toEqual([]);
    const at = performance.now();
    embeddedAnswers('"{\\"data\\":'.repeat(5_000));
    expect(performance.now() - at).toBeLessThan(5000);
  });
});

describe('answers that come in parts', () => {
  const first = { data: { list: { items: [{ id: 1 }, { id: 2 }] } }, hasNext: true };
  const more = { incremental: [{ path: ['list', 'items', 1], data: { text: 'late' } }], hasNext: false };
  it('are put together', () => {
    const whole = { list: { items: [{ id: 1 }, { id: 2, text: 'late' }] } };
    expect(readAnswer(`${JSON.stringify(first)}\n${JSON.stringify(more)}\n`).data).toEqual(whole);
    expect(readAnswer(`--g\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(first)}\r\n--g\r\n\r\n${JSON.stringify(more)}\r\n--g--`).data).toEqual(whole);
  });
  it('broken off or not JSON: an error, never half an answer', () => {
    for (const text of ['', '<html>', `${JSON.stringify(first)}\n{"incremental":[{"pa`, JSON.stringify(first).slice(0, 30)]) expect(() => readAnswer(text), text).toThrow();
  });
});

describe('the shape for a report', () => {
  it('has names and types, and nothing of the posts', () => {
    const shape = shapeOf(newPage1);
    expect(shape).toContain('data.bookmark_timeline_v2.timeline.instructions[].entries[].content.content.tweet_results.result.details.full_text: string');
    expect(shape.every(isShapeLine)).toBe(true);
    const all = shape.join('\n');
    for (const secret of ['Ana', 'ana_example', 'sample', 'smpl', 'BOTTOM-1', 'https://', newId(1), '101']) expect(all, secret).not.toContain(secret);
  });
  it('data used as a key is left out', () => {
    expect(shapeOf({ '1884042626049677855': 1, 'ana@example.com': 2, u12345: 3, ok: 4 })).toEqual(['*: number', 'ok: number']);
    expect([safeName('ana b'), safeName('full_text')]).toEqual(['*', 'full_text']);
  });
  it('drops lines that are not a shape', () => {
    for (const line of ['https://x.com/a: string', 'a: @someone', 'a.b: 12345', 'my secret', 'a12345: string', 5]) expect(isShapeLine(line), String(line)).toBe(false);
  });
});

describe('addresses of both sites', () => {
  it.each([
    ['/i/bookmarks', 'bookmark'],
    ['/i/bookmarks/all', 'bookmark'],
    ['/i/history', 'bookmark'],
    ['/i/bookmarks/123', 'folder'],
    ['/i/history/bookmarks/123', 'folder'],
    ['/i/history/likes', 'like'],
    ['/someone/likes', 'like'],
    ['/login', 'signedOut'],
    ['/i/flow/login', 'signedOut'],
    ['/account/access', 'locked'],
    ['/home', undefined],
    ['/i/history/videos', undefined],
  ])('%s', (path, kind) => expect(routeKind(path)).toBe(kind));

  it('are made in one place', () => {
    expect([folderOfRoute('/i/bookmarks/77'), folderOfRoute('/i/history/bookmarks/77/'), folderOfRoute('/i/bookmarks')]).toEqual(['77', '77', undefined]);
    expect([listPath('bookmark'), listPath('like'), loginPath('/i/bookmarks')]).toEqual(['/i/bookmarks', '/i/history/likes', '/i/flow/login?redirect_after_login=%2Fi%2Fbookmarks']);
    for (const p of ['/ana_example/likes', '/i/bookmarks/1884042626049677855', '/ana_example/status/1884042626049677855']) expect(routePattern(p), p).not.toMatch(/ana|\d{4}/);
  });
});

it('the samples cover every kind', () => expect(Object.keys(SAMPLES)).toHaveLength(8));
