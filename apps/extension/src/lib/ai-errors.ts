/**
 * One place that turns a failed AI call (NVIDIA with the user's key, or the
 * hosted Pro API) into a sentence in the user's language. Server-written text
 * is never shown: it is English and technical.
 */
import { AiCallError, parseRetryAfter } from '@twtdash/shared';
import { HAS_PRO } from './build';
import { t, type MessageKey, type Vars } from '@/i18n/core';
import { AiError, type AiErrorCode } from './ai-config';
import type { AiProvider } from './storage';

/** An AI error with a message id, so a screen can re-render it after a language change. `message` is already translated. */
export class AskError extends AiError {
  constructor(
    public key: MessageKey,
    public vars: Vars | undefined,
    code: AiErrorCode,
    retryable = false,
    retryAfterMs?: number,
  ) {
    super(t(key, vars).trim(), code, retryable, retryAfterMs);
  }
}

/** The browser was asked for access, and it was refused or taken back. */
export const accessError = (provider: AiProvider) => new AskError(HAS_PRO && provider === 'pro' ? 'ask.error.consent' : 'ask.error.permission', undefined, 'config');

/** A wait this long is the daily allowance, not a busy minute. */
const DAILY_LIMIT_MS = 15 * 60_000;

function proHttpError(err: AiCallError): AiError {
  const wait = parseRetryAfter(err.retryAfter);
  if (err.code === 'unauthorized' || err.code === 'license_invalid') return new AskError('ask.error.license', undefined, 'license');
  if (err.status === 429 && wait !== undefined && wait > DAILY_LIMIT_MS) return new AskError('ask.error.proLimit', { detail: '' }, 'rate', true, wait);
  if (err.status === 429 || err.status === 503) return new AskError('ask.error.proBusy', undefined, 'rate', true, wait);
  if (err.status >= 500 || err.status === 408) return new AskError('ask.error.proDown', undefined, 'other', err.code !== 'unavailable', wait);
  return new AskError('ask.error.api', { status: String(err.status) }, 'other');
}

/** Map a transport failure onto an actionable message. Null when it isn't an AI failure (a cancel, a bug). */
export function toAskError(err: unknown, model: string, provider: 'byok' | 'pro' = 'byok', what: 'answer' | 'translate' = 'answer'): AiError | null {
  if (err instanceof AiError) return err;
  if (!(err instanceof AiCallError)) return null;
  switch (err.kind) {
    case 'network':
      return /too long/.test(err.message)
        ? new AskError(!HAS_PRO || provider === 'byok' ? 'ask.error.slowNvidia' : 'ask.error.slowPro', undefined, 'network', true)
        : new AskError('ask.error.unreachable', { service: HAS_PRO && provider === 'pro' ? 'twtdash' : 'NVIDIA' }, 'network', true);
    case 'refusal':
      return new AskError(what === 'answer' ? 'ask.error.refusal' : 'ask.error.refusalTranslate', undefined, 'refusal');
    case 'truncated':
      return new AskError('ask.error.truncated', undefined, 'other', true);
    case 'invalid_output':
      return new AskError(!HAS_PRO || provider === 'byok' ? 'ask.error.emptyNvidia' : 'ask.error.emptyPro', undefined, 'other', true);
    case 'http':
      break;
  }
  if (HAS_PRO && provider === 'pro') return proHttpError(err);
  const wait = parseRetryAfter(err.retryAfter);
  switch (err.status) {
    // NVIDIA answers a bad or revoked key with 403 "Authorization failed".
    case 401:
    case 403:
      return new AskError('ask.error.badKey', undefined, 'auth');
    case 404:
      return new AskError('ask.error.model', { model }, 'config');
    case 429:
      return new AskError('ask.error.rate', undefined, 'rate', true, wait);
    default:
      return err.status >= 500 || err.status === 408
        ? new AskError('ask.error.nvidiaDown', { status: String(err.status) }, 'other', true, wait)
        : new AskError('ask.error.nvidiaRejected', { status: String(err.status) }, 'other');
  }
}
