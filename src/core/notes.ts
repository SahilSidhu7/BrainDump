import { DB, now } from './db';
import { embed, embedQuery, toBlob } from './embed';
import { noteText } from './maintenance';
import { detectKind } from './kind';
import { branchPath, createBranch, refreshBranchVector, setVec } from './graph';
import { applyPlacement, decide, maybeSuggestBranch, NewBranchSuggestion, rerouteInbox } from './router';

export interface Note {
  id: number;
  branch_id: number | null;
  project_id: number | null;
  title: string;
  body: string;
  kind: string;
  score: number | null;
  created_at: number;
  updated_at: number;
}

const NOTE_COLS = 'id, branch_id, project_id, title, body, kind, score, created_at, updated_at';

export function deriveTitle(text: string): string {
  const first = text.trim().split(/\r?\n/)[0].replace(/^#+\s*/, '').trim();
  return first.length > 80 ? first.slice(0, 77) + '...' : first || 'Untitled';
}

export interface CaptureResult {
  note: Note;
  path: string;
  score: number | null;
  related: string[];
  suggestionId: number | null;
}

/** Store a note and file it by meaning. `branchId` forces a location (null = Inbox). */
export async function addNote(
  db: DB,
  input: { text: string; title?: string; kind?: string; projectId?: number | null; branchId?: number | null },
): Promise<CaptureResult> {
  const text = input.text.trim();
  if (!text) throw new Error('Note is empty');
  const title = input.title?.trim() || deriveTitle(text);
  const v = await embed(noteText(title, text));
  const kind = !input.kind || input.kind === 'auto' ? await detectKind(text, v) : input.kind;
  const result = db.transaction(() => {
    const t = now();
    const r = db
      .prepare(
        'INSERT INTO notes(branch_id, project_id, title, body, kind, embedding, created_at, updated_at) VALUES (NULL, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(input.projectId ?? null, title, text, kind, toBlob(v), t, t);
    const id = Number(r.lastInsertRowid);
    setVec(db, 'note_vec', id, v);
    const p =
      input.branchId !== undefined
        ? { branchId: input.branchId, score: null, related: [], candidates: [] }
        : decide(db, v, id);
    applyPlacement(db, id, p);
    const suggestionId = p.branchId == null ? maybeSuggestBranch(db, id) : null;
    return { id, p, suggestionId };
  })();
  return {
    note: getNote(db, result.id)!,
    path: branchPath(db, result.p.branchId),
    score: result.p.score,
    related: result.p.related.map((b) => branchPath(db, b)),
    suggestionId: result.suggestionId,
  };
}

export async function updateNote(db: DB, id: number, patch: { text?: string; title?: string; kind?: string }) {
  const n = getNote(db, id);
  if (!n) throw new Error(`No note ${id}`);
  const body = patch.text?.trim() ?? n.body;
  const title = patch.title?.trim() || (patch.text ? deriveTitle(body) : n.title);
  const v = await embed(noteText(title, body));
  db.transaction(() => {
    db.prepare('UPDATE notes SET title = ?, body = ?, kind = ?, embedding = ?, updated_at = ? WHERE id = ?').run(
      title,
      body,
      patch.kind ?? n.kind,
      toBlob(v),
      now(),
      id,
    );
    setVec(db, 'note_vec', id, v);
    if (n.branch_id != null) refreshBranchVector(db, n.branch_id);
  })();
  return getNote(db, id)!;
}

export function moveNote(db: DB, id: number, branchId: number | null): Note {
  const n = getNote(db, id);
  if (!n) throw new Error(`No note ${id}`);
  db.transaction(() => {
    db.prepare('UPDATE notes SET branch_id = ?, score = NULL, updated_at = ? WHERE id = ?').run(branchId, now(), id);
    if (n.branch_id != null) refreshBranchVector(db, n.branch_id);
    if (branchId != null) refreshBranchVector(db, branchId);
  })();
  return getNote(db, id)!;
}

export function deleteNote(db: DB, id: number): void {
  const n = getNote(db, id);
  if (!n) return;
  db.transaction(() => {
    db.prepare('DELETE FROM note_vec WHERE note_id = ?').run(BigInt(id));
    db.prepare('DELETE FROM notes WHERE id = ?').run(id);
    if (n.branch_id != null) refreshBranchVector(db, n.branch_id);
  })();
}

export function getNote(db: DB, id: number): Note | undefined {
  return db.prepare(`SELECT ${NOTE_COLS} FROM notes WHERE id = ?`).get(id) as Note | undefined;
}

export function listNotes(db: DB, opts: { branchId?: number | null; projectId?: number; limit?: number } = {}): Note[] {
  const where: string[] = [];
  const args: unknown[] = [];
  if (opts.branchId !== undefined) {
    where.push('branch_id IS ?');
    args.push(opts.branchId);
  }
  if (opts.projectId !== undefined) {
    where.push('project_id = ?');
    args.push(opts.projectId);
  }
  const sql = `SELECT ${NOTE_COLS} FROM notes ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC LIMIT ?`;
  return db.prepare(sql).all(...args, opts.limit ?? 500) as Note[];
}

export interface SearchHit {
  id: number;
  title: string;
  snippet: string;
  path: string;
  score: number;
  kind: string;
}

function snippet(body: string, n = 140) {
  const s = body.replace(/\s+/g, ' ').trim();
  return s.length > n ? s.slice(0, n - 3) + '...' : s;
}

/** Hybrid search: semantic KNN blended with keyword (FTS5) matches. */
export async function search(
  db: DB,
  query: string,
  k = 8,
  scope?: { branchId?: number; projectId?: number; kind?: string },
): Promise<SearchHit[]> {
  const q = query.trim();
  if (!q) return [];
  const v = await embedQuery(q);
  const scores = new Map<number, number>();
  const knn = db
    .prepare('SELECT note_id, distance FROM note_vec WHERE embedding MATCH ? AND k = ? ORDER BY distance')
    .all(toBlob(v), Math.max(k * 4, 20)) as { note_id: number | bigint; distance: number }[];
  for (const r of knn) scores.set(Number(r.note_id), 1 - r.distance);
  const ftsQ = q
    .split(/\s+/)
    .map((w) => w.replace(/["*():^]/g, ''))
    .filter(Boolean)
    .map((w) => `"${w}"*`)
    .join(' OR ');
  if (ftsQ) {
    try {
      const fts = db
        .prepare('SELECT rowid, bm25(notes_fts) r FROM notes_fts WHERE notes_fts MATCH ? ORDER BY r LIMIT ?')
        .all(ftsQ, k * 4) as { rowid: number; r: number }[];
      fts.forEach((row, i) => scores.set(row.rowid, (scores.get(row.rowid) ?? 0) + 0.25 / (1 + i * 0.3)));
    } catch {
      /* malformed fts query; semantic results still stand */
    }
  }
  const hits: SearchHit[] = [];
  for (const [id, score] of [...scores.entries()].sort((a, b) => b[1] - a[1])) {
    const n = getNote(db, id);
    if (!n) continue;
    if (scope?.branchId !== undefined && n.branch_id !== scope.branchId) continue;
    if (scope?.projectId !== undefined && n.project_id !== scope.projectId) continue;
    if (scope?.kind && n.kind !== scope.kind) continue;
    hits.push({ id, title: n.title, snippet: snippet(n.body), path: branchPath(db, n.branch_id), score, kind: n.kind });
    if (hits.length >= k) break;
  }
  return hits;
}

export interface Suggestion {
  id: number;
  type: string;
  payload: NewBranchSuggestion;
  status: string;
  created_at: number;
}

export function listSuggestions(db: DB, status = 'pending'): Suggestion[] {
  return (
    db.prepare('SELECT * FROM suggestions WHERE status = ? ORDER BY created_at DESC').all(status) as {
      id: number;
      type: string;
      payload_json: string;
      status: string;
      created_at: number;
    }[]
  ).map((r) => ({ id: r.id, type: r.type, payload: JSON.parse(r.payload_json), status: r.status, created_at: r.created_at }));
}

/** Accept a new-branch suggestion: create the branch, move its notes in, then re-route the rest of the Inbox. */
export async function acceptSuggestion(
  db: DB,
  id: number,
  overrides: { name?: string; description?: string; parentId?: number | null } = {},
) {
  const s = listSuggestions(db).find((x) => x.id === id);
  if (!s) throw new Error(`No pending suggestion ${id}`);
  const branch = await createBranch(db, {
    name: overrides.name || s.payload.name,
    description: overrides.description || s.payload.description,
    parentId: overrides.parentId ?? null,
  });
  const moved = db.transaction(() => {
    let moved = 0;
    for (const nid of s.payload.noteIds) {
      const n = getNote(db, nid);
      if (n && n.branch_id == null) {
        db.prepare('UPDATE notes SET branch_id = ?, score = NULL WHERE id = ?').run(branch.id, nid);
        moved++;
      }
    }
    refreshBranchVector(db, branch.id);
    db.prepare("UPDATE suggestions SET status = 'accepted' WHERE id = ?").run(id);
    return moved + rerouteInbox(db);
  })();
  return { branch, moved };
}

export function dismissSuggestion(db: DB, id: number): void {
  db.prepare("UPDATE suggestions SET status = 'dismissed' WHERE id = ?").run(id);
}
