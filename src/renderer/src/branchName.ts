// Picks a starting name for a branch created from a single note. The user can always edit it.

const GENERIC_PREFIX = /^(idea|note|notes|todo|to-?do|task|log|done|fixed|remember|reminder|question|q|tip|link)$/i;
const STOP = new Set('a an the and or but of for to in on at by with from about into my your our is are was be this that it i me we you how what why when some more new one two three four five ten day days week minutes hours every each'.split(' '));
const VERBS = /^(learn|learning|buy|get|try|make|start|fix|fixed|build|read|write|watch|call|book|practice|practise|remember|need|want|plan|check|find|look|add|use|ask|set|go|do|renew|send|email|pay|clean|update|finish|cancel|review|research|explore)$/i;

/** A short starting name for a new branch, from a note's title. */
export function guessBranchName(title: string): string {
  const t = title.trim();
  const m = /^([^:\n]{2,32}):\s*(.+)$/.exec(t);
  if (m && !GENERIC_PREFIX.test(m[1].trim())) return cap(m[1].trim());
  const rest = m ? m[2] : t;
  const words = rest.replace(/[^\p{L}\s'-]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !STOP.has(w.toLowerCase()));
  while (words.length > 1 && VERBS.test(words[0])) words.shift();
  return cap(words.slice(0, words[0]?.length > 3 ? 1 : 2).join(' ')) || 'New branch';
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
