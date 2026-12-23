/**
 * Lightweight on-page UI for x.com (sync progress card, capture toasts and
 * the bookmarks-page button). Vanilla DOM inside a closed shadow root so it
 * never collides with X's styles and stays tiny.
 *
 * Strings: English is built in; the extension pages store the active
 * language's overlay strings (see @/i18n/core), so no dictionaries ship here.
 */
import { OVERLAY_EN, overlayStringsItem, type OverlayKey, type OverlayStrings } from '@/i18n/overlay-en';

const LOGO = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="100%" height="100%" aria-hidden="true"><rect width="128" height="128" rx="28" fill="#3D5BD9"/><path transform="translate(-2 0)" d="M44 24h44a7 7 0 0 1 7 7v71.2a3.2 3.2 0 0 1-5 2.6L66 88 42 104.8a3.2 3.2 0 0 1-5-2.6V31a7 7 0 0 1 7-7z" fill="#fff"/><rect x="52" y="49" width="24" height="9" rx="4.5" fill="#3D5BD9"/></svg>`;

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.layer { position: fixed; inset: auto 0 0 auto; z-index: 2147483646; font: 14px/1.4 'Geist Variable', Geist, Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Nirmala UI", "Noto Sans", "Noto Sans Devanagari", "Noto Sans Bengali", "Noto Sans Tamil", "Noto Sans Telugu", "Noto Sans Kannada", "Noto Sans Malayalam", "Noto Sans Gujarati", "Noto Sans Gurmukhi", "Kohinoor Devanagari", "Kohinoor Bangla", "Tamil Sangam MN", "Telugu Sangam MN", "Kannada Sangam MN", "Malayalam Sangam MN", "Gujarati Sangam MN", "Gurmukhi MN", Mangal, sans-serif; color: #F2F2F0; -webkit-font-smoothing: antialiased; }
.layer:not(:lang(en)) .stat b { font-weight: 600; }
.layer:not(:lang(en)) { line-height: 1.5; }
.card { position: fixed; right: 20px; bottom: 20px; width: 336px; padding: 16px; border-radius: 12px; background: #141416; border: 1px solid rgba(255,255,255,.08); box-shadow: 0 24px 64px -16px rgba(0,0,0,.7); transform: translateY(8px); opacity: 0; transition: transform .22s cubic-bezier(.16,1,.3,1), opacity .18s ease-out; }
.card.show { transform: none; opacity: 1; }
.row { display: flex; align-items: center; gap: 12px; padding-right: 22px; }
.logo { width: 32px; height: 32px; flex: none; border-radius: 8px; overflow: hidden; }
.title { font-weight: 600; font-size: 14px; letter-spacing: -.01em; }
.sub { color: #A3A39E; font-size: 12px; margin-top: 1px; }
.count { font-variant-numeric: tabular-nums; }
.bar { position: relative; height: 3px; margin: 14px 0 12px; border-radius: 99px; background: rgba(255,255,255,.08); overflow: hidden; }
.bar > i { position: absolute; inset: 0 auto 0 0; width: 38%; border-radius: inherit; background: #7F8FFF; animation: slide 1.4s ease-in-out infinite; }
.bar.full > i { width: 100%; animation: none; }
.bar.error > i { width: 100%; animation: none; background: #FF7A70; }
.bar.paused > i { animation: none; width: 100%; opacity: .35; }
@keyframes slide { 0% { left: -38%; } 100% { left: 100%; } }
.stats { display: flex; gap: 8px; margin-bottom: 12px; }
.stat { flex: 1; padding: 8px 10px; border-radius: 10px; background: #1A1A1D; border: 1px solid rgba(255,255,255,.06); }
.stat b { display: block; font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; letter-spacing: -.02em; }
.stat span { color: #A3A39E; font-size: 12px; }
.hint { color: #A3A39E; font-size: 12px; margin: -2px 0 12px; }
.actions { display: flex; gap: 8px; }
button { all: unset; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: 32px; padding: 0 14px; border-radius: 8px; font: 500 13px/1.2 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Nirmala UI", "Noto Sans", "Noto Sans Devanagari", "Kohinoor Devanagari", Mangal, sans-serif; white-space: nowrap; transition: background-color .15s ease-out, transform .1s ease-out; }
button:active { transform: scale(.98); }
button:focus-visible { outline: 2px solid #7F8FFF; outline-offset: 1px; }
.primary { flex: 1; background: #5566E8; color: #fff; }
.primary:hover { background: #4C5CE0; }
.ghost { background: rgba(255,255,255,.06); color: #E4E4E0; }
.ghost:hover { background: rgba(255,255,255,.11); }
.x { position: absolute; top: 10px; right: 10px; width: 26px; height: 26px; padding: 0; border-radius: 6px; color: #A3A39E; font-size: 16px; }
.x:hover { background: rgba(255,255,255,.08); color: #fff; }
.toast { position: fixed; left: 20px; bottom: 20px; display: flex; align-items: center; gap: 10px; max-width: 380px; padding: 10px 10px 10px 10px; border-radius: 12px; background: #141416; border: 1px solid rgba(255,255,255,.08); box-shadow: 0 18px 44px -14px rgba(0,0,0,.6); transform: translateY(8px); opacity: 0; transition: transform .22s cubic-bezier(.16,1,.3,1), opacity .18s ease-out; }
.toast.show { transform: none; opacity: 1; }
.toast .logo { width: 24px; height: 24px; border-radius: 6px; }
.toast .box { min-width: 0; flex: 1; padding-right: 4px; }
.toast .t1 { font-weight: 500; font-size: 13px; }
.toast .t2 { color: #A3A39E; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.toast button { height: 28px; padding: 0 10px; font-size: 12px; }
.pill { position: fixed; right: 20px; bottom: 20px; display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 8px; border-radius: 999px; background: #141416; border: 1px solid rgba(255,255,255,.08); box-shadow: 0 14px 34px -12px rgba(0,0,0,.55); transform: translateY(8px); opacity: 0; transition: transform .22s cubic-bezier(.16,1,.3,1), opacity .18s ease-out; }
.pill.show { transform: none; opacity: 1; }
.pill .logo { width: 24px; height: 24px; border-radius: 6px; }
.pill .label { font-size: 13px; color: #CFCFCB; padding-right: 2px; white-space: nowrap; }
.pill button { height: 30px; padding: 0 12px; border-radius: 999px; font-size: 12px; }
.pill .close { width: 26px; height: 26px; padding: 0; color: #A3A39E; font-size: 14px; }
@media (prefers-reduced-motion: reduce) { .card, .toast, .pill { transition: none; } .bar > i { animation: none; width: 100%; opacity: .6; } }
`;

