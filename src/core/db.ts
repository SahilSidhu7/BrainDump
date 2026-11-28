import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { SCHEMA } from './schema';

export type DB = Database.Database;

export function dataDir(): string {
  const base =
    process.env.BRAINDUMP_HOME ??
    path.join(process.env.APPDATA ?? path.join(os.homedir(), '.config'), 'BrainDump');
  fs.mkdirSync(base, { recursive: true });
  return base;
}

export function defaultDbPath(): string {
  return process.env.BRAINDUMP_DB ?? path.join(dataDir(), 'braindump.db');
}

function vecExtensionPath(): string {
  // In a packaged app the loadable extension lives in app.asar.unpacked.
  return sqliteVec.getLoadablePath().replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
}

export const DEFAULT_SETTINGS: Record<string, string> = {
  autoThreshold: '0.40',
  relatedMargin: '0.04',
  minGap: '0.03',
  strongThreshold: '0.55',
  noteOffset: '0.10',
  clusterThreshold: '0.50',
  clusterMin: '3',
  scanRoots: JSON.stringify([]),
  updateAuto: '1',
  updateFeed: '',
  updateSkip: '',
};

export interface TemplateSlot {
  slot: string;
  title: string;
  starter: string;
}

export const DEFAULT_TEMPLATE: { name: string; slots: TemplateSlot[] } = {
  name: 'Project',
  slots: [
    { slot: 'idea-raw', title: 'Idea (raw)', starter: '' },
    { slot: 'plan', title: 'Plan', starter: '## Goals\n\n## Milestones\n\n## Next steps\n' },
    { slot: 'tech-stack', title: 'Tech stack', starter: '' },
    { slot: 'how-it-works', title: 'How it works', starter: '' },
  ],
};

export function openDb(file: string = defaultDbPath()): DB {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.loadExtension(vecExtensionPath());
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
  db.prepare('INSERT OR IGNORE INTO templates(name, kind, slots_json) VALUES (?, ?, ?)').run(
    DEFAULT_TEMPLATE.name,
    'project',
    JSON.stringify(DEFAULT_TEMPLATE.slots),
  );
  return db;
}

export function getSetting(db: DB, key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? DEFAULT_SETTINGS[key] ?? '';
}
export function getNum(db: DB, key: string): number {
  return Number(getSetting(db, key));
}
export function setSetting(db: DB, key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}
export function allSettings(db: DB): Record<string, string> {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export const now = () => Date.now();
