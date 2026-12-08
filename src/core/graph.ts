import { DB, now } from './db';
import { embedQuery, fromBlob, mean, normalize, toBlob } from './embed';

export interface Branch {
  id: number;
  parent_id: number | null;
  name: string;
  description: string;
  /** A folder on disk this branch is about (optional), opened from its page. */
  path: string | null;
  note_count: number;
  created_at: number;
}

export interface Edge {
  src_id: number;
  dst_id: number;
  kind: string;
  weight: number;
}

const BRANCH_COLS = 'id, parent_id, name, description, path, note_count, created_at';

function setVec(db: DB, table: 'branch_vec' | 'note_vec', id: number, v: Float32Array) {
  const col = table === 'branch_vec' ? 'branch_id' : 'note_id';
  db.prepare(`DELETE FROM ${table} WHERE ${col} = ?`).run(BigInt(id));
  db.prepare(`INSERT INTO ${table}(${col}, embedding) VALUES (?, ?)`).run(BigInt(id), toBlob(v));
}
export { setVec };

export function branchText(name: string, description: string) {
  return description ? `${name}: ${description}` : name;
}

export async function createBranch(
  db: DB,
  input: { name: string; description?: string; parentId?: number | null; path?: string | null },
): Promise<Branch> {
  const name = input.name.trim();
  if (!name) throw new Error('Branch name is required');
  const description = (input.description ?? '').trim();
  if (input.parentId != null && !getBranch(db, input.parentId)) throw new Error(`No branch ${input.parentId}`);
  const v = await embedQuery(branchText(name, description));
  const id = db.transaction(() => {
    const r = db
      .prepare('INSERT INTO branches(parent_id, name, description, path, desc_emb, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(input.parentId ?? null, name, description, input.path?.trim() || null, toBlob(v), now());
    const id = Number(r.lastInsertRowid);
    setVec(db, 'branch_vec', id, v);
    return id;
  })();
  return getBranch(db, id)!;
}

export async function updateBranch(
  db: DB,
  id: number,
  patch: { name?: string; description?: string; parentId?: number | null; path?: string | null },
): Promise<Branch> {
  const b = getBranch(db, id);
  if (!b) throw new Error(`No branch ${id}`);
  const name = patch.name?.trim() || b.name;
  const description = patch.description?.trim() ?? b.description;
  let parentId = patch.parentId === undefined ? b.parent_id : patch.parentId;
  if (parentId === id || (parentId != null && isDescendant(db, parentId, id))) {
    throw new Error('A branch cannot be moved under itself');
  }
  const path = patch.path === undefined ? b.path : patch.path?.trim() || null;
  const v = await embedQuery(branchText(name, description));
  db.prepare('UPDATE branches SET name = ?, description = ?, parent_id = ?, path = ?, desc_emb = ? WHERE id = ?').run(
    name,
    description,
    parentId,
    path,
    toBlob(v),
    id,
  );
  refreshBranchVector(db, id);
  if (b.parent_id != null && b.parent_id !== parentId) refreshBranchVector(db, b.parent_id);
  return getBranch(db, id)!;
}

function isDescendant(db: DB, candidate: number, ancestor: number): boolean {
  let cur: number | null = candidate;
  for (let i = 0; cur != null && i < 1000; i++) {
    if (cur === ancestor) return true;
    cur = (db.prepare('SELECT parent_id FROM branches WHERE id = ?').get(cur) as { parent_id: number | null } | undefined)
      ?.parent_id ?? null;
  }
  return false;
}

/** Deletes a branch. Its notes go back to the Inbox; child branches move up to its parent. */
export function deleteBranch(db: DB, id: number): void {
  const b = getBranch(db, id);
  if (!b) return;
  db.transaction(() => {
    db.prepare('UPDATE branches SET parent_id = ? WHERE parent_id = ?').run(b.parent_id, id);
    db.prepare('UPDATE notes SET branch_id = NULL, score = NULL WHERE branch_id = ?').run(id);
    db.prepare('DELETE FROM branch_vec WHERE branch_id = ?').run(BigInt(id));
    db.prepare('DELETE FROM branches WHERE id = ?').run(id);
    if (b.parent_id != null) refreshBranchVector(db, b.parent_id);
  })();
}

/**
 * Keeps a branch's stored stats and routing vector in sync. The routing vector is the
 * description embedding only; what the branch actually contains is taken into account at
 * placement time by looking at the nearest individual notes (see router.decide). Blending
 * note centroids into the vector made busy parent branches attract everything.
 */
export function refreshBranchVector(db: DB, id: number): void {
  const row = db.prepare('SELECT desc_emb FROM branches WHERE id = ?').get(id) as { desc_emb: Buffer } | undefined;
  if (!row) return;
  const embs = (db.prepare('SELECT embedding FROM notes WHERE branch_id = ?').all(id) as { embedding: Buffer }[]).map(
    (r) => fromBlob(r.embedding)!,
  );
  db.prepare('UPDATE branches SET centroid = ?, note_count = ? WHERE id = ?').run(
    embs.length ? toBlob(normalize(mean(embs))) : null,
    embs.length,
    id,
  );
  setVec(db, 'branch_vec', id, fromBlob(row.desc_emb)!);
}

export function getBranch(db: DB, id: number): Branch | undefined {
  return db.prepare(`SELECT ${BRANCH_COLS} FROM branches WHERE id = ?`).get(id) as Branch | undefined;
}

export function findBranch(db: DB, ref: string | number): Branch | undefined {
  if (typeof ref === 'number' || /^\d+$/.test(String(ref))) return getBranch(db, Number(ref));
  return db.prepare(`SELECT ${BRANCH_COLS} FROM branches WHERE name = ? COLLATE NOCASE`).get(ref) as Branch | undefined;
}

export function listBranches(db: DB, parentId?: number | null): Branch[] {
  if (parentId === undefined) return db.prepare(`SELECT ${BRANCH_COLS} FROM branches ORDER BY name`).all() as Branch[];
  return db
    .prepare(`SELECT ${BRANCH_COLS} FROM branches WHERE parent_id IS ? ORDER BY name`)
    .all(parentId) as Branch[];
}

export function branchPath(db: DB, id: number | null): string {
  const parts: string[] = [];
  let cur = id;
  for (let i = 0; cur != null && i < 50; i++) {
    const b = getBranch(db, cur);
    if (!b) break;
    parts.unshift(b.name);
    cur = b.parent_id;
  }
  return parts.length ? parts.join(' / ') : 'Inbox';
}

export function addEdge(db: DB, src: number, dst: number, kind = 'related'): void {
  if (src === dst) return;
  const [a, b] = src < dst ? [src, dst] : [dst, src];
  db.prepare(
    'INSERT INTO edges(src_id, dst_id, kind) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET weight = weight + 1',
  ).run(a, b, kind);
}

export function listEdges(db: DB): Edge[] {
  return db.prepare('SELECT src_id, dst_id, kind, weight FROM edges').all() as Edge[];
}

/** Nearest branches to a vector, most similar first. Similarity = 1 - cosine distance. */
export function nearestBranches(db: DB, v: Float32Array, k = 3): { branchId: number; sim: number }[] {
  const count = (db.prepare('SELECT count(*) c FROM branch_vec').get() as { c: number }).c;
  if (!count) return [];
  const rows = db
    .prepare('SELECT branch_id, distance FROM branch_vec WHERE embedding MATCH ? AND k = ? ORDER BY distance')
    .all(toBlob(v), Math.min(k, count)) as { branch_id: number | bigint; distance: number }[];
  return rows.map((r) => ({ branchId: Number(r.branch_id), sim: 1 - r.distance }));
}
