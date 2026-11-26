import { DB, now } from './db';
import { search, SearchHit } from './notes';
import { getTemplate, slugify } from './templates';

export const STATUSES = ['idea', 'planning', 'active', 'paused', 'done', 'archived'] as const;
export type Status = (typeof STATUSES)[number];
export type Actor = 'user' | 'claude';

export interface Project {
  id: number;
  name: string;
  status: Status;
  summary: string;
  path: string | null;
  template_id: number | null;
  created_at: number;
  updated_at: number;
}

export interface ProjectDoc {
  id: number;
  project_id: number;
  slot: string;
  title: string;
  body: string;
  position: number;
  updated_at: number;
}

export interface Activity {
  id: number;
  project_id: number | null;
  actor: Actor;
  action: string;
  detail: string;
  at: number;
}

function checkStatus(s: string): Status {
  const v = s.toLowerCase().trim() as Status;
  if (!STATUSES.includes(v)) throw new Error(`Status must be one of: ${STATUSES.join(', ')}`);
  return v;
}

export function getProject(db: DB, id: number): Project | undefined {
  return db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Project | undefined;
}

/** Find by id, exact name, or a unique partial name match. */
export function findProject(db: DB, ref: string | number): Project | undefined {
  if (typeof ref === 'number' || /^\d+$/.test(String(ref))) return getProject(db, Number(ref));
  const exact = db.prepare('SELECT * FROM projects WHERE name = ? COLLATE NOCASE').get(ref) as Project | undefined;
  if (exact) return exact;
  const like = db.prepare("SELECT * FROM projects WHERE name LIKE ? ESCAPE '\\'").all(
    `%${String(ref).replace(/[%_\\]/g, '\\$&')}%`,
  ) as Project[];
  return like.length === 1 ? like[0] : undefined;
}

export function requireProject(db: DB, ref: string | number): Project {
  const p = findProject(db, ref);
  if (!p) throw new Error(`No project matching "${ref}". Use list_projects to see names.`);
  return p;
}

export function listProjects(db: DB, status?: string): Project[] {
  return (
    status
      ? db.prepare('SELECT * FROM projects WHERE status = ? ORDER BY updated_at DESC').all(checkStatus(status))
      : db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all()
  ) as Project[];
}

export function logActivity(db: DB, projectId: number | null, action: string, detail = '', actor: Actor = 'user') {
  db.prepare('INSERT INTO activity(project_id, actor, action, detail, at) VALUES (?, ?, ?, ?, ?)').run(
    projectId,
    actor,
    action,
    detail,
    now(),
  );
  if (projectId != null) db.prepare('UPDATE projects SET updated_at = ? WHERE id = ?').run(now(), projectId);
}

export function listActivity(db: DB, projectId?: number, limit = 50): Activity[] {
  return (
    projectId != null
      ? db.prepare('SELECT * FROM activity WHERE project_id = ? ORDER BY at DESC LIMIT ?').all(projectId, limit)
      : db.prepare('SELECT * FROM activity ORDER BY at DESC LIMIT ?').all(limit)
  ) as Activity[];
}

