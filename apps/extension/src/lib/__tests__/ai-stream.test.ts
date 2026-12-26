import { AiCallError, parseCategorizeOutput, readChatStream, requestAnswer, requestCategorization, sliceText } from '@twtdash/shared';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLocale } from '@/i18n/core';
import { toAskError } from '../ai-errors';
import { askAi, translateText } from '../ask';
import { DEFAULT_SETTINGS, type Settings } from '../storage';
import type { Bookmark } from '../types';

const pro: Settings = { ...DEFAULT_SETTINGS, ai: { ...DEFAULT_SETTINGS.ai, provider: 'pro' }, license: { key: 'K', instanceId: 'i', status: 'active', validatedAt: 0 } };
const context = [{ id: 'a', url: 'u', text: 'post', author: { id: '1', name: 'N', handle: 'n' }, media: [], links: [], savedAt: 0, category: 'ai', tags: [], note: '' } as unknown as Bookmark];
const enc = new TextEncoder();
const delta = (content: unknown) => `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: null }] })}\n\n`;
const DONE = 'data: [DONE]\n\n';

/** An SSE reply in `size`-byte chunks; `then` decides how it ends. */
function sse(text: string, size = 1 << 20, then: 'close' | 'drop' = 'close'): Response {
  const bytes = enc.encode(text);
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      if (i < bytes.length) c.enqueue(bytes.slice(i, (i += size)));
      else if (then === 'close') c.close();
      else c.error(new TypeError('network error'));
    },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}
const ask = (reply: () => Response | Promise<Response>, onText?: (t: string) => void) => {
  const f = vi.fn(async () => reply());
  return { f, p: askAi({ question: 'q', context, settings: pro, onText, fetch: f as unknown as typeof fetch }) };
};
const fail = (status: number, body: unknown = {}, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

describe('chunk boundaries', () => {
  it('Hindi, emoji and frames survive being cut at any byte', async () => {
    const answer = 'नमस्ते, क्या हाल है? 👨‍👩‍👧 ज़िंदगी [1]';
    const text = delta('नमस्ते, क्या ') + ': keep-alive\r\n\r\n' + delta('हाल है? 👨‍👩‍👧') + delta(' ज़िंदगी [1]') + DONE;
    for (let size = 1; size <= 64; size++) {
      const seen: string[] = [];
      const out = await readChatStream(sse(text, size), { onText: (t) => seen.push(t) });
      expect(out.text, `chunks of ${size}`).toBe(answer);
      expect(out.interrupted).toBeUndefined();
      expect(seen.every((s) => !s.includes('\uFFFD') && answer.startsWith(s))).toBe(true);
    }
  });
});

describe('a stream that breaks', () => {
  const half = delta('आधा जवाब [1]');
  it('closing without a finish signal is an incomplete answer, not a finished one', async () => {
    for (const cut of [half, half + 'data: {"choices":[{"delta":{"content":"और', half + 'data: {"choi']) {
      expect(await ask(() => sse(cut)).p).toMatchObject({ answer: 'आधा जवाब [1]', truncated: true, interrupted: true, stopped: false });
    }
    // Cut in the middle of a Hindi character.
    const bytes = enc.encode(half + delta('और'));
    const res = () => new Response(new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(bytes.slice(0, enc.encode(half).length + 40)), c.close()) }), { headers: { 'content-type': 'text/event-stream' } });
    expect((await ask(res).p).answer).toBe('आधा जवाब [1]');
  });
  it('a dropped connection or an error event keeps the text that arrived, marked incomplete', async () => {
    const error = (code: string) => `event: error\ndata: ${JSON.stringify({ error: { code, message: 'English server text' } })}\n\n`;
    for (const reply of [() => sse(half, 7, 'drop'), () => sse(half + error('upstream_error')), () => sse(half + error('busy'))]) {
      const { f, p } = ask(reply);
      expect(await p).toMatchObject({ answer: 'आधा जवाब [1]', truncated: true, interrupted: true });
      // Text arrived, so the question was counted: it must not be asked again behind the user's back.
      expect(f).toHaveBeenCalledTimes(1);
    }
  });
  it('without any text it is an error, in our words', async () => {
    await expect(ask(() => sse('')).p).rejects.toMatchObject({ key: 'ask.error.unreachable', retryable: true });
    await expect(ask(() => sse(delta(''), 5, 'drop')).p).rejects.toMatchObject({ code: 'network' });
    const { p } = ask(() => sse('event: error\ndata: {"error":{"code":"busy","message":"English server text"}}\n\n'));
    await expect(p).rejects.toMatchObject({ key: 'ask.error.proBusy', code: 'rate' });
    await expect(ask(() => sse(half + 'event: error\ndata: {"error":{"code":"refusal","message":"x"}}\n\n')).p).rejects.toMatchObject({ code: 'refusal' });
  });
  it('a complete answer is not marked incomplete, with [DONE] or only a finish reason', async () => {
    expect(await ask(() => sse(half + DONE)).p).toMatchObject({ truncated: false, interrupted: undefined });
    expect(await ask(() => sse(half + 'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n')).p).toMatchObject({ truncated: false });
  });
});

