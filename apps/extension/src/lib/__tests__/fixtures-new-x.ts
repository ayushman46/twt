/**
 * Answers in the layout of the site X rebuilt in 2026, as public reports describe it. Every post, person and cursor is made up.
 * Real ones have not been seen by us: a live sync has to confirm the layout.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

const EPOCH = 1288834974657n;
export const DAY0 = Date.UTC(2026, 11, 20, 9);
/** When post `n` was saved, and its place in the list for it. */
export const savedOn = (n: number) => DAY0 + 3_600_000 - n * 60_000;
const place = (n: number) => String(BigInt(savedOn(n)) << 20n);
export const writtenOn = (n: number) => DAY0 - n * 7_200_000;
export const newId = (n: number) => String(((BigInt(writtenOn(n)) - EPOCH) << 22n) + BigInt(n));

const user = (id: number, name: string, handle: string, blue = false) => ({
  user_results: { rest_id: String(id), result: { __typename: 'User', rest_id: String(id), avatar: { image_url: `https://pbs.twimg.com/profile_images/${id}/sample_normal.jpg` }, core: { name, screen_name: handle }, verification: { is_blue_verified: blue } } },
});
export const ana = user(101, 'Ana Example', 'ana_example', true);
export const ben = user(102, 'Ben Sample', 'ben_sample');

export function newPost(n: number, core: Json, text: string, over: Json = {}, details: Json = {}): Json {
  const rest_id = newId(n);
  return {
    __typename: 'Tweet',
    id: 'opaque',
    rest_id,
    core,
    counts: { bookmark_count: 4, favorite_count: 30 + n, quote_count: 2, reply_count: 5, retweet_count: 7 },
    details: { created_at_ms: writtenOn(n), full_text: text, display_text_range: [0, Array.from(text).length], ...details },
    legacy: { conversation_id_str: rest_id, entities: {}, lang: 'en' },
    media_entities2: [],
    url_entities: [],
    views: { count: '900' },
    ...over,
  };
}

/** Two ways to nest a post in its entry have been reported. */
export type Nest = 'content' | 'itemContent';
export const entry = (post: Json, n: number, nest: Nest = 'content') => ({
  entry_id: `tweet-${newId(n)}`,
  sort_index: place(n),
  content: { __typename: 'TimelineTimelineItem', [nest]: { __typename: 'TimelineTweet', tweet_results: { rest_id: post.rest_id, result: post } } },
});
export const cursor = (type: 'Top' | 'Bottom', value: string, n = 0) => ({ entry_id: `cursor-${type.toLowerCase()}-${n}`, sort_index: place(n), content: { __typename: 'TimelineTimelineCursor', cursor_type: type, value } });
const timeline = (entries: Json[]) => ({ timeline: { id: 'opaque', instructions: [{ __typename: 'TimelineAddEntries', entries }] } });
export const newBookmarks = (entries: Json[]) => ({ data: { bookmark_timeline_v2: timeline(entries) } });
export const newFolder = (entries: Json[]) => ({ data: { bookmark_collection_timeline: timeline(entries) } });
export const newLikes = (entries: Json[], owner = '900') => ({ data: { user_result_by_rest_id: { rest_id: owner, result: { __typename: 'User', favorites_by_time_timeline_v2: timeline(entries) } } } });
export const newFolderList = { data: { viewer: { bookmark_collections_slice: { items: [{ id: '7001', name: 'Sample folder' }, { id: '7002', name: 'Second folder' }] } } } };

const photo = { __typename: 'ApiMediaEntity', id_str: '1', type: 'photo', media_url_https: 'https://pbs.twimg.com/media/sample1.jpg', original_info: { width: 1200, height: 800 }, indices: [37, 60] };
export const SAMPLES = {
  plain: newPost(1, ana, 'A plain sample post &amp; nothing else.'),
  linkAndPhoto: newPost(
    2,
    ben,
    'Party 🎉 read https://t.co/smplLink01 https://t.co/smplPic001',
    { url_entities: [{ url: 'https://t.co/smplLink01', expanded_url: 'https://example.com/guide', display_url: 'example.com/guide', indices: [13, 36] }], media_entities2: [photo] },
    { display_text_range: [0, 36] },
  ),
  video: newPost(3, ana, 'Clip https://t.co/smplVid001', {
    media_entities2: [
      {
        type: 'video',
        media_url_https: 'https://pbs.twimg.com/media/sample2.jpg',
        original_info: { width: 1280, height: 720 },
        video_info: {
          duration_millis: 9000,
          variants: [
            { content_type: 'application/x-mpegURL', url: 'https://video.twimg.com/s/pl.m3u8' },
            { bitrate: 832000, content_type: 'video/mp4', url: 'https://video.twimg.com/s/low.mp4' },
          ],
        },
      },
    ],
  }),
  note: newPost(4, ben, 'The start of a long post…', {
    note_tweet: {
      is_expandable: true,
      note_tweet_results: { result: { text: 'The start of a long post, and all the rest: https://t.co/smplNote01', entity_set: { urls: [{ url: 'https://t.co/smplNote01', expanded_url: 'https://example.com/notes', display_url: 'example.com/notes' }] } } },
    },
  }),
  quoting: newPost(6, ben, 'Worth reading', { quoted_tweet_results: { rest_id: newId(5), result: newPost(5, ana, 'The quoted original') } }),
  article: newPost(7, ana, 'https://t.co/smplArt001', {
    article: { article_results: { rest_id: '555', result: { rest_id: '555', title: 'A sample article', preview_text: 'Its first lines', cover_media_results: { result: { media_info: { original_img_url: 'https://pbs.twimg.com/media/sample3.jpg' } } } } } },
  }),
  limited: { __typename: 'TweetWithVisibilityResults', tweet: newPost(8, ben, 'Behind a visibility wrapper') },
  reply: newPost(9, ana, '@ben_sample agreed', {
    reply_to_results: { rest_id: newId(4) },
    reply_to_user_results: { rest_id: '102', result: { __typename: 'User', core: { screen_name: 'ben_sample' } } },
    mention_entities: [{ screen_name: 'ben_sample' }],
  }),
};

const { plain, linkAndPhoto, video, note, quoting, article, limited, reply } = SAMPLES;
export const newPage1 = newBookmarks([cursor('Top', 'TOP-1'), entry(plain, 1), entry(linkAndPhoto, 2), entry(video, 3), entry(note, 4), entry(quoting, 6), cursor('Bottom', 'BOTTOM-1', 6)]);
export const newPage2 = newBookmarks([cursor('Top', 'TOP-2', 6), entry(article, 7, 'itemContent'), entry(limited, 8, 'itemContent'), entry(reply, 9, 'itemContent'), cursor('Bottom', 'BOTTOM-2', 11)]);

/** The first page as X writes it into its own page: JSON in a JavaScript string. Two forms have been reported. */
const literal = (json: Json) => JSON.stringify(JSON.stringify(json)).replaceAll('<', '\\x3C');
export const embeddedA = (json: Json) => `($R=>$R[1]={status:"pending"})($R["tsr"]);($R=>$R[2]=Object.assign($R[1],{status:"success",result:$R[3]={kind:0,value:${literal(json)}}}))($R["tsr"]);document.currentScript.remove()`;
export const embeddedB = (json: Json) => `($R=>($R[1]={kind:0,requestId:1,key:"k",name:"BookmarkTimeline"},$R[2]={kind:1,requestId:1,key:"k",result:$R[3]={kind:"Result.Ok",value:${literal(json)}}}))($R["tsr"]);document.currentScript.remove()`;