/** Add any template slots the project does not have yet (never overwrites existing docs). */
export function applyTemplate(db: DB, projectId: number, templateRef: string | number): number {
  const t = getTemplate(db, templateRef);
  if (!t) throw new Error(`No template "${templateRef}"`);
  const max = (db.prepare('SELECT coalesce(max(position), -1) m FROM project_docs WHERE project_id = ?').get(projectId) as { m: number }).m;
  const ins = db.prepare(
    'INSERT OR IGNORE INTO project_docs(project_id, slot, title, body, position, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  );
  let added = 0;
  t.slots.forEach((s, i) => {
    added += ins.run(projectId, s.slot, s.title, s.starter, max + 1 + i, now()).changes;
  });
  db.prepare('UPDATE projects SET template_id = coalesce(template_id, ?) WHERE id = ?').run(t.id, projectId);
  return added;
}

export interface UpsertInput {
  name: string;
  template?: string;
  status?: string;
  summary?: string;
  path?: string | null;
  newName?: string;
}

/** Create the project if it does not exist, otherwise update only the fields given. */
export function upsertProject(db: DB, input: UpsertInput, actor: Actor = 'user'): { project: Project; created: boolean } {
  return db.transaction(() => {
    const existing = findProject(db, input.name);
    if (!existing) {
      const name = input.name.trim();
      if (!name) throw new Error('Project name is required');
      const t = now();
      const r = db
        .prepare('INSERT INTO projects(name, status, summary, path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(name, checkStatus(input.status ?? 'idea'), input.summary ?? '', input.path ?? null, t, t);
      const id = Number(r.lastInsertRowid);
      applyTemplate(db, id, input.template ?? 'Project');
      logActivity(db, id, 'created', input.template ? `from template ${input.template}` : '', actor);
      return { project: getProject(db, id)!, created: true };
    }
    const changes: string[] = [];
    if (input.newName && input.newName !== existing.name) {
      db.prepare('UPDATE projects SET name = ? WHERE id = ?').run(input.newName.trim(), existing.id);
      changes.push(`renamed to ${input.newName}`);
    }
    if (input.summary !== undefined && input.summary !== existing.summary) {
      db.prepare('UPDATE projects SET summary = ? WHERE id = ?').run(input.summary, existing.id);
      changes.push('summary updated');
    }
    if (input.path !== undefined && input.path !== existing.path) {
      db.prepare('UPDATE projects SET path = ? WHERE id = ?').run(input.path, existing.id);
      changes.push(`path ${input.path}`);
    }
    if (input.status && checkStatus(input.status) !== existing.status) {
      db.prepare('UPDATE projects SET status = ? WHERE id = ?').run(checkStatus(input.status), existing.id);
      changes.push(`status ${existing.status} -> ${input.status}`);
    }
    if (input.template) {
      const n = applyTemplate(db, existing.id, input.template);
      if (n) changes.push(`template ${input.template} (+${n} files)`);
    }
    if (changes.length) logActivity(db, existing.id, 'updated', changes.join('; '), actor);
    return { project: getProject(db, existing.id)!, created: false };
  })();
}

export function setStatus(db: DB, ref: string | number, status: string, reason = '', actor: Actor = 'user'): Project {
  const p = requireProject(db, ref);
  const s = checkStatus(status);
  if (s !== p.status) {
    db.prepare('UPDATE projects SET status = ? WHERE id = ?').run(s, p.id);
    logActivity(db, p.id, 'status', `${p.status} -> ${s}${reason ? `: ${reason}` : ''}`, actor);
  }
  return getProject(db, p.id)!;
}

export function deleteProject(db: DB, id: number): void {
  db.prepare('DELETE FROM projects WHERE id = ?').run(id);
}

export function listDocs(db: DB, projectId: number): ProjectDoc[] {
  return db.prepare('SELECT * FROM project_docs WHERE project_id = ? ORDER BY position, id').all(projectId) as ProjectDoc[];
}

export function getDoc(db: DB, projectId: number, slot: string): ProjectDoc | undefined {
  return db.prepare('SELECT * FROM project_docs WHERE project_id = ? AND slot = ?').get(projectId, slugify(slot)) as
    | ProjectDoc
    | undefined;
}

/** Write a project file. Unknown slots are created, so Claude can add e.g. "api-notes" on the fly. */
export function writeDoc(
  db: DB,
  ref: string | number,
  slot: string,
  markdown: string,
  opts: { mode?: 'replace' | 'append'; title?: string; actor?: Actor } = {},
): ProjectDoc {
  const p = requireProject(db, ref);
  const key = slugify(slot);
  return db.transaction(() => {
    const cur = getDoc(db, p.id, key);
    if (!cur) {
      const pos = (db.prepare('SELECT coalesce(max(position), -1) + 1 m FROM project_docs WHERE project_id = ?').get(p.id) as { m: number }).m;
      db.prepare('INSERT INTO project_docs(project_id, slot, title, body, position, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
        p.id,
        key,
        opts.title?.trim() || slot,
        markdown,
        pos,
        now(),
      );
    } else {
      const body = opts.mode === 'append' && cur.body.trim() ? `${cur.body.trimEnd()}\n\n${markdown}` : markdown;
      db.prepare('UPDATE project_docs SET body = ?, title = ?, updated_at = ? WHERE id = ?').run(
        body,
        opts.title?.trim() || cur.title,
        now(),
        cur.id,
      );
    }
    logActivity(db, p.id, 'doc', `${opts.mode === 'append' ? 'appended to' : 'wrote'} ${key}`, opts.actor ?? 'user');
    return getDoc(db, p.id, key)!;
  })();
}

export function deleteDoc(db: DB, projectId: number, slot: string): void {
  db.prepare('DELETE FROM project_docs WHERE project_id = ? AND slot = ?').run(projectId, slugify(slot));
}

/** Notes that semantically relate to a project, using its summary and idea/plan docs as the query. */
export async function relatedIdeas(db: DB, ref: string | number, k = 8, minScore = 0.45): Promise<SearchHit[]> {
  const p = requireProject(db, ref);
  const docs = listDocs(db, p.id)
    .filter((d) => ['idea-raw', 'plan'].includes(d.slot))
    .map((d) => d.body.slice(0, 600));
  const q = [p.name, p.summary, ...docs].filter(Boolean).join('\n');
  // Only genuinely related notes; below ~0.45 the matches are noise on this model.
  return (await search(db, q, k * 2)).filter((h) => h.score >= minScore).slice(0, k);
}
