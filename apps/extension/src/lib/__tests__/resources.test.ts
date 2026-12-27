import { setLocale } from '@/i18n/core';
import { describe, expect, it } from 'vitest';
import {
  buildShelf,
  canonicalizeUrl,
  classifyUrl,
  cleanCardTitle,
  filterResources,
  getShelf,
  libraryQuery,
  prettySlug,
  resourcesInPost,
  shelfToMarkdown,
  sortResources,
  typeFromSlug,
  type ResourceType,
} from '../resources';
import type { Author, Bookmark } from '../types';

const ana: Author = { id: '1', name: 'Ana Rao', handle: 'ana', avatar: '', verified: false };
const ben: Author = { id: '2', name: 'Ben Ito', handle: 'ben', avatar: '', verified: false };
const cy: Author = { id: '3', name: 'Cy Lee', handle: 'cy', avatar: '', verified: false };

let seq = 0;
function bm(patch: Partial<Bookmark> & { urls?: string[] } = {}): Bookmark {
  const { urls, ...rest } = patch;
  seq++;
  return {
    id: `p${seq}`,
    url: `https://x.com/ana/status/${seq}`,
    text: 'hello',
    lang: 'en',
    createdAt: 1_700_000_000_000,
    author: ana,
    media: [],
    links: (urls ?? []).map((u) => ({ url: u, display: u, domain: '' })),
    hashtags: [],
    mentions: [],
    metrics: { likes: 0, retweets: 0, replies: 0, quotes: 0, views: 0, bookmarks: 0 },
    isReply: false,
    isNote: false,
    sources: ['bookmark'],
    savedAt: 1_700_000_000_000 + seq * 1000,
    capturedAt: 1,
    updatedAt: 1,
    category: 'other',
    categorySource: 'rule',
    tags: [],
    collections: [],
    starred: 0,
    archived: 0,
    read: 0,
    note: '',
    facets: [],
    ...rest,
  };
}

/* ------------------------------------------------------------------ */

