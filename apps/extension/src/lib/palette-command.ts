/** "Go to shelf", "open settings", "switch to dark mode": a command said as a sentence, for the command palette. Pure. */
import { foldText } from './query';

export interface SaidCommand {
  /** What is left without the verb and the small words: "shelf", "dark mode". */
  rest: string;
  /** "Go to …", "switch to …": hardly the start of a search. "Open …" and "show …" may be ("open source"). */
  strong: boolean;
}

const LEAD = /^(?:please )?(?:((?:go|jump|back|(?:take|bring) me|switch|change|move)(?: back)? to|turn on)|open(?: up)?|show(?: me)?|view|see|visit|use|enable|change|set|start|go(?= home$))(?= )/;
/** Hindi puts the verb last. */
const TAIL = / (?:(पर (?:जाओ|जाएं|जाना है)|par jao)|खोलो|खोलें|खोलिए|दिखाओ|दिखाएं|लगाओ|लगाएं|चालू (?:करो|करें)|kholo|dikhao|lagao)$/;
/** These name the command themselves; what they are done to is the whole library anyway. */
const DOES = /^(?:please )?(export|download|back ?up|import|sync|copy)(?= )/;
const SMALL = /(?<= |^)(?:my|the|a|an|your|all|to|please|page|screen)(?= |$)/g;
const LIBRARY = /(?<= |^)(?:library|bookmarks|posts|everything|data)(?= |$)/g;

const tidy = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Undefined when it is not said as a command, or says nothing else. */
export function saidCommand(typed: string): SaidCommand | undefined {
  const q = tidy(foldText(typed));
  const does = DOES.exec(q);
  if (does) {
    const rest = tidy(q.replace(/^please /, '').replace(SMALL, ' ').replace(LIBRARY, ' '));
    return rest !== q ? { rest, strong: false } : undefined;
  }
  const lead = LEAD.exec(q);
  const tail = lead ? null : TAIL.exec(q);
  const only = lead ? q.slice(lead[0].length) : tail ? q.slice(0, tail.index) : /^my /.test(q) ? q : '';
  const rest = tidy(only.replace(SMALL, ' '));
  return rest ? { rest, strong: !!(lead?.[1] ?? tail?.[1]) } : undefined;
}
