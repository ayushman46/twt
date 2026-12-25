/**
 * Accuracy gate for the on-device categorizer.
 *
 *   npx vitest run src/lib/__tests__/eval                 # gate + summary
 *   EVAL_DETAILS=dev npx vitest run src/lib/__tests__/eval  # + per-post mistakes on dev
 *
 * Tune on `dev` only. `test` is held out: read its totals, never its mistakes.
 * Three held-out parts are also reported on their own, because they differ in
 * how independent they are: `older` predates the December 2026 keywords,
 * `everyday` was written just before them by the same author, and `unseen`
 * was written after they were frozen (the fairest number).
 */
import { describe, expect, it } from 'vitest';
import { classifyTweet, compileCategories } from '../../classify';
import { defaultCategories } from '../../db';
import { EVAL_SET, toTweet, type EvalItem } from './dataset';
import { confusionList, evaluate, summaryLine, wrongTopic } from './metrics';
import { EVAL_CATEGORY_IDS } from './types';

/**
 * Floors, 2 to 3 points below the December 2026 measurement (test 80% strict,
 * 82% lenient, 8.6% wrong topic; dev 93%). Buckets are small, so 5 points.
 */
const GATE = {
  testStrict: 0.78,
  testLenient: 0.79,
  devStrict: 0.9,
  /** Highest share of held-out posts filed under a wrong topic. */
  testWrongTopic: 0.11,
  /** Posts written after the keywords were frozen (73% measured; about 100 posts). */
  unseenStrict: 0.69,
  /** Per language bucket, test split, strict. */
  bucket: {
    'English (global)': 0.65,
    'English (India)': 0.75,
    Hinglish: 0.76,
    Hindi: 0.79,
    'Regional Indic': 0.79,
    'Link-only': 0.72,
  } as Record<string, number>,
};

const compiled = compileCategories(defaultCategories());
const predict = (it: EvalItem) => classifyTweet(toTweet(it), compiled).category;

const split = (name: string) => EVAL_SET.filter((p) => p.split === name);
const heldOut = {
  older: split('test').filter((p) => !/-[eu]\d+$/.test(p.id)),
  everyday: split('test').filter((p) => /-e\d+$/.test(p.id)),
  unseen: split('test').filter((p) => /-u\d+$/.test(p.id)),
};

describe('categorizer eval set', () => {
  it('is well-formed', () => {
    const ids = new Set<string>();
    for (const p of EVAL_SET) {
      expect(ids.has(p.id), `duplicate id ${p.id}`).toBe(false);
      ids.add(p.id);
      expect(EVAL_CATEGORY_IDS as readonly string[], `${p.id} gold`).toContain(p.gold);
      for (const a of p.also ?? []) expect(EVAL_CATEGORY_IDS as readonly string[], `${p.id} also`).toContain(a);
      expect(p.id.startsWith(p.group + '-'), `${p.id} group`).toBe(true);
    }
    expect(EVAL_SET.length).toBeGreaterThanOrEqual(400);
    const test = EVAL_SET.filter((p) => p.split === 'test').length;
    expect(test / EVAL_SET.length).toBeGreaterThan(0.4);
    expect(test / EVAL_SET.length).toBeLessThan(0.6);
  });

  it('meets the accuracy gate', () => {
    const dev = evaluate(split('dev'), predict);
    const test = evaluate(split('test'), predict);
    console.log(`${summaryLine('dev ', dev)}\n${summaryLine('test', test)}`);
    for (const [name, items] of Object.entries(heldOut)) console.log(summaryLine(`test/${name}`, evaluate(items, predict)));
    console.log(`wrong topic (not "Other"): dev ${(wrongTopic(dev) * 100).toFixed(1)}%, test ${(wrongTopic(test) * 100).toFixed(1)}%`);
    console.log(
      'test by language: ' +
        Object.entries(test.byBucket)
          .map(([k, b]) => `${k} ${(b.strict * 100).toFixed(1)}% (n=${b.n})`)
          .join(', '),
    );
    if (process.env.EVAL_DETAILS === 'dev') {
      console.log(confusionList(dev, 30));
      for (const p of dev.predictions) if (p.pred !== p.gold) console.log(`${p.id}\tgold=${p.gold}\tpred=${p.pred}\t${p.text.replace(/\n/g, ' ').slice(0, 140)}`);
    }

    expect(test.overall.strict).toBeGreaterThanOrEqual(GATE.testStrict);
    expect(test.overall.lenient).toBeGreaterThanOrEqual(GATE.testLenient);
    expect(dev.overall.strict).toBeGreaterThanOrEqual(GATE.devStrict);
    expect(wrongTopic(test)).toBeLessThanOrEqual(GATE.testWrongTopic);
    expect(evaluate(heldOut.unseen, predict).overall.strict).toBeGreaterThanOrEqual(GATE.unseenStrict);
    for (const [bucket, min] of Object.entries(GATE.bucket)) expect(test.byBucket[bucket]?.strict ?? 0, bucket).toBeGreaterThanOrEqual(min);
  });

  it('has a gate that can fail', () => {
    const { bucket, testWrongTopic, ...floors } = GATE;
    for (const [name, min] of Object.entries({ ...floors, ...bucket })) expect(min, name).toBeGreaterThan(0.5);
    expect(testWrongTopic).toBeLessThan(0.2);
    // Every language bucket has a floor, and a classifier that gives up falls below all of them.
    const nothing = evaluate(split('test'), () => 'other');
    expect(Object.keys(bucket).sort()).toEqual(Object.keys(nothing.byBucket).sort());
    expect(nothing.overall.strict).toBeLessThan(GATE.testStrict);
    for (const [name, min] of Object.entries(bucket)) expect(nothing.byBucket[name]!.strict, name).toBeLessThan(min);
    // So does one that always answers with a topic.
    expect(wrongTopic(evaluate(split('test'), () => 'news'))).toBeGreaterThan(testWrongTopic);
  });
});