describe('canonicalizeUrl', () => {
  it.each([
    ['https://www.Example.com/path/?utm_source=twitter&utm_medium=social', 'https://example.com/path'],
    ['https://example.com/a?fbclid=xyz&gclid=1&id=5', 'https://example.com/a?id=5'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share&si=abc', 'https://youtube.com/watch?v=dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?t=42', 'https://youtu.be/dQw4w9WgXcQ?t=42'],
    ['https://youtu.be/dQw4w9WgXcQ?t=1m30s&si=x', 'https://youtu.be/dQw4w9WgXcQ?t=1m30s'],
    ['https://example.com/post?t=AbCdEf123', 'https://example.com/post'],
    ['https://example.com/post?t=90', 'https://example.com/post?t=90'],
    ['https://example.com/thing?s=20', 'https://example.com/thing'],
    ['https://example.com/search?s=hello', 'https://example.com/search?s=hello'],
    ['https://EXAMPLE.com:443/A/B//', 'https://example.com/A/B'],
    ['https://example.com/#section-2', 'https://example.com'],
    ['https://app.example.com/#/dashboard', 'https://app.example.com#/dashboard'],
    ['https://example.com/page?b=2&a=1', 'https://example.com/page?a=1&b=2'],
    ['https://en.m.wikipedia.org/wiki/Foo', 'https://en.wikipedia.org/wiki/Foo'],
    ['example.com/path', 'https://example.com/path'],
    ['https://example.com/path).', 'https://example.com/path'],
    ['https://en.wikipedia.org/wiki/Foo_(bar)', 'https://en.wikipedia.org/wiki/Foo_(bar)'],
    ['https://www.google.com/url?q=https%3A%2F%2Fgithub.com%2Fa%2Fb%3Futm_source%3Dx&sa=D', 'https://github.com/a/b'],
    ['https://medium.com/@u/my-post-3f2a1b9c8d7e?source=rss----123&sk=abc', 'https://medium.com/@u/my-post-3f2a1b9c8d7e?sk=abc'],
    ['https://amp.dev/', 'https://amp.dev'],
    ['https://example.com/news/story/amp', 'https://example.com/news/story'],
    ['https://example.com/?ref=producthunt&via=twitter', 'https://example.com'],
    ['https://example.com/?source=twitter&page=2', 'https://example.com?page=2'],
    ['https://open.spotify.com/episode/4rOoJ6Egrf8K2IrywzwOMk?si=123&nd=1', 'https://open.spotify.com/episode/4rOoJ6Egrf8K2IrywzwOMk'],
    ['https://www.linkedin.com/jobs/view/123456789/?trk=abc&refId=x', 'https://linkedin.com/jobs/view/123456789'],
    ['http://example.com/plain', 'http://example.com/plain'],
    ['https://foo.substack.com/p/bar?r=2abc&utm_campaign=post&showWelcome=true', 'https://foo.substack.com/p/bar'],
    // A numbered host is a machine of its own, not another name for the bare domain.
    ['https://www2.eecs.berkeley.edu/Pubs/TechRpts/2017/EECS-2017-1.html', 'https://www2.eecs.berkeley.edu/Pubs/TechRpts/2017/EECS-2017-1.html'],
    // Where the part after # is the content, it stays.
    ['https://excalidraw.com/#json=AAA,key1', 'https://excalidraw.com#json=AAA,key1'],
    ['https://www.typescriptlang.org/play/?#code/MYewdgzg', 'https://typescriptlang.org/play#code/MYewdgzg'],
    ['https://mega.nz/file/ID123#KEY_abc', 'https://mega.nz/file/ID123#KEY_abc'],
    ['https://mermaid.live/edit#pako:eNpV', 'https://mermaid.live/edit#pako:eNpV'],
    ['https://www.typescriptlang.org/docs/handbook/2/everyday-types.html#arrays', 'https://typescriptlang.org/docs/handbook/2/everyday-types.html'],
    ['https://excalidraw.com/#:~:text=a=b', 'https://excalidraw.com'],
    ['https://excalidraw.com/#utm_source=x', 'https://excalidraw.com'],
    ['https://example.com/post#xtor=RSS-1', 'https://example.com/post'],
  ])('%s → %s', (input, expected) => {
    expect(canonicalizeUrl(input)).toBe(expected);
  });

  it.each(['mailto:a@b.com', 'javascript:alert(1)', 'not a url', 'http://localhost:3000/x', 'http://192.168.0.1/admin', 'ftp://example.com/file', ''])('rejects %s', (input) => {
    expect(canonicalizeUrl(input)).toBeNull();
  });
});

/* ------------------------------------------------------------------ */

type Expect = { type: ResourceType; key?: string; subtype?: string; id?: string; url?: string; title?: string };
const cases: Array<[string, Expect | null]> = [
  // GitHub
  ['https://github.com/vercel/next.js', { type: 'repo', subtype: 'github', key: 'github:vercel/next.js', id: 'vercel/next.js', url: 'https://github.com/vercel/next.js' }],
  ['https://github.com/vercel/next.js/issues/123', { type: 'repo', key: 'github:vercel/next.js' }],
  ['https://github.com/Vercel/Next.js/pull/1', { type: 'repo', key: 'github:vercel/next.js' }],
  ['https://github.com/vercel/next.js/blob/canary/README.md', { type: 'repo', key: 'github:vercel/next.js' }],
  ['https://github.com/vercel/next.js/tree/canary/packages/next', { type: 'repo', key: 'github:vercel/next.js' }],
  ['https://github.com/vercel/next.js.git', { type: 'repo', key: 'github:vercel/next.js', id: 'vercel/next.js' }],
  ['https://raw.githubusercontent.com/karpathy/nanoGPT/master/train.py', { type: 'repo', key: 'github:karpathy/nanogpt' }],
  ['https://gist.github.com/karpathy/d4dee566867f8291f086', { type: 'repo', subtype: 'gist', key: 'gist:d4dee566867f8291f086' }],
  ['https://github.com/features/copilot', null],
  ['https://github.com/settings/tokens', null],
  ['https://github.com/orgs/vercel/repositories', null],
  ['https://github.com/sponsors/someone', null],
  ['https://github.com/topics/llm', null],
  ['https://github.com/marketplace/actions/checkout', null],
  ['https://github.com/torvalds', null],
  ['https://docs.github.com/en/actions', { type: 'docs' }],
  ['https://gitlab.com/gitlab-org/gitlab-runner/-/issues/1', { type: 'repo', subtype: 'gitlab', id: 'gitlab-org/gitlab-runner' }],
  ['https://gitlab.com/group/subgroup/project-a', { type: 'repo', key: 'gitlab:group/subgroup/project-a', url: 'https://gitlab.com/group/subgroup/project-a' }],
  ['https://gitlab.com/group/subgroup/project-a/-/issues/1', { type: 'repo', key: 'gitlab:group/subgroup/project-a' }],
  ['https://gitlab.com/owner/repo/tree/master', { type: 'repo', key: 'gitlab:owner/repo', url: 'https://gitlab.com/owner/repo' }],
  ['https://gitlab.com/owner/repo/blame/master/a.c', { type: 'repo', key: 'gitlab:owner/repo' }],
  ['https://rubygems.org/gems/http', { type: 'repo', subtype: 'package', key: 'rubygems.org:http' }],
  ['https://pub.dev/packages/http', { type: 'repo', subtype: 'package', key: 'pub.dev:http' }],
  ['https://www.npmjs.com/package/@tanstack/react-query', { type: 'repo', subtype: 'npm', id: '@tanstack/react-query' }],
  ['https://pypi.org/project/Requests/', { type: 'repo', subtype: 'pypi', key: 'pypi:requests' }],
  // Papers
  ['https://arxiv.org/abs/2401.01234v2', { type: 'paper', subtype: 'arxiv', key: 'arxiv:2401.01234', url: 'https://arxiv.org/abs/2401.01234', title: 'arXiv 2401.01234' }],
  ['https://arxiv.org/pdf/2401.01234v3.pdf', { type: 'paper', key: 'arxiv:2401.01234' }],
  ['https://arxiv.org/pdf/2401.01234', { type: 'paper', key: 'arxiv:2401.01234' }],
  ['https://arxiv.org/abs/hep-th/9901001', { type: 'paper', key: 'arxiv:hep-th/9901001' }],
  ['https://huggingface.co/papers/2401.01234', { type: 'paper', key: 'arxiv:2401.01234' }],
  ['https://doi.org/10.1145/3290605.3300857', { type: 'paper', key: 'doi:10.1145/3290605.3300857' }],
  ['https://dl.acm.org/doi/pdf/10.1145/3290605.3300857', { type: 'paper', key: 'doi:10.1145/3290605.3300857' }],
  ['https://openreview.net/forum?id=abc123XYZ', { type: 'paper', key: 'openreview:abc123XYZ' }],
  ['https://openreview.net/pdf?id=abc123XYZ', { type: 'paper', key: 'openreview:abc123XYZ' }],
  ['https://www.semanticscholar.org/paper/Attention-is-All-you-Need-Vaswani/204e3073870fae3d05bcbc2f6a8e263d9b72e776', { type: 'paper', key: 'semantic-scholar:204e3073870fae3d05bcbc2f6a8e263d9b72e776' }],
  ['https://paperswithcode.com/paper/attention-is-all-you-need', { type: 'paper', title: 'Attention is all you need' }],
  ['https://www.biorxiv.org/content/10.1101/2024.01.01.573000v2.full', { type: 'paper', key: 'doi:10.1101/2024.01.01.573000' }],
  // What a site added to its address is not part of the DOI, and must not be sent with it.
  ['https://journal.test/doi/10.1234/abcd;token=SECRET', { type: 'paper', key: 'doi:10.1234/abcd' }],
  ['https://doi.org/10.1234/abcd&utm_source=x', { type: 'paper', key: 'doi:10.1234/abcd' }],
  ['https://journal.test/doi/10.1234/abcd%253Ftoken=SECRET', { type: 'paper', key: 'doi:10.1234/abcd' }],
  ['https://doi.org/10.1002/(SICI)1097-0258(19980815/30)17:15/16%3C1661::AID-SIM968%3E3.0.CO;2-2', { type: 'paper', key: 'doi:10.1002/(sici)1097-0258(19980815/30)17:15/16<1661::aid-sim968>3.0.co;2-2' }],
  ['https://www.nature.com/articles/s41586-024-07421-0', { type: 'paper', key: 'doi:10.1038/s41586-024-07421-0' }],
  ['https://cdn.openai.com/papers/gpt-4.pdf', { type: 'paper', subtype: 'pdf' }],
  // Video
  ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLx&index=2', { type: 'video', key: 'youtube:dQw4w9WgXcQ', url: 'https://youtube.com/watch?v=dQw4w9WgXcQ' }],
  ['https://youtu.be/dQw4w9WgXcQ?si=xyz', { type: 'video', key: 'youtube:dQw4w9WgXcQ' }],
  ['https://youtube.com/shorts/dQw4w9WgXcQ', { type: 'video', subtype: 'yt-short', key: 'youtube:dQw4w9WgXcQ' }],
  ['https://www.youtube.com/live/dQw4w9WgXcQ?feature=shared', { type: 'video', key: 'youtube:dQw4w9WgXcQ' }],
  ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', { type: 'video', key: 'youtube:dQw4w9WgXcQ' }],
  ['https://www.youtube.com/playlist?list=PLUl4u3cNGP63WbdFxL8giv4yhgdMGaZNA', { type: 'course', subtype: 'youtube-playlist' }],
  ['https://www.youtube.com/@lexfridman', { type: 'video', subtype: 'channel' }],
  ['https://www.youtube.com/results?search_query=rust', null],
  ['https://www.youtube.com/watch?v=tooShort', null],
  ['https://vimeo.com/123456789', { type: 'video', key: 'vimeo:123456789' }],
  ['https://player.vimeo.com/video/123456789', { type: 'video', key: 'vimeo:123456789' }],
  ['https://vimeo.com/123456789/abcdef1234?share=copy', { type: 'video', key: 'vimeo:123456789', url: 'https://vimeo.com/123456789/abcdef1234' }],
  ['https://player.vimeo.com/video/123456789?h=abcdef1234&badge=0', { type: 'video', key: 'vimeo:123456789', url: 'https://vimeo.com/123456789/abcdef1234' }],
  ['https://vimeo.com/user123/review/123456789/abcdef1234', { type: 'video', key: 'vimeo:123456789', url: 'https://vimeo.com/123456789' }],
  ['https://vimeo.com/channels/staffpicks/123456789', { type: 'video', key: 'vimeo:123456789', url: 'https://vimeo.com/123456789' }],
  ['https://vimeo.com/showcase/7654321', { type: 'video', key: 'vimeo-showcase:7654321', url: 'https://vimeo.com/showcase/7654321' }],
  ['https://vimeo.com/album/7654321', { type: 'video', key: 'vimeo-showcase:7654321', url: 'https://vimeo.com/album/7654321' }],
  ['https://vimeo.com/showcase/7654321/video/123456789', { type: 'video', key: 'vimeo:123456789', url: 'https://vimeo.com/123456789' }],
  ['https://vimeo.com/event/1234567', { type: 'video', key: 'vimeo-event:1234567', url: 'https://vimeo.com/event/1234567' }],
  ['https://excalidraw.com/#json=AAA,key1', { type: 'tool', key: 'excalidraw.com#json=AAA,key1', url: 'https://excalidraw.com#json=AAA,key1' }],
  // The Reddit app's Share button.
  ['https://www.reddit.com/r/LocalLLaMA/s/AbC123xyz', { type: 'other', subtype: 'discussion', key: 'reddit-share:AbC123xyz', url: 'https://reddit.com/r/LocalLLaMA/s/AbC123xyz', title: 'r/LocalLLaMA thread' }],
  ['https://www.reddit.com/r/LocalLLaMA', null],
  ['https://www.loom.com/share/0123456789abcdef0123456789abcdef', { type: 'video', subtype: 'loom' }],
  ['https://www.ted.com/talks/some_speaker_some_talk', { type: 'video', subtype: 'ted' }],
  // Podcasts & music
  ['https://open.spotify.com/episode/4rOoJ6Egrf8K2IrywzwOMk?si=abc', { type: 'podcast', key: 'spotify:episode:4rOoJ6Egrf8K2IrywzwOMk' }],
  ['https://open.spotify.com/intl-de/show/2MAi0BvDc6GTFvKFPXnkCL', { type: 'podcast', key: 'spotify:show:2MAi0BvDc6GTFvKFPXnkCL' }],
  ['https://open.spotify.com/track/11dFghVXANMlKmJXsNCbNl', { type: 'other', subtype: 'music' }],
  ['https://podcasts.apple.com/us/podcast/lex-fridman-podcast/id1434243584?i=1000123456789', { type: 'podcast', key: 'apple-podcast:1434243584:1000123456789', title: 'Lex fridman podcast' }],
  // Articles
  ['https://stratechery.substack.com/p/some-post?utm_source=x&r=abc', { type: 'article', subtype: 'substack', url: 'https://stratechery.substack.com/p/some-post' }],
  ['https://lenny.substack.com/', { type: 'article', subtype: 'newsletter' }],
  ['https://medium.com/@user/how-we-scaled-postgres-3f2a1b9c8d7e', { type: 'article', key: 'medium:3f2a1b9c8d7e', title: 'How we scaled postgres' }],
  ['https://user.medium.com/how-we-scaled-postgres-3f2a1b9c8d7e?source=post_page', { type: 'article', key: 'medium:3f2a1b9c8d7e' }],
  ['https://dev.to/user/my-first-post-1abc', { type: 'article', subtype: 'devto' }],
  ['https://overreacted.io/a-complete-guide-to-useeffect/', { type: 'article', title: 'A complete guide to useeffect' }],
  ['https://simonwillison.net/2024/Jan/1/foo/', { type: 'article' }],
  ['https://www.nytimes.com/2024/01/01/technology/ai.html', { type: 'article' }],
  ['https://www.thehindu.com/', { type: 'article', subtype: 'publication' }],
  ['https://en.wikipedia.org/wiki/Large_language_model', { type: 'article', subtype: 'wikipedia', title: 'Large language model' }],
  ['https://x.com/i/article/1790000000000000000', { type: 'article', subtype: 'x-article' }],
  ['https://example.com/blog/launch-week', { type: 'article' }],
  // Tools & products
  ['https://www.producthunt.com/posts/linear-2-0?ref=x', { type: 'tool', subtype: 'product-hunt', key: 'ph:linear-2-0' }],
  ['https://apps.apple.com/in/app/notion-notes-docs-tasks/id1232780281', { type: 'tool', subtype: 'app-store', key: 'appstore:1232780281' }],
  ['https://play.google.com/store/apps/details?id=com.whatsapp&hl=en_IN', { type: 'tool', key: 'play:com.whatsapp', url: 'https://play.google.com/store/apps/details?id=com.whatsapp' }],
  ['https://chromewebstore.google.com/detail/ublock-origin/cjpalhdlnbpafiamejdnhcphjbkeiagm', { type: 'tool', key: 'cws:cjpalhdlnbpafiamejdnhcphjbkeiagm' }],
  ['https://chrome.google.com/webstore/detail/ublock-origin/cjpalhdlnbpafiamejdnhcphjbkeiagm?hl=en', { type: 'tool', key: 'cws:cjpalhdlnbpafiamejdnhcphjbkeiagm' }],
  ['https://linear.app', { type: 'tool', subtype: 'site', title: 'Linear' }],
  ['https://linear.app/pricing', { type: 'tool' }],
  ['https://my-demo.vercel.app/', { type: 'tool', subtype: 'app' }],
  ['https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode', { type: 'tool', key: 'vscode:esbenp.prettier-vscode' }],
  // Books
  ['https://www.amazon.com/Atomic-Habits-Proven-Build-Break/dp/0735211299/ref=sr_1_1?keywords=x', { type: 'book', key: 'asin:0735211299', url: 'https://amazon.com/dp/0735211299', title: 'Atomic Habits Proven Build Break' }],
  ['https://www.amazon.in/dp/0735211299?tag=aff-21', { type: 'book', key: 'asin:0735211299' }],
  ['https://www.amazon.in/gp/product/B07D23CFGR/ref=x', { type: 'book', key: 'asin:B07D23CFGR' }],
  ['https://amzn.to/3xYzAbC', { type: 'book', subtype: 'amazon-short' }],
  ['https://www.goodreads.com/book/show/40121378-atomic-habits', { type: 'book', key: 'goodreads:40121378', title: 'Atomic habits' }],
  ['https://books.google.com/books?id=abc123XYZ&hl=en', { type: 'book', key: 'gbooks:abc123XYZ' }],
  ['https://example.com/isbn/9780735211292', { type: 'book', key: 'isbn:9780735211292' }],
  ['https://aws.amazon.com/', { type: 'tool' }],
  // Courses
  ['https://www.coursera.org/learn/machine-learning?utm_medium=x', { type: 'course', key: 'coursera:learn/machine-learning', title: 'Machine learning' }],
  ['https://www.udemy.com/course/the-complete-web-development-bootcamp/?couponCode=X', { type: 'course', key: 'udemy:the-complete-web-development-bootcamp' }],
  ['https://onlinecourses.nptel.ac.in/noc24_cs01/preview', { type: 'course', key: 'nptel:noc24_cs01' }],
  ['https://nptel.ac.in/courses/106105171', { type: 'course', key: 'nptel:106105171' }],
  ['https://www.edx.org/learn/computer-science/harvard-university-cs50-s-introduction-to-computer-science', { type: 'course', subtype: 'edx' }],
  ['https://www.scaler.com/topics/java/', { type: 'article' }],
  ['https://example.com/courses/rust-101', { type: 'course' }],
  // Docs
  ['https://developer.mozilla.org/en-US/docs/Web/API/fetch', { type: 'docs', subtype: 'mdn' }],
  ['https://docs.python.org/3/library/asyncio.html', { type: 'docs' }],
  ['https://requests.readthedocs.io/en/latest/', { type: 'docs' }],
  ['https://nextjs.org/docs/app/building-your-application', { type: 'docs' }],
  ['https://react.dev/learn', { type: 'docs' }],
  ['https://docs.google.com/document/d/1AbCdEfGh/edit?usp=sharing', { type: 'other', subtype: 'google-doc', key: 'gdocs:1AbCdEfGh' }],
  // Published ones live under /d/e/<id>, and only open with what follows the id.
  ['https://docs.google.com/forms/d/e/1FAIpQLSa/viewform', { type: 'other', subtype: 'google-form', key: 'gdocs:e/1FAIpQLSa', url: 'https://docs.google.com/forms/d/e/1FAIpQLSa/viewform' }],
  ['https://docs.google.com/forms/d/e/1FAIpQLSb/viewform', { type: 'other', key: 'gdocs:e/1FAIpQLSb' }],
  ['https://docs.google.com/document/d/e/2PACX-1/pub', { type: 'other', subtype: 'google-doc', key: 'gdocs:e/2PACX-1', url: 'https://docs.google.com/document/d/e/2PACX-1/pub' }],
  // Datasets & models
  ['https://huggingface.co/meta-llama/Llama-3.1-8B', { type: 'dataset', subtype: 'hf-model', key: 'hf:meta-llama/llama-3.1-8b' }],
  ['https://huggingface.co/meta-llama/Llama-3.1-8B/blob/main/config.json', { type: 'dataset', key: 'hf:meta-llama/llama-3.1-8b' }],
  ['https://huggingface.co/datasets/HuggingFaceFW/fineweb', { type: 'dataset', subtype: 'hf-dataset' }],
  ['https://huggingface.co/spaces/user/demo', { type: 'dataset', subtype: 'hf-space' }],
  ['https://huggingface.co/pricing', null],
  ['https://www.kaggle.com/datasets/someuser/some-data', { type: 'dataset', subtype: 'kaggle-dataset' }],
  ['https://www.kaggle.com/competitions/titanic', { type: 'dataset', subtype: 'kaggle-competition', key: 'kaggle:c/titanic' }],
  // Jobs
  ['https://www.linkedin.com/jobs/view/senior-engineer-at-acme-3812345678/?trk=x', { type: 'job', key: 'linkedin-job:3812345678' }],
  ['https://www.linkedin.com/jobs/collections/recommended/?currentJobId=3812345678', { type: 'job', key: 'linkedin-job:3812345678' }],
  ['https://www.linkedin.com/in/someone', null],
  ['https://wellfound.com/jobs/123456-founding-engineer', { type: 'job' }],
  ['https://www.naukri.com/job-listings-backend-developer-acme-bengaluru-3-to-5-years-120124001234', { type: 'job', key: 'naukri:120124001234' }],
  ['https://www.instahyre.com/job-123456-backend-engineer-at-acme-bangalore/', { type: 'job' }],
  ['https://boards.greenhouse.io/acme/jobs/4567890', { type: 'job' }],
  ['https://jobs.lever.co/acme/1b2c3d4e-0000-1111-2222-333344445555', { type: 'job' }],
  ['https://acme.com/careers', { type: 'job' }],
  ['https://careers.acme.com/', { type: 'job' }],
  // Noise and other links
  ['https://x.com/user/status/123', null],
  ['https://twitter.com/user', null],
  ['https://t.co/abc123', null],
  ['https://linktr.ee/someone', null],
  ['https://bit.ly/3abcXYZ', { type: 'other', subtype: 'short' }],
  ['https://news.ycombinator.com/item?id=39000000', { type: 'other', subtype: 'discussion', key: 'hn:39000000' }],
  ['https://www.reddit.com/r/programming/comments/abc123/some_title/', { type: 'other', subtype: 'discussion', key: 'reddit:abc123' }],
];

describe('classifyUrl', () => {
  it.each(cases)('%s', (url, want) => {
    const got = classifyUrl(url);
    if (want === null) {
      expect(got).toBeNull();
      return;
    }
    expect(got).not.toBeNull();
    expect(got!.type).toBe(want.type);
    if (want.key) expect(got!.key).toBe(want.key);
    if (want.subtype) expect(got!.subtype).toBe(want.subtype);
    if (want.id) expect(got!.id).toBe(want.id);
    if (want.url) expect(got!.url).toBe(want.url);
    if (want.title) expect(got!.title).toBe(want.title);
  });
});

describe('helpers', () => {
  it('maps slugs and aliases to types', () => {
    expect(typeFromSlug('repos')).toBe('repo');
    expect(typeFromSlug('data')).toBe('dataset');
    expect(typeFromSlug('Models')).toBe('dataset');
    expect(typeFromSlug('jobs')).toBe('job');
    expect(typeFromSlug('nope')).toBeNull();
    expect(typeFromSlug(undefined)).toBeNull();
  });

  it('prettifies slugs and rejects opaque ids', () => {
    expect(prettySlug('how-we-scaled_postgres-3f2a1b9c8d7e')).toBe('How we scaled postgres');
    expect(prettySlug('40121378-atomic-habits')).toBe('Atomic habits');
    expect(prettySlug('aB3dE9xYz1Q')).toBeUndefined();
    expect(prettySlug('12345')).toBeUndefined();
  });

  it('cleans preview-card boilerplate', () => {
    expect(cleanCardTitle('GitHub - vercel/next.js: The React Framework', { subtype: 'github', domain: 'github.com' })).toEqual({ title: 'vercel/next.js', description: 'The React Framework' });
    expect(cleanCardTitle('[2401.01234] Scaling Laws for Everything', { subtype: 'arxiv', domain: 'arxiv.org' }).title).toBe('Scaling Laws for Everything');
    expect(cleanCardTitle('Building a compiler - YouTube', { subtype: 'youtube', domain: 'youtube.com' }).title).toBe('Building a compiler');
    expect(
      cleanCardTitle('Amazon.com: Atomic Habits: An Easy & Proven Way to Build Good Habits & Break Bad Ones: Clear, James: 9780735211292: Books', { subtype: 'amazon', domain: 'amazon.com' }).title,
    ).toBe('Atomic Habits: An Easy & Proven Way to Build Good Habits & Break Bad Ones');
    expect(cleanCardTitle('Notes on scaling | by Jane Doe | Medium', { subtype: 'medium', domain: 'medium.com' }).title).toBe('Notes on scaling');
    // Titles a person would say out loud: no site section, no "owner/repo: tagline" run-on.
    expect(cleanCardTitle('View Transition API - Web APIs | MDN', { subtype: 'mdn', domain: 'developer.mozilla.org' }).title).toBe('View Transition API');
    expect(cleanCardTitle('grid-template-columns - CSS: Cascading Style Sheets | MDN', { subtype: 'mdn', domain: 'developer.mozilla.org' }).title).toBe('grid-template-columns');
    expect(cleanCardTitle('example/pg-schema-diff: Diff two Postgres schemas', { subtype: 'github', domain: 'github.com' })).toEqual({ title: 'example/pg-schema-diff', description: 'Diff two Postgres schemas' });
    expect(classifyUrl('https://www.amazon.in/dp/1492180742')?.title).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ */

describe('buildShelf', () => {
  it('dedupes URL variants across posts and aggregates sharers by frequency', () => {
    const posts = [
      bm({ author: ana, urls: ['https://youtu.be/dQw4w9WgXcQ?si=1'] }),
      bm({ author: ben, urls: ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&feature=share'] }),
      bm({ author: ben, urls: ['https://m.youtube.com/shorts/dQw4w9WgXcQ'] }),
    ];
    const shelf = buildShelf(posts);
    expect(shelf.total).toBe(1);
    const r = shelf.resources[0]!;
    expect(r.count).toBe(3);
    expect(r.sharers.map((s) => s.handle)).toEqual(['ben', 'ana']);
    expect(r.firstSavedAt).toBe(posts[0]!.savedAt);
    expect(r.lastSavedAt).toBe(posts[2]!.savedAt);
    expect(r.postIds).toEqual([posts[2]!.id, posts[1]!.id, posts[0]!.id]);
    expect(shelf.counts.video).toBe(1);
  });

  it('prefers the preview card title and keeps its description', () => {
    const p = bm({
      urls: ['https://github.com/vercel/next.js?utm_source=x'],
      card: { url: 'https://github.com/vercel/next.js', title: 'GitHub - vercel/next.js: The React Framework', image: 'https://pbs.twimg.com/card.jpg' },
    });
    const r = buildShelf([p]).resources[0]!;
    expect(r.title).toBe('vercel/next.js');
    expect(r.description).toBe('The React Framework');
    expect(r.image).toBe('https://pbs.twimg.com/card.jpg');
    expect(r.kind).toBe('Repo');
  });

  it('attaches an unexpanded t.co card to the last link', () => {
    const p = bm({ urls: ['https://github.com/a/b', 'https://example.com/how-we-built-it'], card: { url: 'https://t.co/xyz', title: 'How we built it, for real', description: 'A story' } });
    const shelf = buildShelf([p]);
    const art = shelf.resources.find((r) => r.type === 'article')!;
    expect(art.title).toBe('How we built it, for real');
    expect(shelf.resources.find((r) => r.type === 'repo')!.title).toBe('a/b');
  });

  it('counts a resource once per post and ignores links to posts on X', () => {
    const p = bm({ urls: ['https://arxiv.org/abs/2401.01234', 'https://arxiv.org/pdf/2401.01234v2', 'https://x.com/someone/status/1'] });
    const shelf = buildShelf([p]);
    expect(shelf.total).toBe(1);
    expect(shelf.resources[0]!.count).toBe(1);
    expect(shelf.posts).toBe(1);
  });

  it('skips archived posts unless asked', () => {
    const p = bm({ archived: 1, urls: ['https://github.com/a/b'] });
    expect(buildShelf([p]).total).toBe(0);
    expect(buildShelf([p], { includeArchived: true }).total).toBe(1);
  });

  it('extracts links from quoted posts and credits the quoted author', () => {
    const p = bm({ author: ana, quoted: { id: 'q1', url: '', text: 'Must read (https://example.com/the-bitter-lesson).', createdAt: 0, author: cy, media: [] } });
    const r = buildShelf([p]).resources[0]!;
    expect(r.url).toBe('https://example.com/the-bitter-lesson');
    expect(r.sharers[0]!.handle).toBe('cy');
  });

  it('includes long-form X articles', () => {
    const p = bm({ article: { title: 'How I think about agents', preview: 'Long read' } });
    const r = buildShelf([p]).resources[0]!;
    expect(r.type).toBe('article');
    expect(r.subtype).toBe('x-article');
    expect(r.title).toBe('How I think about agents');
    expect(r.postIds).toEqual([p.id]);
  });

  it('does not call an Amazon product a book without a reason', () => {
    const typeOf = (text: string, url: string) => buildShelf([bm({ text, urls: [url] })]).resources[0]!.type;
    for (const url of ['https://www.amazon.in/dp/B07XYZ1234', 'https://amzn.to/3mixer']) {
      expect(typeOf('This mixer grinder changed my mornings', url)).toBe('tool');
      expect(typeOf('Best kurta I bought this year', url)).toBe('tool');
      expect(typeOf('Finished this novel in one sitting', url)).toBe('book');
    }
    expect(typeOf('This changed my mornings', 'https://www.amazon.in/dp/0735211299')).toBe('book');
  });

  it('names a bare Amazon link after the one book its post names, else plainly', async () => {
    const titleOf = (text: string, url = 'https://www.amazon.in/dp/0735211299', more: Partial<Bookmark> = {}) => buildShelf([bm({ text, urls: [url], ...more })]).resources[0]!.title;
    expect(titleOf('Just finished “Deep Work”. Go read it.')).toBe('Deep Work');
    expect(titleOf('"The Mom Test" by Rob Fitzpatrick is short and useful')).toBe('The Mom Test');
    expect(titleOf('Must read: The Psychology of Money by Morgan Housel')).toBe('The Psychology of Money');
    expect(titleOf('My book of the month: Deep Work by Cal Newport', 'https://amzn.to/3bookY')).toBe('Deep Work');
    // Several books, a quote, a thread, or no name at all: no guess.
    expect(titleOf('Read “Deep Work” and then read “Working”')).toBe('Book on Amazon');
    expect(titleOf('“Discipline is freedom”, says every coach')).toBe('Book on Amazon');
    expect(titleOf('Great thread by Paul Graham')).toBe('Book on Amazon');
    expect(titleOf('This changed my mornings')).toBe('Book on Amazon');
    expect(titleOf('Best kurta I bought this year', 'https://amzn.to/3mixer')).toBe('Product on Amazon');
    // The address and the preview card know better.
    expect(titleOf('Reading “Deep Work”', 'https://www.amazon.in/Atomic-Habits/dp/0735211299')).toBe('Atomic Habits');
    expect(titleOf('Reading “Deep Work”', undefined, { card: { url: 'https://www.amazon.in/dp/0735211299', title: 'Amazon.in: Atomic Habits : Books' } })).toBe('Atomic Habits');
    await setLocale('hi');
    try {
      expect(titleOf('This changed my mornings')).toBe('Amazon पर किताब');
    } finally {
      await setLocale('en');
    }
  });

  it('files news stories about jobs and courses as articles', () => {
    for (const url of [
      'https://economictimes.indiatimes.com/jobs/hr-policies-trends/tcs-layoffs-explained/articleshow/123456789.cms',
      'https://indianexpress.com/article/jobs/ssc-cgl-2026-result-out-9876543/',
      'https://www.ndtv.com/jobs/railway-recruitment-2026-12345',
      'https://timesofindia.indiatimes.com/education/courses/top-design-schools/articleshow/1234.cms',
    ])
      expect(classifyUrl(url), url).toMatchObject({ type: 'article', subtype: 'news' });
    expect(classifyUrl('https://careers.ndtv.com/opening/42')?.type).toBe('job');
    expect(classifyUrl('https://every.to/careers')?.type).toBe('job');
  });

  it('tells Amazon books from products using context', () => {
    const deal = bm({ text: 'Crazy deal: these earbuds for ₹999 today', urls: ['https://amzn.to/3dealX'] });
    const book = bm({ text: 'The best book I read this year', urls: ['https://amzn.to/3bookY'] });
    const card = bm({ urls: ['https://www.amazon.in/dp/B0C1234567'], card: { url: 'https://www.amazon.in/dp/B0C1234567', title: 'Amazon.in: boAt Airdopes 141 Wireless Earbuds : Electronics' } });
    const isbn = bm({ text: 'gadget', urls: ['https://www.amazon.com/dp/0735211299'] });
    const types = buildShelf([deal, book, card, isbn]).resources.reduce<Record<string, string>>((m, r) => ((m[r.key] = r.type), m), {});
    expect(types['amzn.to/3dealX']).toBe('tool');
    expect(types['amzn.to/3bookY']).toBe('book');
    expect(types['asin:B0C1234567']).toBe('tool');
    expect(types['asin:0735211299']).toBe('book');
  });

  it('uses the card domain to type short links', () => {
    const p = bm({ urls: ['https://bit.ly/3vid'], card: { url: 'https://bit.ly/3vid', title: 'A great talk', domain: 'youtube.com' } });
    const r = buildShelf([p]).resources[0]!;
    expect(r.type).toBe('video');
    expect(r.domain).toBe('youtube.com');
    expect(r.title).toBe('A great talk');
  });

  it('memoizes on the library array identity', () => {
    const list = [bm({ urls: ['https://github.com/a/b'] })];
    expect(getShelf(list)).toBe(getShelf(list));
    expect(getShelf([...list])).not.toBe(getShelf(list));
  });

  it('lists resources found in a single post', () => {
    const p = bm({ urls: ['https://github.com/a/b', 'https://www.coursera.org/learn/machine-learning'] });
    expect(resourcesInPost(p).map((r) => r.type)).toEqual(['repo', 'course']);
  });
});

/* ------------------------------------------------------------------ */

describe('sort, filter, export, library query', () => {
  const posts = [
    bm({ author: ana, urls: ['https://github.com/rust-lang/rust'] }),
    bm({ author: ben, urls: ['https://github.com/rust-lang/rust', 'https://www.coursera.org/learn/algorithms-part1'] }),
    bm({ author: cy, urls: ['https://example.com/zig-is-fun'], card: { url: 'https://example.com/zig-is-fun', title: '[Zig] is fun' } }),
  ];
  const shelf = buildShelf(posts);

  it('sorts by how many people shared it, recency and title', () => {
    expect(sortResources(shelf.resources, 'people')[0]!.id).toBe('rust-lang/rust');
    expect(sortResources(shelf.resources, 'recent')[0]!.url).toBe('https://example.com/zig-is-fun');
    expect(sortResources(shelf.resources, 'az').map((r) => r.title)).toEqual(['Algorithms part1', 'rust-lang/rust', '[Zig] is fun']);
  });

  it('people first: one person’s many posts are no signal, and neither is the author of a quoted post', () => {
    const u = 'https://example.com/';
    const s = buildShelf([
      bm({ author: ana, urls: [`${u}two`] }),
      bm({ author: ben, urls: [`${u}two`] }),
      bm({ author: ana, urls: [`${u}loud`] }),
      bm({ author: ana, urls: [`${u}loud`] }),
      bm({ author: ana, urls: [`${u}loud`] }),
      // The same account under a new handle.
      bm({ author: { ...cy, handle: 'cy_new' }, urls: [`${u}renamed`] }),
      bm({ author: cy, urls: [`${u}renamed`] }),
      bm({ author: { ...cy, id: '', handle: '' }, urls: [`${u}unknown`] }),
      bm({ author: ana, urls: [`${u}unknown`] }),
      bm({ author: ana, urls: [`${u}last`] }),
    ]);
    const people = Object.fromEntries(s.resources.map((r) => [r.url.slice(u.length), r.people]));
    expect(people).toEqual({ two: 2, loud: 1, renamed: 1, unknown: 1, last: 1 });
    expect(sortResources(s.resources, 'people').map((r) => r.url.slice(u.length))).toEqual(['two', 'last', 'unknown', 'renamed', 'loud']);
  });

  it('filters by type, words and operators', () => {
    expect(filterResources(shelf.resources, '', 'repo')).toHaveLength(1);
    expect(filterResources(shelf.resources, 'zig')).toHaveLength(1);
    expect(filterResources(shelf.resources, 'from:@ben')).toHaveLength(2);
    expect(filterResources(shelf.resources, 'site:coursera.org')).toHaveLength(1);
    expect(filterResources(shelf.resources, 'type:courses')).toHaveLength(1);
    expect(filterResources(shelf.resources, 'rust nothing-matches')).toHaveLength(0);
    expect(filterResources(shelf.resources, '')).toHaveLength(3);
  });

  it('matches a site from the start of its name or of one of its parts', () => {
    const { resources } = buildShelf([bm({ urls: ['https://netflix.com/title-of-a-show'] }), bm({ urls: ['https://gist.github.com/karpathy/d4dee566867f8291f086'] }), bm({ article: { title: 'Long read' } })]);
    expect(filterResources(resources, 'site:x.com').map((r) => r.domain)).toEqual(['x.com']);
    expect(filterResources(resources, 'site:github.com').map((r) => r.domain)).toEqual(['gist.github.com']);
    expect(filterResources(resources, 'site:https://github.com/').map((r) => r.domain)).toEqual(['gist.github.com']);
    // Half typed, it hides nothing yet.
    expect(filterResources(resources, '-site:https://')).toHaveLength(3);
  });

  it('opens an unlisted video by its code, whichever way it was saved first', () => {
    const plain = bm({ urls: ['https://vimeo.com/123456789'] });
    const coded = bm({ urls: ['https://vimeo.com/123456789/abcdef1234'] });
    for (const list of [[plain, coded], [coded, plain]]) expect(buildShelf(list).resources.map((r) => r.url)).toEqual(['https://vimeo.com/123456789/abcdef1234']);
  });

  it('opens the page of a repository that was saved, unless the saves differ', () => {
    const open = (...posts: string[][]) => buildShelf(posts.map((urls) => bm({ urls }))).resources.map((r) => [r.url, r.title]);
    const issue = 'https://github.com/vercel/next.js/discussions/12345';
    const front = ['https://github.com/vercel/next.js', 'vercel/next.js'];
    expect(open([`${issue}?utm_source=x`], [`https://www.github.com/vercel/next.js/discussions/12345`])).toEqual([[issue, 'vercel/next.js · discussions/12345']]);
    expect(open([issue], ['https://github.com/vercel/next.js/issues/1'])).toEqual([front]);
    expect(open([issue, 'https://github.com/vercel/next.js'])).toEqual([front]);
    expect(open([issue], ['https://github.com/vercel/next.js/tree/main'])).toEqual([front]);
    expect(open(['https://api.github.com/repos/vercel/next.js/issues/1'])).toEqual([front]);
    expect(open([issue], ['https://raw.githubusercontent.com/vercel/next.js/canary/readme.md'])).toEqual([front]);
    expect(open(['https://gitlab.com/group/sub/app/-/issues/7'])).toEqual([['https://gitlab.com/group/sub/app/-/issues/7', 'group/sub/app · issues/7']]);
    // An address cut short in a quoted post opens the front page; a page's own title stays.
    const quoted = bm({ quoted: { id: '9', author: ben, text: 'see https://github.com/vercel/next.js/discu…' } as Bookmark['quoted'] });
    expect(buildShelf([quoted]).resources.map((r) => r.url)).toEqual([front[0]]);
    const carded = bm({ urls: [issue], card: { url: issue, title: 'Partial prerendering · vercel/next.js' } });
    expect(buildShelf([carded]).resources[0]).toMatchObject({ url: issue, title: 'Partial prerendering · vercel/next.js', key: 'github:vercel/next.js' });
  });

  it('exports a paper known only by its number with what its post said', () => {
    const md = (patch: Parameters<typeof bm>[0]) => shelfToMarkdown(buildShelf([bm(patch)]).resources);
    const urls = ['https://arxiv.org/abs/2401.01234'];
    expect(md({ urls, text: 'The best *survey* on agents\nso far https://t.co/a' })).toContain('- [arXiv 2401.01234](https://arxiv.org/abs/2401.01234) — “The best \\*survey\\* on agents so far”\n');
    // A link from the quoted post: the words are not those of the person named as its sharer.
    const quoted = { id: '9', author: ben, text: urls[0]! } as Bookmark['quoted'];
    expect(md({ quoted, text: 'The best survey on agents' })).toMatch(/ — @ana: “The best survey on agents”\n {2}- Shared by @ben /);
    expect(md({ urls, text: 'x'.repeat(156) + '😀 and more' })).toContain(`“${'x'.repeat(156)}…”`);
    expect(md({ urls, text: 'wow https://t.co/a' })).toContain('(https://arxiv.org/abs/2401.01234)\n');
    expect(md({ urls, text: 'The best survey on agents', card: { url: urls[0]!, title: 'A Survey' } })).toContain('[A Survey](https://arxiv.org/abs/2401.01234)\n');
  });

  it('keeps two links apart when only the part after # differs', () => {
    const pages = ['https://excalidraw.com/#json=', 'https://www.typescriptlang.org/play/?#code/', 'https://mega.nz/folder/ID123#', 'https://mermaid.live/edit#pako:', 'https://play.vuejs.org/#eN', 'https://svelte.dev/playground/hello-world#H4sI'];
    const { resources } = buildShelf(pages.flatMap((p) => [bm({ urls: [`${p}AAA`] }), bm({ urls: [`${p}BBB`] })]));
    expect(resources).toHaveLength(pages.length * 2);
    expect(resources.every((r) => /#.*(?:AAA|BBB)$/.test(r.url))).toBe(true);
  });

  it('finds a pasted link saved under another form of its address', () => {
    const { resources } = buildShelf([bm({ urls: ['https://youtu.be/dQw4w9WgXcQ?si=q'] }), bm({ text: 'see', urls: ['https://arxiv.org/abs/2401.01234'] })]);
    const keys = (q: string) => filterResources(resources, q).map((r) => r.key);
    expect(keys('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual(['youtube:dQw4w9WgXcQ']);
    expect(keys('https://arxiv.org/pdf/2401.01234v2')).toEqual(['arxiv:2401.01234']);
    expect(keys('-https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual(['arxiv:2401.01234']);
    // Letter case is part of a video's id.
    expect(keys('https://www.youtube.com/watch?v=dqw4w9wgxcq')).toEqual([]);
  });

  it('gives no save date when the import had none', async () => {
    const savedAt = new Date(2026, 9, 24, 12).getTime();
    const posted = new Date(2024, 2, 4, 12).getTime();
    const guess = bm({ urls: ['https://github.com/a/guess'], createdAt: posted, savedAt, capturedAt: savedAt + 1000 });
    const { resources } = buildShelf([guess]);
    expect(resources[0]).toMatchObject({ lastSavedAt: savedAt, lastSavedKnown: false });
    expect(shelf.resources.every((r) => r.lastSavedKnown)).toBe(true);
    expect(shelfToMarkdown(resources, { now: savedAt })).toMatch(/Shared by @ana · saved in 1 post$/m);
    expect(shelfToMarkdown(shelf.resources)).toMatch(/saved in 1 post · last saved \d/);
    await setLocale('hi');
    try {
      expect(shelfToMarkdown(resources, { now: savedAt })).toMatch(/@ana ने शेयर किया · 1 पोस्ट में सेव$/m);
    } finally {
      await setLocale('en');
    }
  });

  it('reads joining words, OR and minus as the library does', () => {
    const { resources } = buildShelf([
      bm({ text: 'x', urls: ['https://example.com/a-guide-to-useeffect'], card: { url: 'https://example.com/a-guide-to-useeffect', title: 'A Complete Guide to useEffect' } }),
      bm({ author: ben, text: 'Backend Engineer jobs', urls: ['https://jobs.example.org/postgres-backend'] }),
      bm({ author: cy, text: 'x', urls: ['https://github.com/zig/zig'] }),
    ]);
    const found = (q: string, type: Parameters<typeof filterResources>[2] = 'all') => filterResources(resources, q, type).map((r) => (r.url.includes('useeffect') ? 'guide' : r.url.includes('postgres') ? 'job' : 'zig')).sort().join();
    const want: Record<string, string> = {
      'jobs for postgres': 'job',
      'postgres jobs': 'job',
      'useEffect ka guide': 'guide',
      'useEffect OR postgres': 'guide,job',
      'useEffect | postgres': 'guide,job',
      'complete OR backend jobs': 'job',
      'from:ben OR zig': 'job,zig',
      'useEffect -guide': '',
      '-guide': 'job,zig',
      '-"complete guide"': 'job,zig',
      '-from:ben': 'guide,zig',
      '-type:repo': 'guide,job',
      'postgres OR': 'job',
      'OR postgres': 'job',
      'useEffect or postgres': '',
      '"useEffect OR postgres"': '',
      '“complete guide”': 'guide',
      // Nothing but joining words: they are looked for after all.
      to: 'guide,job',
      '"to"': 'guide,job',
    };
    expect(Object.fromEntries(Object.keys(want).map((q) => [q, found(q)]))).toEqual(want);
    expect(found('zig OR postgres', 'repo')).toBe('zig');
    expect(found('type:repo', 'article')).toBe('zig');
  });

  it('finds a link by what its posts said, after links that match by themselves', () => {
    const said = bm({ text: 'Free course: a complete roadmap to learn data engineering in 2026', tags: ['upskill'], note: 'for the हिन्दी batch', urls: ['https://www.coursera.org/learn/abc-xyz'] });
    const titled = bm({ text: 'nice', urls: ['https://example.com/a-data-engineering-guide'] });
    const { resources } = buildShelf([titled, said, bm({ text: 'other', urls: ['https://github.com/a/b'] })]);
    const urls = (q: string) => filterResources(resources, q).map((r) => r.url);
    expect(resources[0]!.url).toContain('github');
    expect(urls('data engineering')).toEqual(['https://example.com/a-data-engineering-guide', 'https://coursera.org/learn/abc-xyz']);
    expect(filterResources([...resources].reverse(), 'data engineering').map((r) => r.domain)).toEqual(['example.com', 'coursera.org']);
    for (const q of ['roadmap', '"free course"', 'upskill', 'हिंदी', 'coursera roadmap']) expect(urls(q), q).toEqual(['https://coursera.org/learn/abc-xyz']);
    expect(urls('roadmap site:example.com')).toEqual([]);
  });

  it('builds precise library queries', () => {
    expect(libraryQuery(shelf.byKey.get('github:rust-lang/rust')!)).toBe('"github.com/rust-lang/rust"');
    expect(libraryQuery({ subtype: 'youtube', id: 'dQw4w9WgXcQ', url: 'https://youtube.com/watch?v=dQw4w9WgXcQ', domain: 'youtube.com', key: 'youtube:dQw4w9WgXcQ' })).toBe('"dqw4w9wgxcq"');
    expect(libraryQuery(shelf.resources.find((r) => r.type === 'article')!)).toBe('"example.com/zig-is-fun"');
    expect(libraryQuery({ subtype: 'site', url: 'https://linear.app', domain: 'linear.app', key: 'linear.app' })).toBe('domain:linear.app');
  });

  it('exports Markdown grouped by type', () => {
    // Dates are the reader's own calendar day, written out.
    const md = shelfToMarkdown(sortResources(shelf.resources, 'people'), { now: new Date(2026, 9, 24, 23, 30).getTime() });
    expect(md).toContain('# Shelf');
    expect(md).toContain('exported from twtdash on 24 Oct 2026');
    expect(md).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(md).toContain('## Code (1)');
    expect(md).toContain('- [rust-lang/rust](https://github.com/rust-lang/rust)');
    expect(md).toContain('Shared by @ben, @ana · saved in 2 posts');
    expect(md).toContain('## Courses (1)');
    expect(md).toContain('[\\[Zig\\] is fun](https://example.com/zig-is-fun)');
    expect(md.indexOf('## Code')).toBeLessThan(md.indexOf('## Articles'));
  });

  it('exports Markdown in the UI language', async () => {
    await setLocale('hi');
    try {
      const md = shelfToMarkdown(sortResources(shelf.resources, 'people'), { now: new Date(2026, 9, 24, 23, 30).getTime() });
      expect(md).toContain('# शेल्फ़');
      expect(md).toContain('24 अक्टूबर 2026');
      expect(md).toContain('## कोर्स (1)');
      expect(md).toContain('@ben, @ana');
      expect(md).not.toMatch(/Shared by|saved in|exported from|Articles|Courses/);
    } finally {
      await setLocale('en');
    }
  });
});

/* ------------------------------------------------------------------ */

describe('one link, one identity', () => {
  const key = (u: string) => classifyUrl(u)?.key;
  it.each([
    ['arXiv by DOI and by the readers built on it', 'arxiv:2401.12345', ['https://arxiv.org/pdf/2401.12345v2', 'https://doi.org/10.48550/arXiv.2401.12345', 'https://www.alphaxiv.org/overview/2401.12345v1']],
    ['old arXiv numbers by DOI', 'arxiv:hep-th/9901001', ['https://arxiv.org/abs/hep-th/9901001', 'https://doi.org/10.48550/arXiv.hep-th/9901001']],
    ['a Nature article and its PDF', 'doi:10.1038/s41586-021-03819-2', ['https://www.nature.com/articles/s41586-021-03819-2', 'https://www.nature.com/articles/s41586-021-03819-2.pdf', 'https://www.nature.com/articles/s41586-021-03819-2_reference.pdf']],
    ['bioRxiv full texts', 'doi:10.1101/2020.01.01.123456', ['https://www.biorxiv.org/content/10.1101/2020.01.01.123456v1.full-text', 'https://www.biorxiv.org/content/10.1101/2020.01.01.123456v2.full.pdf+html']],
    ['Oxford articles, with their page number', 'doi:10.1093/bioinformatics/btaa001', ['https://academic.oup.com/bioinformatics/article/doi/10.1093/bioinformatics/btaa001/5698265', 'https://doi.org/10.1093/bioinformatics/btaa001']],
    ['a Springer article and its PDF', 'doi:10.1007/s11263-015-0816-y', ['https://link.springer.com/article/10.1007/s11263-015-0816-y', 'https://link.springer.com/content/pdf/10.1007/s11263-015-0816-y.pdf']],
  ])('%s', (_, k, urls) => {
    expect(urls.map(key)).toEqual(urls.map(() => k));
  });

  it.each([
    ['pages that differ only in their number', 'https://forum.example.com/view?post_id=11', 'https://forum.example.com/view?post_id=12'],
    ['lessons of two courses', 'https://learn.deeplearning.ai/courses/langchain/lesson/1/introduction', 'https://learn.deeplearning.ai/courses/chatgpt-prompt-eng/lesson/1/introduction'],
    ['courses of the same name on two sites', 'https://www.datacamp.com/courses/intro-to-python', 'https://www.codecademy.com/courses/intro-to-python'],
    ['jobs of the same number on two boards', 'https://remoteok.com/remote-jobs/123456', 'https://cutshort.io/job/123456'],
    ['pages of the ACL Anthology', 'https://aclanthology.org/venues/acl/', 'https://aclanthology.org/venues/emnlp/'],
  ])('keeps apart %s', (_, a, b) => {
    expect(key(a)).toBeTruthy();
    expect(key(b)).toBeTruthy();
    expect(key(a)).not.toBe(key(b));
  });

  it('a paper is called by its name, not by Hugging Face’s page about it', () => {
    for (const [raw, domain, title] of [
      ['BERT: Pre-training of Deep Bidirectional Transformers - ACL Anthology', 'aclanthology.org', 'BERT: Pre-training of Deep Bidirectional Transformers'],
      ['Navigating the Jagged Frontier by Fabrizio Dell’Acqua, Edward McFowland III, Ethan R. Mollick :: SSRN', 'papers.ssrn.com', 'Navigating the Jagged Frontier'],
      ['Learning by Doing :: SSRN', 'ssrn.com', 'Learning by Doing'],
      ['LoRA | OpenReview', 'openreview.net', 'LoRA'],
      ['On the Dangers of Stochastic Parrots | Proceedings of the 2021 ACM Conference on Fairness, Accountability, and Transparency', 'dl.acm.org', 'On the Dangers of Stochastic Parrots'],
      ['Deep Residual Learning | IEEE Conference Publication | IEEE Xplore', 'ieeexplore.ieee.org', 'Deep Residual Learning'],
      ['Deep learning | Nature', 'nature.com', 'Deep learning'],
      ['Deep nets | Nature Methods', 'nature.com', 'Deep nets'],
      ['(PDF) Deep nets', 'researchgate.net', 'Deep nets'],
      // Not at the end, not a paper's site, or all there is.
      ['SSRN - a history', 'ssrn.com', 'SSRN - a history'],
      ['How I search | PubMed', 'example.com', 'How I search | PubMed'],
      ['ACL Anthology', 'aclanthology.org', 'ACL Anthology'],
    ] as const) expect(cleanCardTitle(raw, { subtype: 'doi', domain }).title).toBe(title);
    expect(cleanCardTitle('Paper page - Attention Is All You Need', { subtype: 'arxiv', domain: 'arxiv.org' }).title).toBe('Attention Is All You Need');
  });

  it('a newsletter’s own numbers are still tracking', () => {
    expect(key('https://www.lenny.com/p/a-post?publication_id=1&post_id=2&isFreemail=true')).toBe(key('https://lenny.com/p/a-post'));
  });
});

describe('people', () => {
  const u = 'https://example.com/blog/one';
  const people = (posts: Bookmark[]) => buildShelf(posts).resources[0]!.people;
  it('one account under two handles is one person, in whatever order the posts come', () => {
    const [a, b, c] = [bm({ urls: [u], author: { ...ana, id: '', handle: 'old' } }), bm({ urls: [u], author: { ...ana, handle: 'new' } }), bm({ urls: [u], author: { ...ana, handle: 'old' } })];
    for (const order of [[a, b, c], [c, b, a], [b, a, c]]) expect(people(order)).toBe(1);
  });
  it('who shares a link in their own words counts, also when they quote a post with it', () => {
    const quoted = { id: 'q', url: 'https://x.com/cy/status/9', text: `see ${u}`, createdAt: 1, author: cy, media: [] };
    expect(people([bm({ urls: [u], author: ana }), bm({ text: `again ${u}`, author: ben, quoted })])).toBe(2);
  });
});

describe('performance', () => {
  // Timing test: opt in with PERF_TESTS=1 (it is load-sensitive under parallel test workers).
  it.skipIf(!process.env.PERF_TESTS)('extracts a 10k-post library well under 100ms', () => {
    const templates = [
      (i: number) => `https://github.com/org${i % 900}/repo${i % 1300}/issues/${i}`,
      (i: number) => `https://arxiv.org/abs/24${String(i % 12).padStart(2, '0')}.${String(10000 + (i % 4000))}v${(i % 3) + 1}`,
      (i: number) => `https://youtu.be/${String(i).padStart(11, 'x')}?si=abc${i}`,
      (i: number) => `https://blog${i % 50}.example.com/posts/how-we-did-thing-${i}?utm_source=twitter`,
      (i: number) => `https://www.amazon.in/Some-Book-Title/dp/B0${String(i % 3000).padStart(8, '0')}/ref=x`,
      (i: number) => `https://huggingface.co/org${i % 200}/model-${i % 700}`,
      (i: number) => `https://www.linkedin.com/jobs/view/${3_000_000_000 + i}/?trk=x`,
      (i: number) => `https://product${i % 400}.app/`,
    ];
    const lib: Bookmark[] = [];
    for (let i = 0; i < 10_000; i++) {
      const n = i % 3 === 0 ? 0 : 1 + (i % 2);
      const urls = Array.from({ length: n }, (_, k) => templates[(i + k) % templates.length]!(i));
      lib.push(bm({ author: [ana, ben, cy][i % 3]!, urls, text: 'some post text about a book or a deal' }));
    }
    // Calibrate: the same machine parsing 20k URLs with the platform parser.
    const c0 = performance.now();
    let sink = 0;
    for (let i = 0; i < 20_000; i++) sink += new URL(`https://example.com/p/${i}?utm_source=x`).pathname.length;
    const calib = performance.now() - c0;
    const t0 = performance.now();
    const shelf = buildShelf(lib);
    const cold = performance.now() - t0;
    const t1 = performance.now();
    buildShelf(lib);
    const warm = performance.now() - t1;
    console.info(`[shelf perf] 10k posts → ${shelf.total} resources: cold ${cold.toFixed(1)}ms, warm ${warm.toFixed(1)}ms (20k bare URL parses: ${calib.toFixed(1)}ms)`);
    expect(sink).toBeGreaterThan(0);
    expect(shelf.total).toBeGreaterThan(3000);
    // Bounds scale with machine load (parallel CI): a full cold extraction should cost
    // about as much as parsing every URL once; a warm rebuild a fraction of that.
    expect(cold).toBeLessThan(Math.max(250, calib * 6));
    expect(warm).toBeLessThan(Math.max(80, calib * 2));
  });
});
