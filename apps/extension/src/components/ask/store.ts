import { create } from 'zustand';
import type { MessageKey, Vars } from '@/i18n';
import type { AiErrorCode } from '@/lib/ai-config';
import type { Closeness, PeopleAsked } from '@/lib/ask';
import { onWipe } from '@/lib/wipe-signal';

/** How many matching posts an answer without AI can list: what "Show all" promises is what it shows. */
export const MAX_MATCHES = 50;

export type TurnStatus = 'searching' | 'thinking' | 'streaming' | 'done' | 'stopped' | 'error';

export interface Turn {
  id: string;
  question: string;
  at: number;
  status: TurnStatus;
  /** ai: an AI answer · matches: AI off, showing matching posts · empty: nothing matched */
  mode: 'ai' | 'matches' | 'empty';
  answer: string;
  /** Posts given to the model, in [n] order. */
  contextIds: string[];
  citedIds: string[];
  /** "matches" mode: best matching posts, at most MAX_MATCHES. */
  matchIds: string[];
  /** Of matchIds, how many have every word asked for: they come first. */
  full?: number;
  /** Post id → the words in it that answer the question (see markWords). */
  hits?: Record<string, string[]>;
  /** Only posts never opened were looked at. */
  unread?: boolean;
  /** The posts are only close to what was asked for: how, for the Library's own sentence. */
  close?: Closeness;
  /** The best match has only a few of the words asked for. */
  weak?: boolean;
  /** Written answers are on, but of the posts found only the link is known: they are shown, as there are no words to answer from. */
  linksOnly?: boolean;
  /** The question names no topic, person or time: ask for one. */
  needsTopic?: boolean;
  /** Only these people's posts were asked for. */
  people?: PeopleAsked;
  /** What a follow-up goes back to, when this question was itself a follow-up ("tell me more"). */
  topic?: string;
  error?: string;
  /** Message id for `error` (shown in the UI language when set). */
  errorKey?: MessageKey;
  errorVars?: Vars;
  errorCode?: AiErrorCode;
  model?: string;
  /** The model ran out of room. */
  truncated?: boolean;
  /** The connection broke part-way: `answer` is what arrived. Never saved to history. */
  interrupted?: boolean;
  windowEmpty?: boolean;
  /** Nothing on the topic was saved in the period asked for: these are from other times. */
  topicNotThen?: boolean;
  /** How many posts match in all, when the answer read only some of them. */
  matchTotal?: number;
  /** Retry is under way (or failed), and `answer` is still the previous one. */
  retry?: { reading?: number; total?: number; failed?: true; error?: string; errorKey?: MessageKey; errorVars?: Vars; errorCode?: AiErrorCode };
  /** Re-opened from saved history (no new request was made). */
  restoredAt?: number;
}

interface AskStore {
  turns: Turn[];
  add: (t: Turn) => void;
  patch: (id: string, p: Partial<Turn>) => void;
  /** Swap in another turn with the same id, in the same place. */
  replace: (t: Turn) => void;
  remove: (id: string) => void;
  reset: () => void;
}

const SESSION_KEY = 'twtdash:ask:session';
const settled = (t: Turn) => t.status === 'done' || t.status === 'stopped';

function loadSession(): Turn[] {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    const list = raw ? (JSON.parse(raw) as Turn[]) : [];
    return Array.isArray(list) ? list.filter((t) => t && typeof t.id === 'string' && typeof t.question === 'string' && settled(t)) : [];
  } catch {
    return [];
  }
}

/** The conversation lives for the browser session (it survives switching screens and reloads). */
export const useAsk = create<AskStore>((set) => ({
  turns: loadSession(),
  add: (t) => set((s) => ({ turns: [...s.turns, t] })),
  patch: (id, p) => set((s) => ({ turns: s.turns.map((t) => (t.id === id ? { ...t, ...p } : t)) })),
  replace: (next) => set((s) => ({ turns: s.turns.map((t) => (t.id === next.id ? next : t)) })),
  remove: (id) => set((s) => ({ turns: s.turns.filter((t) => t.id !== id) })),
  reset: () => set({ turns: [] }),
}));

export function persistSession() {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(useAsk.getState().turns.filter(settled).slice(-30).map((t) => ({ ...t, retry: undefined }))));
  } catch {
    /* storage full or blocked */
  }
}

/** In-flight requests by turn id (kept outside React so stop works from anywhere). */
export const controllers = new Map<string, AbortController>();

// The library was deleted, in this tab or another: stop answers on their way (they would save themselves again), forget the rest.
onWipe(() => {
  for (const c of controllers.values()) c.abort();
  useAsk.getState().reset();
});

export const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Matching posts a follow-up ("tell me more") may carry on from when AI is off. */
export const hasMatches = (t: Turn) => t.mode === 'matches' && t.status === 'done' && t.matchIds.length > 0;

/** An answer a follow-up question may build on: finished, and written by the AI. */
export const isComplete = (t: Turn) => t.mode === 'ai' && t.status === 'done' && !t.interrupted && !!t.answer;
