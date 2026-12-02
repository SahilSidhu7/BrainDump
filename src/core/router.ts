import { DB, getNum, now } from './db';
import { cosine, fromBlob, toBlob } from './embed';
import { addEdge, nearestBranches, refreshBranchVector } from './graph';

export interface Placement {
  branchId: number | null; // null = Inbox
  score: number | null;
  related: number[]; // other branches that were almost as close
  candidates: { branchId: number; sim: number }[];
}

/**
 * Decide where a note vector belongs. Pure read; does not write.
 *
 * 1. Below `autoThreshold` -> Inbox.
 * 2. If an unrelated branch (not an ancestor/descendant of the winner) is within `minGap`,
 *    the call is ambiguous: file into the two branches' closest common ancestor, or the Inbox
 *    if they share none. A score above `strongThreshold` skips this check.
 * 3. Unrelated branches within `relatedMargin` of the winner become "related" cross-links.
 */
export function decide(db: DB, v: Float32Array, excludeNoteId?: number): Placement {
  const auto = getNum(db, 'autoThreshold');
  const margin = getNum(db, 'relatedMargin');
  const minGap = getNum(db, 'minGap');
  const strong = getNum(db, 'strongThreshold');
  const candidates = branchScores(db, v, excludeNoteId);
  let top = candidates[0];
  if (!top || top.sim < auto) {
    return { branchId: null, score: top?.sim ?? null, related: [], candidates };
  }
  // Specificity must be earned: go into a child only if it beats its parent by minGap.
  const simOf = new Map(candidates.map((c) => [c.branchId, c.sim]));
  for (const anc of ancestors(db, top.branchId).slice(1)) {
    const s = simOf.get(anc);
    if (s == null || top.sim - s >= minGap) break;
    top = { branchId: anc, sim: Math.max(s, top.sim) };
  }
  const topLine = lineage(db, top.branchId);
  const rivals = candidates.slice(1).filter((c) => !topLine.has(c.branchId));
  const related = rivals.filter((c) => c.sim >= auto && top.sim - c.sim <= margin).map((c) => c.branchId);
  const rival = rivals[0];
  if (rival && top.sim < strong && top.sim - rival.sim < minGap) {
    const common = commonAncestor(db, top.branchId, rival.branchId);
    const commonSim = candidates.find((c) => c.branchId === common)?.sim ?? null;
    return { branchId: common, score: common != null ? commonSim ?? top.sim : top.sim, related: [], candidates };
  }
  return { branchId: top.branchId, score: top.sim, related, candidates };
}

/**
 * Score every branch for a note vector:
 *   score = max(similarity to the branch description,
 *               mean similarity to the branch's 2 nearest notes - noteOffset)
 * Note-to-note similarities run higher than note-to-description ones, so `noteOffset` puts both
 * on one scale. Only a branch's *own* notes count, so a busy parent does not swallow its children.
 */
export function branchScores(db: DB, v: Float32Array, excludeNoteId?: number): { branchId: number; sim: number }[] {
  const offset = getNum(db, 'noteOffset');
  const scores = new Map<number, number>();
  for (const c of nearestBranches(db, v, 256)) scores.set(c.branchId, c.sim);

  const total = (db.prepare('SELECT count(*) c FROM note_vec').get() as { c: number }).c;
  if (total) {
    const knn = db
      .prepare(
        `SELECT n.branch_id, 1 - k.distance AS sim
         FROM (SELECT note_id, distance FROM note_vec WHERE embedding MATCH ? AND k = ?) k
         JOIN notes n ON n.id = k.note_id
         WHERE n.branch_id IS NOT NULL AND n.id IS NOT ?`,
      )
      .all(toBlob(v), Math.min(40, total), excludeNoteId ?? null) as { branch_id: number; sim: number }[];
    const byBranch = new Map<number, number[]>();
    for (const r of knn) byBranch.set(r.branch_id, [...(byBranch.get(r.branch_id) ?? []), r.sim]);
    for (const [b, sims] of byBranch) {
      const top2 = sims.sort((x, y) => y - x).slice(0, 2);
      const s = top2.reduce((a, x) => a + x, 0) / top2.length - offset;
      if (s > (scores.get(b) ?? -1)) scores.set(b, s);
    }
  }
  return [...scores.entries()].map(([branchId, sim]) => ({ branchId, sim })).sort((a, b) => b.sim - a.sim);
}

function ancestors(db: DB, id: number): number[] {
  const out: number[] = [];
  let cur: number | null = id;
  for (let i = 0; cur != null && i < 100; i++) {
    out.push(cur);
    cur = (db.prepare('SELECT parent_id FROM branches WHERE id = ?').get(cur) as { parent_id: number | null } | undefined)?.parent_id ?? null;
  }
  return out; // self first, root last
}

/** The branch itself, its ancestors and its descendants. */
export function lineage(db: DB, id: number): Set<number> {
  const set = new Set(ancestors(db, id));
  const rows = db
    .prepare('WITH RECURSIVE d(id) AS (SELECT id FROM branches WHERE parent_id = ? UNION SELECT b.id FROM branches b JOIN d ON b.parent_id = d.id) SELECT id FROM d')
    .all(id) as { id: number }[];
  for (const r of rows) set.add(r.id);
  return set;
}

