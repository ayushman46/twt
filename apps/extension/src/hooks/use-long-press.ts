/**
 * hooks/use-long-press.ts. A finger held on a post selects it; from then on a tap anywhere on a post does. Heard on the document, so tiles and rows need nothing of
 * their own; mounted by BulkBar, which is only in the library.
 */
import { useEffect } from 'react';
import { useUi } from '@/store/ui';

const HOLD_MS = 450;
/** What the browser still makes of a touch (a click) comes within this time; a click later than that is a new one, or the keyboard's. */
const AFTER_MS = 400;
/** Further than this and it is a scroll. */
const SLOP = 8;

export function useLongPressSelect() {
  useEffect(() => {
    let press: { id: string; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
    /** This touch selected the post, or moved: what the browser still makes of it (a click, a link's menu) must not count. */
    let took = false;
    let forget: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      if (press) clearTimeout(press.timer);
      press = null;
    };
    const lift = () => {
      end();
      clearTimeout(forget);
      if (took) forget = setTimeout(() => (took = false), AFTER_MS);
    };
    const down = (e: PointerEvent) => {
      end();
      clearTimeout(forget);
      took = false;
      // A second finger is a pinch.
      if (e.pointerType !== 'touch' || !e.isPrimary || !(e.target instanceof Element)) return;
      const id = e.target.closest<HTMLElement>('main [data-id]')?.dataset.id;
      if (!id || e.target.closest('input, textarea, video')) return;
      const timer = setTimeout(() => {
        press = null;
        took = true;
        useUi.getState().toggleSelect(id);
        navigator.vibrate?.(10);
      }, HOLD_MS);
      press = { id, x: e.clientX, y: e.clientY, timer };
    };
    const move = (e: PointerEvent) => {
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= SLOP) {
        end();
        // Up to 15px or so Chrome still calls it a tap, and would open the post.
        took = true;
      }
    };
    const click = (e: MouseEvent) => {
      // While posts are being selected, a finger on a post's picture or link means the post as well: on a phone they are most of it.
      const ui = useUi.getState();
      const at = !took && (ui.selectMode || ui.selection.size) && (e as PointerEvent).pointerType === 'touch' && e.target instanceof Element ? e.target.closest('a, [data-picture]') : null;
      const id = at?.closest<HTMLElement>('main [data-id]')?.dataset.id;
      if (!took && !id) return;
      took = false;
      e.preventDefault();
      e.stopPropagation();
      if (id) ui.toggleSelect(id);
    };
    /** The link's menu, and Android picking a link or picture up to drag it, which would end the touch. */
    const own = (e: Event) => {
      if (press || took) e.preventDefault();
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointermove', move, { capture: true, passive: true });
    document.addEventListener('pointerup', lift, true);
    // The browser took the touch to scroll with (or, once the post is selected, for its own long press).
    document.addEventListener('pointercancel', lift, true);
    document.addEventListener('click', click, true);
    document.addEventListener('contextmenu', own, true);
    document.addEventListener('dragstart', own, true);
    return () => {
      end();
      clearTimeout(forget);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', lift, true);
      document.removeEventListener('pointercancel', lift, true);
      document.removeEventListener('click', click, true);
      document.removeEventListener('contextmenu', own, true);
      document.removeEventListener('dragstart', own, true);
    };
  }, []);
}