/** `stopped`: ended without finishing (by the user, or X stopped loading): neither success nor failure. */
export type SyncCardState = 'running' | 'paused' | 'stopped' | 'done' | 'error';

export interface OverlayAction {
  label: string;
  onClick: () => void;
  /** The first action is primary unless told otherwise. */
  kind?: 'primary' | 'ghost';
}

export interface SyncCardView {
  state: SyncCardState;
  title: string;
  subtitle: string;
  /** Found / new tiles; left out where they'd only show zeros (errors). */
  stats?: { found: number; added: number };
  hint?: string;
  actions?: OverlayAction[];
  onClose?: () => void;
}

export interface ToastView {
  title: string;
  subtitle?: string;
  action?: OverlayAction;
  /** ms; hovering or focusing the toast pauses the countdown. */
  duration?: number;
}

export interface ToastHandle {
  update(patch: Partial<ToastView>): void;
  dismiss(): void;
}

let nf = new Intl.NumberFormat();
let strings: OverlayStrings['strings'] = {};
let lang = 'en';
let locale: string | undefined;
let loading: Promise<void> | null = null;

function applyStrings(v: OverlayStrings | null) {
  strings = v?.strings ?? {};
  locale = v?.locale;
  lang = v?.locale?.split('-')[0] || 'en';
  try {
    nf = new Intl.NumberFormat(v?.locale);
  } catch {
    nf = new Intl.NumberFormat();
  }
}

/** Load the active UI language's overlay strings and follow changes. Idempotent. */
export function loadOverlayStrings(): Promise<void> {
  loading ??= overlayStringsItem
    .getValue()
    .then((v) => {
      applyStrings(v);
      overlayStringsItem.watch(applyStrings);
    })
    .catch(() => undefined);
  return loading;
}

const PLURAL_RE = /\{(\w+),\s*plural,\s*((?:(?:=\d+|zero|one|two|few|many|other)\s*\{[^{}]*\}\s*)+)\}/g;
const OPTION_RE = /(=\d+|zero|one|two|few|many|other)\s*\{([^{}]*)\}/g;

