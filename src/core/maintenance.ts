import { DB, getSetting, setSetting } from './db';
import { embedMany, embedQuery, MODEL_KEY, toBlob } from './embed';
import { branchText, refreshBranchVector, setVec } from './graph';
import { SCHEMA } from './schema';

/**
 * Makes sure every stored vector was produced by the current embedding model.
 * If the model (or its dimension) changed, the vector tables are rebuilt and all notes and
 * branches are re-embedded locally. Call once at startup, before serving requests.
 */
export async function ensureIndex(db: DB, onProgress?: (done: number, total: number) => void): Promise<boolean> {
  if (getSetting(db, 'embedModel') === MODEL_KEY) return false;
  const notes = db.prepare('SELECT id, title, body FROM notes').all() as { id: number; title: string; body: string }[];
  const branches = db.prepare('SELECT id, name, description FROM branches').all() as { id: number; name: string; description: string }[];

  db.exec('DROP TABLE IF EXISTS note_vec; DROP TABLE IF EXISTS branch_vec;');
  db.exec(SCHEMA);

  const total = notes.length + branches.length;
  let done = 0;
  for (const b of branches) {
    const v = await embedQuery(branchText(b.name, b.description));
    db.prepare('UPDATE branches SET desc_emb = ? WHERE id = ?').run(toBlob(v), b.id);
    setVec(db, 'branch_vec', b.id, v);
    onProgress?.(++done, total);
  }
  for (let i = 0; i < notes.length; i += 16) {
    const batch = notes.slice(i, i + 16);
    const vs = await embedMany(batch.map((n) => noteText(n.title, n.body)));
    db.transaction(() => {
      batch.forEach((n, j) => {
        db.prepare('UPDATE notes SET embedding = ? WHERE id = ?').run(toBlob(vs[j]), n.id);
        setVec(db, 'note_vec', n.id, vs[j]);
      });
    })();
    done += batch.length;
    onProgress?.(done, total);
  }
  for (const b of branches) refreshBranchVector(db, b.id);
  setSetting(db, 'embedModel', MODEL_KEY);
  return total > 0;
}

/** Text that represents a note for embedding. A title equal to the first line is not repeated. */
export function noteText(title: string, body: string): string {
  const first = body.trim().split(/\r?\n/)[0].replace(/^#+\s*/, '').trim();
  return first.startsWith(title.replace(/\.\.\.$/, '')) ? body : `${title}\n${body}`;
}
