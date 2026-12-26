import { AiCallError } from "@twtdash/shared";
import { AiBusyError, aiGate, type AiKind, type AiOutcome, type AiSlot } from "./ai-gate";

/** One upstream call may take this long, on top of the wait for a slot; both fit the routes' maxDuration of 120 s. */
export const AI_CALL_TIMEOUT_MS = 90_000;

/** The user went away. Nobody reads the response, and nothing went wrong. */
export class ClientGoneError extends Error {
  /** `started`: the AI call was already under way, so the provider did the work and the quota stays charged. */
  constructor(readonly started = false) {
    super("client disconnected");
    this.name = "ClientGoneError";
  }
}

export function parseRetryAfterMs(value: string | undefined, now = Date.now()): number | undefined {
  if (!value?.trim()) return undefined;
  const ms = /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) * 1000 : Date.parse(value) - now;
  return Number.isFinite(ms) ? Math.max(1_000, ms) : undefined;
}

/** What a finished call says about the provider's health. */
export function outcomeOf(err: unknown): AiOutcome {
  if (!(err instanceof AiCallError)) return { kind: "neutral" };
  if (err.kind === "network") return { kind: "fail" };
  if (err.kind !== "http") return { kind: "ok" }; // it answered; the answer was unusable
  if (err.status === 429) return { kind: "limited", retryAfterMs: parseRetryAfterMs(err.retryAfter) };
  return err.status >= 500 ? { kind: "fail" } : { kind: "neutral" };
}

export interface AiCallContext {
  /** Licence fingerprint: the unit of fairness. */
  user: string;
  /** Aborts when the client disconnects. */
  client: AbortSignal;
  /** `interactive` when a person waits for the answer (Ask, translation). Default: `batch`. */
  kind?: AiKind;
}

async function takeSlot(ctx: AiCallContext): Promise<AiSlot> {
  try {
    return await aiGate().acquire(ctx.user, ctx.client, ctx.kind);
  } catch (err) {
    throw err instanceof AiBusyError ? err : new ClientGoneError();
  }
}

/** Run one non-streaming AI call inside a slot. */
export async function withAiSlot<T>(ctx: AiCallContext, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const slot = await takeSlot(ctx);
  try {
    const result = await call(AbortSignal.any([ctx.client, AbortSignal.timeout(AI_CALL_TIMEOUT_MS)]));
    await slot.done({ kind: "ok" });
    return result;
  } catch (err) {
    const gone = ctx.client.aborted;
    await slot.done(gone ? { kind: "neutral" } : outcomeOf(err));
    throw gone ? new ClientGoneError(true) : err;
  }
}

/** Open a streaming AI call. The caller owns the slot until the stream ends. */
export async function openWithAiSlot<T>(ctx: AiCallContext, open: (signal: AbortSignal) => Promise<T>): Promise<{ result: T; signal: AbortSignal; slot: AiSlot }> {
  const slot = await takeSlot(ctx);
  const signal = AbortSignal.any([ctx.client, AbortSignal.timeout(AI_CALL_TIMEOUT_MS)]);
  try {
    return { result: await open(signal), signal, slot };
  } catch (err) {
    const gone = ctx.client.aborted;
    await slot.done(gone ? { kind: "neutral" } : outcomeOf(err));
    throw gone ? new ClientGoneError(true) : err;
  }
}

/** How long to tell the client to wait after the provider itself said 429. */
export function upstreamRetryAfter(err: AiCallError): number {
  return Math.min(900, Math.ceil((parseRetryAfterMs(err.retryAfter) ?? 15_000) / 1000));
}
