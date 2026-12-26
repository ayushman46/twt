import { useCallback, useSyncExternalStore } from 'react';

export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (cb: () => void) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', cb);
      return () => mq.removeEventListener('change', cb);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

const PHONE = '(max-width: 767.98px)';

/** Below 768px the app is laid out for a thumb: the tab bar at the bottom, the menu as a sheet. */
export const usePhone = () => useMedia(PHONE);
/** The same, asked once. */
export const isPhone = () => window.matchMedia(PHONE).matches;
/** 768 to 1023px: the icon rail, and the full sidebar as a drawer. */
export const useTablet = () => useMedia('(min-width: 768px) and (max-width: 1023.98px)');
/** The rail does not fit with everything in it (36px buttons for a mouse, 44px for a finger). */
export const useShortRail = () => useMedia('(max-height: 719.98px), (pointer: coarse) and (max-height: 849.98px)');
