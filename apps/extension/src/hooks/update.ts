import { useSettings, useStorageItem } from '@/hooks/data';
import { HAS_UPDATE_CHECK } from '@/lib/build';
import { currentVersion, EMPTY_UPDATE_STATE, unseenUpdate, updateStateItem, type UpdateState, type VersionInfo } from '@/lib/update-check';

export const useUpdateState = (): UpdateState => useStorageItem(updateStateItem, EMPTY_UPDATE_STATE) ?? EMPTY_UPDATE_STATE;

/** A newer version nobody has read about yet. */
export function useUnseenUpdate(): VersionInfo | null {
  const state = useUpdateState();
  const [settings, , loaded] = useSettings();
  return HAS_UPDATE_CHECK && loaded ? unseenUpdate(state, currentVersion(), settings.updateCheck) : null;
}
