import { embed } from './embed';

export const KINDS = ['note', 'idea', 'task', 'log'] as const;
export type Kind = (typeof KINDS)[number];

/**
 * Works out the type of a capture ("Auto"). Clear wording decides first: "todo", a checkbox,
 * "idea:", "what if", "today I". Otherwise the note's embedding is compared with a short
 * description of each type, and a plain note is the fallback when nothing stands out.
 */
export async function detectKind(text: string, vector?: Float32Array): Promise<Kind> {
  const rule = kindByRule(text);
  if (rule) return rule;
  const v = vector ?? (await embed(text));
  const protos = await prototypes();
  let best: Kind = 'note';
  let bestScore = -1;
  let noteScore = 0;
  for (const k of KINDS) {
    const s = score(v, protos[k]);
    if (k === 'note') noteScore = s;
    if (s > bestScore) [best, bestScore] = [k, s];
  }
  // Only leave "note" when another type wins clearly.
  return best !== 'note' && bestScore - noteScore < 0.02 ? 'note' : best;
}

const TASK =
  /^\s*(?:[-*]\s*\[[ x]?\]|todo\b|to-do\b|task\b|remember to\b|don'?t forget\b|need to\b|must\b|should\b|i (?:need|have|must|should) to\b|(?:call|email|buy|book|fix|finish|send|pay|schedule|renew|submit|review|reply|cancel|update|install|order|pick up|clean|follow up)\b)/i;
const IDEA =
  /^\s*(?:idea\b|what if\b|how about\b|maybe (?:i|we) (?:could|should)\b|(?:i|we) could (?:build|make|create|start)\b|(?:an?|the) (?:app|tool|site|game|startup|service|plugin|bot) (?:that|for|which)\b|wouldn'?t it be (?:cool|nice)\b|concept\b)|\bidea\b.*[:\-]/i;
const LOG =
  /^\s*(?:log\b|today\b|yesterday\b|this (?:morning|afternoon|evening)\b|(?:i |we )?(?:finished|shipped|fixed|deployed|completed|released|merged|spent|worked on|went|met|had|did|learned|tried)\b|done\b|\d{1,2}[:.]\d{2}\b)/i;

export function kindByRule(text: string): Kind | null {
  const t = text.trim();
  const tag = /^(note|idea|task|todo|log)\s*:/i.exec(t)?.[1].toLowerCase();
  if (tag) return tag === 'todo' ? 'task' : (tag as Kind);
  if (TASK.test(t)) return 'task';
  if (IDEA.test(t)) return 'idea';
  if (LOG.test(t)) return 'log';
  return null;
}

/** A few typical captures per type; a new note takes the type of the examples it sits closest to. */
const EXAMPLES: Record<Kind, string[]> = {
  note: [
    'The capital of Canada is Ottawa',
    'Postgres VACUUM reclaims space from dead rows',
    'Carbonara is made with guanciale, eggs and pecorino',
    'HTTP 429 means too many requests',
    'Rust closures capture variables by reference unless you use move',
    'Good article on CSS container queries: https://example.com/cq',
    'Sourdough starter needs feeding every 12 hours at room temperature',
    'My bike tyre pressure should be 80 psi',
  ],
  idea: [
    'An app that reminds me to water plants based on the weather',
    'A browser extension that blocks distracting sites during focus time',
    'Startup idea: marketplace for renting camera gear between neighbours',
    'Feature: let the graph suggest merging similar branches',
    'A game where you build cities out of music',
    'Write a blog series on building a second brain',
    'A CLI tool that turns git history into a changelog automatically',
    'Podcast about indie developers who quit their jobs',
  ],
  task: [
    'Renew passport before the trip',
    'Dentist appointment on Tuesday at 3pm',
    'Pay the electricity bill by Friday',
    'Groceries and laundry this weekend',
    'Reply to the landlord about the lease',
    'Fix the login bug before the release',
    "Pick up Mom's prescription",
    'Send the invoice to the client',
  ],
  log: [
    'Finished the router tests and pushed them',
    'Met with the design team, agreed on the new colours',
    'Ran 5k this morning in 27 minutes',
    'Spent two hours debugging the build, it was a stale cache',
    'Shipped version 0.2 to beta users today',
    'Had a long call with Sam about the roadmap',
    'Read three chapters of the book tonight',
    'Deployed the API and the error rate dropped',
  ],
};

let cache: Promise<Record<Kind, Float32Array[]>> | null = null;
function prototypes() {
  cache ??= (async () => {
    const out = {} as Record<Kind, Float32Array[]>;
    for (const k of KINDS) out[k] = await Promise.all(EXAMPLES[k].map((e) => embed(e)));
    return out;
  })();
  return cache;
}

/** Mean similarity to the 3 closest examples of a type. */
function score(v: Float32Array, examples: Float32Array[]) {
  const sims = examples.map((e) => dot(v, e)).sort((a, b) => b - a);
  return (sims[0] + sims[1] + sims[2]) / 3;
}

function dot(a: Float32Array, b: Float32Array) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
