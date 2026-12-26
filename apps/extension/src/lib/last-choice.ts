/** What was chosen last for a post: Shift+C, Shift+M and Shift+T do it again for the next ones. Kept until the page is closed. */
import { onWipe } from './wipe-signal';

export interface Choice {
  category?: { id: string; name: string };
  collection?: { id: string; name: string };
  tag?: string;
}

let last: Choice = {};
export const lastChoice = () => last;
export const chose = (c: Choice) => void (last = { ...last, ...c });
onWipe(() => void (last = {}));