describe('hostile frames', () => {
  it('are ignored without breaking the answer or leaking odd values', async () => {
    const junk = ['null', '7', '"x"', '[]', '{}', '{"choices":null}', '{"choices":[null]}', '{"choices":[{"delta":7}]}', '{"model":{"a":1},"usage":"lots"}', '{broken'].map((d) => `data: ${d}\n\n`).join('');
    const out = await readChatStream(sse(delta('A') + junk + delta({ html: '<b>' }) + delta('B') + DONE));
    expect(out).toEqual({ text: 'AB' });
  });
  it('non-string content is a typed failure, never a crash', async () => {
    const reply = (body: unknown) => async () => Response.json(body);
    const call = { apiKey: 'k', model: 'm', question: 'q', posts: [] };
    for (const body of [{ choices: [{ message: { content: { a: 1 } } }] }, { choices: 5 }, null, [], 'x', { choices: [null] }]) {
      await expect(requestAnswer({ ...call, fetch: reply(body) as unknown as typeof fetch }), JSON.stringify(body)).rejects.toBeInstanceOf(AiCallError);
      await expect(translateText('hi', 'hi', pro, { fetch: reply(body) as unknown as typeof fetch })).rejects.toMatchObject({ key: 'ask.error.emptyPro' });
    }
    const timeout = async () => ({ ok: true, json: async () => Promise.reject(new TypeError('terminated')) }) as unknown as Response;
    await expect(requestCategorization({ apiKey: 'k', model: 'm', categories: [], tweets: [], summaries: false, fetch: timeout as unknown as typeof fetch })).rejects.toMatchObject({ kind: 'network' });
  });
});

describe('tags and gists', () => {
  const parse = (row: object) => parseCategorizeOutput(JSON.stringify({ results: [{ id: '1', category: 'ai', ...row }] }), [{ id: '1', author: '@a', text: 'x' }], ['ai'])[0]!;
  it('keep Hindi vowel signs', () => {
    expect(parse({ tags: ['#हिन्दी', 'स्टार्टअप', 'தமிழ்'] }).tags).toEqual(['हिन्दी', 'स्टार्टअप', 'தமிழ்']);
  });
  it('one odd row does not lose the batch', () => {
    const text = JSON.stringify({ results: [{ id: { toString: 1 }, category: 'ai' }, { id: '1', category: 'ai', tags: [{ toString: 1 }, 'ok'] }] });
    expect(parseCategorizeOutput(text, [{ id: '1', author: '@a', text: 'x' }], ['ai'])).toEqual([{ id: '1', category: 'ai', tags: ['ok'], summary: '' }]);
  });
  it('drop control and direction-override characters and never end in half an emoji', () => {
    expect(parse({ summary: 'safe\u202Egnp.exe\u0000 text' }).summary).toBe('safe gnp.exe  text');
    expect(parse({ summary: 'x'.repeat(179) + '😀' }).summary).toBe('x'.repeat(179));
    expect(sliceText('a😀', 2)).toBe('a');
  });
});

describe('asking a busy server', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(Math, 'random').mockReturnValue(1);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const settle = async <T>(p: Promise<T>) => {
    const caught = p.catch((e: unknown) => e);
    await vi.runAllTimersAsync();
    return caught;
  };

  it('retries 503 and 429 quickly, then answers', async () => {
    let n = 0;
    const { f, p } = ask(() => (++n === 1 ? fail(503, {}, { 'retry-after': '2' }) : n === 2 ? fail(429) : sse(delta('Hi [1]') + DONE)));
    expect(await settle(p)).toMatchObject({ answer: 'Hi [1]' });
    expect(f).toHaveBeenCalledTimes(3);
  });
  it('gives up after three tries, and at once on a long wait, a bad request or a refused license', async () => {
    const run = async (reply: () => Response) => {
      const { f, p } = ask(reply);
      return [await settle(p), f.mock.calls.length] as const;
    };
    expect(await run(() => fail(503))).toMatchObject([{ key: 'ask.error.proBusy' }, 3]);
    expect(await run(() => fail(503, {}, { 'retry-after': '60' }))).toMatchObject([{ key: 'ask.error.proBusy', retryAfterMs: 60_000 }, 1]);
    expect(await run(() => fail(429, {}, { 'retry-after': '40000' }))).toMatchObject([{ key: 'ask.error.proLimit' }, 1]);
    expect(await run(() => fail(400))).toMatchObject([{ key: 'ask.error.api' }, 1]);
    expect(await run(() => fail(401, { error: { code: 'license_invalid', message: 'x' } }))).toMatchObject([{ code: 'license' }, 1]);
    expect(await run(() => fail(500, { error: { code: 'server_misconfigured', message: 'x' } }))).toMatchObject([{ key: 'ask.error.proDown' }, 1]);
  });
  it('stop during the wait ends it at once', async () => {
    const c = new AbortController();
    const f = vi.fn(async () => fail(503, {}, { 'retry-after': '7' }));
    const p = askAi({ question: 'q', context, settings: pro, signal: c.signal, fetch: f as unknown as typeof fetch });
    await vi.advanceTimersByTimeAsync(10);
    c.abort();
    expect(await p).toMatchObject({ stopped: true, answer: '' });
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe('error messages', () => {
  afterAll(() => setLocale('en'));
  it('are in the user’s language and never contain server text', async () => {
    const failures = [400, 401, 403, 404, 408, 409, 429, 500, 502, 503, 504].map((s) => new AiCallError('RAW SERVER TEXT', 'http', s));
    for (const kind of ['network', 'refusal', 'truncated', 'invalid_output'] as const) failures.push(new AiCallError('RAW SERVER TEXT', kind));
    for (const locale of ['en', 'hi']) {
      await setLocale(locale);
      for (const e of failures)
        for (const provider of ['byok', 'pro'] as const) {
          const message = toAskError(e, 'm', provider)!.message;
          expect(message).not.toMatch(/RAW|\{|^ask\./);
          if (locale === 'hi') expect(message).toMatch(/[\u0900-\u097F]/);
        }
    }
  });
});
