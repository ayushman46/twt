import { create } from 'zustand';
import type { MessageKey, Vars } from '@/i18n';
import type { AiErrorCode } from '@/lib/ai-config';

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
  /** "matches" mode: best matching posts. */
  matchIds: string[];
  matchTotal?: number;
  matchQuery?: string;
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
  /** Re-opened from saved history (no new request was made). */
  restoredAt?: number;
}

interface AskStore {
  turns: Turn[];
  add: (t: Turn) => void;
  patch: (id: string, p: Partial<Turn>) => void;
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
  remove: (id) => set((s) => ({ turns: s.turns.filter((t) => t.id !== id) })),
  reset: () => set({ turns: [] }),
}));

export function persistSession() {
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(useAsk.getState().turns.filter(settled).slice(-30)));
  } catch {
    /* storage full or blocked */
  }
}

/** In-flight requests by turn id (kept outside React so stop works from anywhere). */
export const controllers = new Map<string, AbortController>();

export const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** An answer a follow-up question may build on: finished, and written by the AI. */
export const isComplete = (t: Turn) => t.mode === 'ai' && t.status === 'done' && !t.interrupted && !!t.answer;
