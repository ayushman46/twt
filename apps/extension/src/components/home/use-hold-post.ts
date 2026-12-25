import { useLayoutEffect, useRef, type RefObject } from 'react';
import { useUi } from '@/store/ui';

const cardOf = (id: string) => document.querySelector<HTMLElement>(`main [data-id="${CSS.escape(id)}"]`);
const scrollTo = (top: number) => window.scrollTo({ top, behavior: 'instant' });

/**
 * The docked reading pane takes a third of the page, and Home's columns move with it. The post you opened stays
 * at the height you clicked it at, and closing the pane puts the page back. `end` is an empty element at the end
 * of the page: it grows when the page is too short to scroll that far.
 */
export function useHoldPost(docked: boolean, end: RefObject<HTMLElement | null>) {
  const open = useUi((s) => s.activeId !== null);
  /** Where the post was on screen, read before React moves anything. */
  const before = useRef<{ id: string; top: number; y: number } | null>(null);
  /** How the page stood before the pane opened, and where it was put then. */
  const opened = useRef<{ id: string; from: number; to: number } | null>(null);

  useLayoutEffect(
    () =>
      useUi.subscribe((s, was) => {
        if ((s.activeId === null) === (was.activeId === null)) return;
        const id = (s.activeId ?? was.activeId)!;
        const r = cardOf(id)?.getBoundingClientRect();
        // On close a post that is out of sight holds nothing: its focus brings it back into view.
        before.current = r && (s.activeId !== null || (r.bottom > 0 && r.top < window.innerHeight)) ? { id, top: r.top, y: window.scrollY } : null;
      }),
    [],
  );

  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    if (!open && end.current) end.current.style.height = '';
    if (!was || !docked) return;
    const back = !open && opened.current?.id === was.id && Math.abs(opened.current.to - was.y) < 2 ? opened.current.from : undefined;
    const hold = () => {
      const card = cardOf(was.id);
      if (!card) return;
      const y = back ?? window.scrollY + card.getBoundingClientRect().top - was.top;
      const short = y - (document.documentElement.scrollHeight - window.innerHeight);
      if (open && short > 0 && end.current) end.current.style.height = `${end.current.offsetHeight + Math.ceil(short)}px`;
      if (Math.abs(y - window.scrollY) >= 1) scrollTo(y);
    };
    hold();
    opened.current = open ? { id: was.id, from: was.y, to: window.scrollY } : null;
    // Once more after the browser's own scroll anchoring and the focus that goes back to the post.
    const raf = requestAnimationFrame(hold);
    return () => cancelAnimationFrame(raf);
  }, [open, docked]); // eslint-disable-line react-hooks/exhaustive-deps
}