function selectPlural(n: number, options: string): string {
  const forms = new Map<string, string>();
  for (const m of options.matchAll(OPTION_RE)) forms.set(m[1]!, m[2]!);
  let rule = 'other';
  try {
    rule = new Intl.PluralRules(locale ?? lang).select(n);
  } catch {
    /* unknown locale: "other" */
  }
  return (forms.get(`=${n}`) ?? forms.get(rule) ?? forms.get('other') ?? '').replace(/#/g, nf.format(n));
}

/**
 * Overlay string in the active language. `{name}` placeholders (numbers are
 * locale-formatted) and `{count, plural, one {…} other {…}}`.
 */
export function ot(key: OverlayKey, vars?: Record<string, string | number>): string {
  const msg = strings[key] ?? OVERLAY_EN[key];
  if (!vars) return msg;
  return msg
    .replace(PLURAL_RE, (m, k: string, options: string) => {
      const v = vars[k];
      return typeof v === 'number' ? selectPlural(v, options) : m;
    })
    .replace(/\{(\w+)\}/g, (m, k: string) => {
      const v = vars[k];
      return v === undefined ? m : typeof v === 'number' ? nf.format(v) : v;
    });
}

/** Display name of a category: translated for untouched built-ins. */
export function categoryLabel(c: { id: string; name: string; builtin: boolean }): string {
  return (c.builtin ? strings[`cat.${c.id}`] : undefined) ?? c.name;
}

/** Locale-formatted count (Indian grouping for Indian languages / en-IN). */
export function fmtCount(n: number): string {
  return nf.format(n);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function logo(): HTMLElement {
  const d = el('div', 'logo');
  // Parsed rather than assigned through innerHTML: the markup is a constant, and this keeps
  // store reviewers' "unsafe innerHTML" lint clean.
  d.append(document.importNode(new DOMParser().parseFromString(LOGO, 'image/svg+xml').documentElement, true));
  return d;
}

function button(a: OverlayAction, primary: boolean): HTMLButtonElement {
  const b = el('button', (a.kind ?? (primary ? 'primary' : 'ghost')) === 'primary' ? 'primary' : 'ghost', a.label);
  b.type = 'button';
  b.onclick = a.onClick;
  return b;
}

export class Overlay {
  private host = document.createElement('twtdash-ui');
  private root: ShadowRoot;
  private layer: HTMLDivElement;
  private card: HTMLDivElement | null = null;
  private pill: HTMLDivElement | null = null;
  private toastEl: HTMLDivElement | null = null;
  private toastTimer: number | undefined;

  constructor() {
    this.root = this.host.attachShadow({ mode: 'closed' });
    const style = el('style');
    style.textContent = CSS;
    this.layer = el('div', 'layer');
    this.root.append(style, this.layer);
    void loadOverlayStrings();
  }

  private mount() {
    this.layer.lang = lang;
    if (!this.host.isConnected) (document.body ?? document.documentElement).append(this.host);
  }

  showSync(view: SyncCardView) {
    this.mount();
    this.hidePill();
    const card = el('div', 'card');
    card.dataset.state = view.state;
    // The card itself is in a closed shadow root; the state on the host is all the page (and tests) can see.
    this.host.dataset.sync = view.state;
    card.setAttribute('role', view.state === 'error' ? 'alert' : 'status');
    card.setAttribute('aria-live', view.state === 'error' ? 'assertive' : 'polite');

    const head = el('div', 'row');
    const textBox = el('div');
    textBox.append(el('div', 'title', view.title), el('div', 'sub', view.subtitle));
    head.append(logo(), textBox);

    const bar = el('div', 'bar' + (view.state === 'done' ? ' full' : view.state === 'error' ? ' error' : view.state === 'paused' || view.state === 'stopped' ? ' paused' : ''));
    bar.append(el('i'));
    card.append(head, bar);

    if (view.stats) {
      const stats = el('div', 'stats');
      const s1 = el('div', 'stat');
      s1.append(el('b', 'count', nf.format(view.stats.found)), el('span', '', ot('overlay.found')));
      const s2 = el('div', 'stat');
      s2.append(el('b', 'count', nf.format(view.stats.added)), el('span', '', ot('overlay.new')));
      stats.append(s1, s2);
      card.append(stats);
    }
    if (view.hint) card.append(el('div', 'hint', view.hint));

    if (view.actions?.length) {
      const actions = el('div', 'actions');
      view.actions.forEach((a, i) => actions.append(button(a, i === 0)));
      card.append(actions);
    }
    if (view.onClose) {
      const x = el('button', 'x', '×');
      x.type = 'button';
      x.setAttribute('aria-label', ot('overlay.close'));
      x.onclick = view.onClose;
      card.append(x);
    }

    const wasShown = !!this.card;
    // Keep keyboard focus on the same action when the card re-renders.
    const focused = this.card?.contains(this.root.activeElement) ? [...this.card.querySelectorAll('button')].indexOf(this.root.activeElement as HTMLButtonElement) : -1;
    this.card?.remove();
    this.card = card;
    this.layer.append(card);
    if (focused >= 0) card.querySelectorAll('button')[focused]?.focus();
    if (wasShown) card.classList.add('show');
    else requestAnimationFrame(() => card.classList.add('show'));
  }

  hideSync() {
    const c = this.card;
    this.card = null;
    delete this.host.dataset.sync;
    if (!c) return;
    c.classList.remove('show');
    setTimeout(() => c.remove(), 250);
  }

  /** A small confirmation at the bottom left. Returns a handle to update or dismiss it. */
  toast(view: ToastView): ToastHandle {
    this.mount();
    this.toastEl?.remove();
    window.clearTimeout(this.toastTimer);
    const t = el('div', 'toast');
    t.setAttribute('role', 'status');
    t.setAttribute('aria-live', 'polite');
    const box = el('div', 'box');
    const t1 = el('div', 't1');
    const t2 = el('div', 't2');
    box.append(t1, t2);
    t.append(logo(), box);
    this.toastEl = t;
    this.layer.append(t);
    requestAnimationFrame(() => t.classList.add('show'));

    let current: ToastView = { duration: 5000, ...view };
    let actionBtn: HTMLButtonElement | null = null;
    let hovered = false;
    const dismiss = () => {
      window.clearTimeout(this.toastTimer);
      if (this.toastEl === t) this.toastEl = null;
      t.classList.remove('show');
      setTimeout(() => t.remove(), 300);
    };
    const arm = () => {
      window.clearTimeout(this.toastTimer);
      if (!hovered) this.toastTimer = window.setTimeout(dismiss, current.duration);
    };
    const render = () => {
      t1.textContent = current.title;
      t2.textContent = current.subtitle ?? '';
      t2.hidden = !current.subtitle;
      actionBtn?.remove();
      actionBtn = current.action ? button(current.action, false) : null;
      if (actionBtn) t.append(actionBtn);
    };
    const pause = () => {
      hovered = true;
      window.clearTimeout(this.toastTimer);
    };
    const resume = () => {
      hovered = t.matches(':hover') || t.contains(this.root.activeElement);
      if (!hovered) arm();
    };
    t.addEventListener('pointerenter', pause);
    t.addEventListener('pointerleave', resume);
    t.addEventListener('focusin', pause);
    t.addEventListener('focusout', () => setTimeout(resume));
    render();
    arm();

    return {
      update: (patch) => {
        if (this.toastEl !== t) return;
        current = { ...current, ...patch };
        render();
        arm();
      },
      dismiss,
    };
  }

  showPill(opts: { label: string; onSync: () => void; onOpen: () => void; onDismiss: () => void }) {
    if (this.card) return;
    this.mount();
    this.pill?.remove();
    const p = el('div', 'pill');
    const sync = button({ label: ot('overlay.sync'), onClick: opts.onSync }, true);
    const open = button({ label: ot('overlay.open'), onClick: opts.onOpen }, false);
    const close = el('button', 'ghost close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', ot('overlay.hideButton'));
    close.onclick = opts.onDismiss;
    p.append(logo(), el('span', 'label', opts.label), sync, open, close);
    this.pill = p;
    this.layer.append(p);
    requestAnimationFrame(() => p.classList.add('show'));
  }

  hidePill() {
    const p = this.pill;
    this.pill = null;
    if (!p) return;
    p.classList.remove('show');
    setTimeout(() => p.remove(), 250);
  }

  get pillVisible() {
    return !!this.pill;
  }
}
