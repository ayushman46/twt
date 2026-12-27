/**
 * E and D take the post away. Typed as part of a word, by someone who thinks the cursor is in the search field, they
 * must not: "kept data" would archive one post and remove two. So they wait a moment, and any other letter close
 * before or after them drops them. J, K, the arrows and every key that is not a letter say that it was meant: it is done
 * at once. So does the same letter again, unless it came close after another one, as in "keep".
 */
export const HOLD_MS = 200;

const moves = (key: string) => key === 'j' || key === 'k';

export class KeyHold {
  private held: { key: string; run: () => void; close: boolean; timer: ReturnType<typeof setTimeout> } | null = null;
  /** The last letter of a word. */
  private typed = -Infinity;
  private last = { key: '', at: -Infinity };
  /** The key just pressed came close after another letter. */
  private close = false;

  /** Every key comes here first (not a repeat). Returns what was held, when this key says that it was meant: do it before the key's own work. */
  press(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>): (() => void) | undefined {
    // Ctrl+A is a command, not the letter A.
    const letter = e.key.length === 1 && !(e.ctrlKey || e.metaKey || e.altKey);
    const key = letter ? e.key.toLowerCase() : e.key;
    if (key === 'Shift') return;
    const { held } = this;
    if (held) clearTimeout(held.timer);
    this.held = null;
    const meant = !!held && (!letter || (key === held.key && !held.close) || moves(key));
    if (letter) {
      const at = Date.now();
      this.close = key !== this.last.key && at - this.last.at < HOLD_MS;
      this.last = { key, at };
      const inWord = at - this.typed < HOLD_MS;
      // J, K, X, E and D begin no word: X, J, E in a row selects two posts and archives them.
      if (inWord || (held && !meant) || !'jkxed'.includes(key)) this.typed = at;
    }
    return meant ? held!.run : undefined;
  }

  /** What E or D does, unless it is part of a word. */
  hold(key: string, run: () => void) {
    if (Date.now() - this.typed < HOLD_MS) return;
    const timer = setTimeout(() => {
      this.held = null;
      run();
    }, HOLD_MS);
    this.held = { key, run, close: this.close, timer };
    holding = this;
  }

  drop(): boolean {
    if (!this.held) return false;
    clearTimeout(this.held.timer);
    this.held = null;
    return true;
  }
}

let holding: KeyHold | null = null;

/** Z in that moment takes back the key that waits, and nothing older. False when none does. */
export const dropHeld = (): boolean => holding?.drop() ?? false;
