import { DB, TemplateSlot } from './db';

export interface Template {
  id: number;
  name: string;
  kind: string;
  slots: TemplateSlot[];
}

type Row = { id: number; name: string; kind: string; slots_json: string };
const toTemplate = (r: Row): Template => ({ id: r.id, name: r.name, kind: r.kind, slots: JSON.parse(r.slots_json) });

export function slugify(s: string): string {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'doc';
}

export function listTemplates(db: DB): Template[] {
  return (db.prepare('SELECT * FROM templates ORDER BY name').all() as Row[]).map(toTemplate);
}

export function getTemplate(db: DB, ref: string | number): Template | undefined {
  const r = (
    typeof ref === 'number' || /^\d+$/.test(String(ref))
      ? db.prepare('SELECT * FROM templates WHERE id = ?').get(Number(ref))
      : db.prepare('SELECT * FROM templates WHERE name = ? COLLATE NOCASE').get(ref)
  ) as Row | undefined;
  return r && toTemplate(r);
}

function cleanSlots(slots: Partial<TemplateSlot>[]): TemplateSlot[] {
  const seen = new Set<string>();
  const out: TemplateSlot[] = [];
  for (const s of slots) {
    const title = (s.title ?? s.slot ?? '').trim();
    const slot = slugify(s.slot || title);
    if (!title || seen.has(slot)) continue;
    seen.add(slot);
    out.push({ slot, title, starter: s.starter ?? '' });
  }
  if (!out.length) throw new Error('A template needs at least one file');
  return out;
}

/** Create or replace a template by name. */
export function saveTemplate(db: DB, name: string, slots: Partial<TemplateSlot>[], kind = 'project'): Template {
  const n = name.trim();
  if (!n) throw new Error('Template name is required');
  const json = JSON.stringify(cleanSlots(slots));
  db.prepare(
    'INSERT INTO templates(name, kind, slots_json) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET slots_json = excluded.slots_json, kind = excluded.kind',
  ).run(n, kind, json);
  return getTemplate(db, n)!;
}

export function renameTemplate(db: DB, id: number, name: string): void {
  db.prepare('UPDATE templates SET name = ? WHERE id = ?').run(name.trim(), id);
}

export function deleteTemplate(db: DB, id: number): void {
  db.prepare('DELETE FROM templates WHERE id = ?').run(id);
}