function commonAncestor(db: DB, a: number, b: number): number | null {
  const bs = new Set(ancestors(db, b));
  return ancestors(db, a).find((x) => bs.has(x)) ?? null;
}

/** Applies a placement for an existing note row: updates branch vectors and related edges. */
export function applyPlacement(db: DB, noteId: number, p: Placement): void {
  db.prepare('UPDATE notes SET branch_id = ?, score = ? WHERE id = ?').run(p.branchId, p.score, noteId);
  if (p.branchId != null) {
    refreshBranchVector(db, p.branchId);
    for (const r of p.related) addEdge(db, p.branchId, r, 'related');
  }
}

const STOP = new Set(
  (
    'the and for that with this from have are was were will would could should about into your you our they them ' +
    'their there then than what when where which while who how why not but can just like also some more most very ' +
    'make need want use using used get got its it\'s been being has had does did doing one two new idea ideas note ' +
    'notes thing things maybe really should able each other over only same such too all any via per lot lots'
  ).split(/\s+/),
);

export function tokens(text: string): string[] {
  return (text.toLowerCase().match(/[a-z][a-z0-9+#.-]{2,}/g) ?? [])
    .map((t) => t.replace(/[.-]+$/, ''))
    .filter((t) => t.length > 2 && !STOP.has(t));
}

/** Top distinguishing keywords of a set of texts relative to the whole corpus (tf-idf). */
export function keywords(db: DB, texts: string[], n = 3): string[] {
  const tf = new Map<string, number>();
  for (const t of texts) for (const w of new Set(tokens(t))) tf.set(w, (tf.get(w) ?? 0) + 1);
  const total = (db.prepare('SELECT count(*) c FROM notes').get() as { c: number }).c || 1;
  const dfStmt = db.prepare('SELECT count(*) c FROM notes_fts WHERE notes_fts MATCH ?');
  const scored = [...tf.entries()].map(([w, f]) => {
    let df = 1;
    try {
      df = (dfStmt.get(`"${w.replace(/"/g, '')}"`) as { c: number }).c || 1;
    } catch {
      /* odd token for fts; ignore */
    }
    return { w, s: f * Math.log(1 + total / df) };
  });
  return scored.sort((a, b) => b.s - a.s).slice(0, n).map((x) => x.w);
}

export interface NewBranchSuggestion {
  noteIds: number[];
  name: string;
  description: string;
}

/**
 * After a note lands in the Inbox, look for a cluster of similar Inbox notes.
 * If enough of them gather, propose a new branch for them (never auto-created).
 */
export function maybeSuggestBranch(db: DB, noteId: number): number | null {
  const thr = getNum(db, 'clusterThreshold');
  const min = getNum(db, 'clusterMin');
  const inbox = db
    .prepare('SELECT id, title, body, embedding FROM notes WHERE branch_id IS NULL AND project_id IS NULL')
    .all() as { id: number; title: string; body: string; embedding: Buffer }[];
  const me = inbox.find((n) => n.id === noteId);
  if (!me) return null;
  const mv = fromBlob(me.embedding)!;
  const cluster = inbox.filter((n) => n.id === noteId || cosine(mv, fromBlob(n.embedding)!) >= thr);
  if (cluster.length < min) return null;

  // Skip if a pending suggestion already covers most of this cluster; extend it instead.
  const pending = db
    .prepare("SELECT id, payload_json FROM suggestions WHERE type = 'new_branch' AND status = 'pending'")
    .all() as { id: number; payload_json: string }[];
  const ids = cluster.map((n) => n.id);
  for (const s of pending) {
    const p = JSON.parse(s.payload_json) as NewBranchSuggestion;
    const overlap = p.noteIds.filter((i) => ids.includes(i)).length;
    if (overlap >= Math.min(2, p.noteIds.length)) {
      p.noteIds = [...new Set([...p.noteIds, ...ids])];
      db.prepare('UPDATE suggestions SET payload_json = ? WHERE id = ?').run(JSON.stringify(p), s.id);
      return s.id;
    }
  }

  const kws = keywords(db, cluster.map((n) => `${n.title}\n${n.body}`));
  const name = kws.length ? kws.slice(0, 2).map(cap).join(' & ') : cap(me.title.slice(0, 30));
  const description = `Notes about ${kws.join(', ') || me.title}. e.g. "${cluster[0].title.slice(0, 60)}"`;
  const payload: NewBranchSuggestion = { noteIds: ids, name, description };
  const r = db
    .prepare("INSERT INTO suggestions(type, payload_json, created_at) VALUES ('new_branch', ?, ?)")
    .run(JSON.stringify(payload), now());
  return Number(r.lastInsertRowid);
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Re-run placement for everything in the Inbox (e.g. after a new branch appears). Returns moved count. */
export function rerouteInbox(db: DB): number {
  const inbox = db.prepare('SELECT id, embedding FROM notes WHERE branch_id IS NULL').all() as {
    id: number;
    embedding: Buffer;
  }[];
  let moved = 0;
  for (const n of inbox) {
    const p = decide(db, fromBlob(n.embedding)!, n.id);
    if (p.branchId != null) {
      applyPlacement(db, n.id, p);
      moved++;
    } else {
      db.prepare('UPDATE notes SET score = ? WHERE id = ?').run(p.score, n.id);
    }
  }
  return moved;
}
