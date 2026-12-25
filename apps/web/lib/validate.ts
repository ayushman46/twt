import {
  CATEGORIZE_LIMITS,
  FALLBACK_CATEGORY_ID,
  MAX_TWEETS_PER_REQUEST,
  sliceText,
  type AiCategoryInput,
  type AiTweetInput,
  type CategorizeApiRequest,
} from "@twtdash/shared";
import { isRecord } from "./cors";

/** More than anyone has; the ones past the shared limit of 40 are dropped. */
const MAX_CATEGORIES_SENT = 500;
const LIMITS = { ...CATEGORIZE_LIMITS, id: 64, media: 200 };

const REQUEST_ID = /^[\w-]{8,128}$/;

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; message: string };

function fail<T>(message: string): ValidationResult<T> {
  return { ok: false, message };
}

const isFilled = (value: unknown): value is string => typeof value === "string" && value.trim().length > 0;

function isId(value: unknown): value is string {
  return isFilled(value) && value.length <= LIMITS.id;
}

/*
 * Wrong types are refused, but text that is merely too long is cut to the
 * shared limits. Extension versions before the shared limits existed don't
 * trim, and one long keyword list there would otherwise fail every batch.
 */
function validateCategory(raw: unknown, index: number): ValidationResult<AiCategoryInput> {
  const where = `categories[${index}]`;
  if (!isRecord(raw)) return fail(`${where} must be an object.`);
  if (!isId(raw.id)) return fail(`${where}.id must be a non-empty string of at most ${LIMITS.id} characters.`);
  if (!isFilled(raw.name)) return fail(`${where}.name must be a non-empty string.`);
  const description = raw.description ?? "";
  if (typeof description !== "string") return fail(`${where}.description must be a string.`);
  return {
    ok: true,
    value: { id: raw.id, name: sliceText(raw.name, LIMITS.categoryName), description: sliceText(description, LIMITS.categoryDescription) },
  };
}

function validateTweet(raw: unknown, index: number): ValidationResult<AiTweetInput> {
  const where = `tweets[${index}]`;
  if (!isRecord(raw)) return fail(`${where} must be an object.`);
  if (!isId(raw.id)) return fail(`${where}.id must be a non-empty string of at most ${LIMITS.id} characters.`);
  if (typeof raw.author !== "string") return fail(`${where}.author must be a string.`);
  if (typeof raw.text !== "string") return fail(`${where}.text must be a string.`);

  const tweet: AiTweetInput = { id: raw.id, author: sliceText(raw.author, LIMITS.author), text: sliceText(raw.text, LIMITS.text) };

  if (raw.links !== undefined && raw.links !== null) {
    if (!Array.isArray(raw.links) || !raw.links.every((l) => typeof l === "string")) return fail(`${where}.links must be an array of strings.`);
    tweet.links = (raw.links as string[]).slice(0, LIMITS.links).map((l) => sliceText(l, LIMITS.link));
  }

  for (const field of ["quoted", "media", "cardTitle"] as const) {
    const value = raw[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== "string") return fail(`${where}.${field} must be a string.`);
    tweet[field] = sliceText(value, LIMITS[field]);
  }

  return { ok: true, value: tweet };
}

/** Too many categories: keep the first ones, and always the one posts fall back to. */
function fitCategories(all: AiCategoryInput[]): AiCategoryInput[] {
  if (all.length <= LIMITS.categories) return all;
  const other = all.filter((c) => c.id === FALLBACK_CATEGORY_ID);
  return [...all.filter((c) => c.id !== FALLBACK_CATEGORY_ID).slice(0, LIMITS.categories - other.length), ...other];
}

/**
 * Validate a `CategorizeApiRequest` body. Unknown fields are dropped so only
 * known, size-checked data reaches the prompt builder.
 */
export function validateCategorizeRequest(body: unknown): ValidationResult<CategorizeApiRequest> {
  if (!isRecord(body)) return fail("Body must be a JSON object.");

  const { categories, tweets, summaries, requestId } = body;

  if (!Array.isArray(categories) || categories.length === 0 || categories.length > MAX_CATEGORIES_SENT) {
    return fail(`categories must be an array of 1 to ${MAX_CATEGORIES_SENT} items.`);
  }
  if (!Array.isArray(tweets) || tweets.length === 0 || tweets.length > MAX_TWEETS_PER_REQUEST) {
    return fail(`tweets must be an array of 1 to ${MAX_TWEETS_PER_REQUEST} items.`);
  }
  if (summaries !== undefined && typeof summaries !== "boolean") {
    return fail("summaries must be a boolean.");
  }
  if (requestId !== undefined && requestId !== null && (typeof requestId !== "string" || !REQUEST_ID.test(requestId))) {
    return fail("requestId must be 8 to 128 letters, digits, dashes or underscores.");
  }

  const cleanCategories: AiCategoryInput[] = [];
  const categoryIds = new Set<string>();
  for (let i = 0; i < categories.length; i++) {
    const result = validateCategory(categories[i], i);
    if (!result.ok) return fail(result.message);
    if (categoryIds.has(result.value.id)) return fail(`Duplicate category id "${result.value.id}".`);
    categoryIds.add(result.value.id);
    cleanCategories.push(result.value);
  }

  const cleanTweets: AiTweetInput[] = [];
  const tweetIds = new Set<string>();
  for (let i = 0; i < tweets.length; i++) {
    const result = validateTweet(tweets[i], i);
    if (!result.ok) return fail(result.message);
    if (tweetIds.has(result.value.id)) return fail(`Duplicate tweet id at tweets[${i}].`);
    tweetIds.add(result.value.id);
    cleanTweets.push(result.value);
  }

  return {
    ok: true,
    value: { categories: fitCategories(cleanCategories), tweets: cleanTweets, summaries: summaries ?? false, ...(requestId ? { requestId } : {}) },
  };
}

/** Validate a short required string field (license key, instance name…). */
export function requireString(obj: Record<string, unknown>, field: string, max = 200): ValidationResult<string> {
  const value = obj[field];
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) {
    return fail(`${field} must be a non-empty string of at most ${max} characters.`);
  }
  return { ok: true, value: value.trim() };
}
