import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { SCHEMA } from './schema';

export type DB = Database.Database;

/**
 * Where BrainDump keeps its data: `~/.braindump` (e.g. C:\Users\you\.braindump).
 *
 * Before 0.1.6 it lived in %APPDATA%\BrainDump. That broke with the Claude desktop app, which is a
 * packaged (MSIX) app: Windows redirects AppData writes from it and everything it launches
 * (including BrainDump's MCP server) into a private copy, so Claude saw a stale database. The home
 * folder isn't redirected. Until the app has moved the data (migrateDataDir, on first launch), the
 * old folder is still used, so nothing ever opens an empty database by mistake.
 */
export function homeDataDir(): string {
  return path.join(os.homedir(), '.braindump');
}

export function legacyDataDir(): string {
  return path.join(process.env.APPDATA ?? path.join(os.homedir(), '.config'), 'BrainDump');
}

export function dataDir(): string {
  let base = process.env.BRAINDUMP_HOME;
  if (!base) {
    const home = homeDataDir();
    const legacy = legacyDataDir();
    base = !fs.existsSync(path.join(home, 'braindump.db')) && fs.existsSync(path.join(legacy, 'braindump.db')) ? legacy : home;
  }
  fs.mkdirSync(base, { recursive: true });
  return base;
}

export type Migration = { from: string; to: string; moved: boolean; reason?: string };

/**
 * One-time move from the old data folder to the new one. The database is copied with
 * `VACUUM INTO` (a consistent snapshot that includes anything still in the WAL), checked with
 * `integrity_check`, and only then used; the old folder is left in place as a backup with a note.
 * The embedding model folder is moved (or copied if it can't be moved).
 */
export function migrateDataDir(from = legacyDataDir(), to = homeDataDir()): Migration {
  const src = path.join(from, 'braindump.db');
  const dest = path.join(to, 'braindump.db');
  if (process.env.BRAINDUMP_HOME || process.env.BRAINDUMP_DB) return { from, to, moved: false, reason: 'custom location' };
  if (fs.existsSync(dest)) return { from, to, moved: false, reason: 'already moved' };
  if (!fs.existsSync(src)) return { from, to, moved: false, reason: 'nothing to move' };
  fs.mkdirSync(to, { recursive: true });
  const tmp = `${dest}.partial`;
  fs.rmSync(tmp, { force: true });
  const old = openDb(src);
  try {
    old.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  } finally {
    old.close();
  }
  const check = new Database(tmp);
  let ok = false;
  try {
    check.loadExtension(vecExtensionPath());
    ok = check.pragma('integrity_check', { simple: true }) === 'ok';
  } finally {
    check.close();
  }
  if (!ok) {
    fs.rmSync(tmp, { force: true });
    return { from, to, moved: false, reason: 'copy failed its integrity check' };
  }
  fs.renameSync(tmp, dest);
  const models = path.join(from, 'models');
  const newModels = path.join(to, 'models');
  if (fs.existsSync(models) && !fs.existsSync(newModels)) {
    try {
      fs.renameSync(models, newModels);
    } catch {
      fs.cpSync(models, newModels, { recursive: true });
    }
  }
  fs.writeFileSync(
    path.join(from, 'MOVED.txt'),
    `BrainDump's data moved to ${to} on ${new Date().toISOString()}.\r\n` +
      `This braindump.db is the old copy, kept as a backup. BrainDump no longer reads it, so you can delete it once you're happy.\r\n`,
  );
  return { from, to, moved: true };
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
  addColumn(db, 'branches', 'path', 'TEXT'); // 0.1.8: a folder a branch can point at
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
  db.prepare('INSERT OR IGNORE INTO templates(name, kind, slots_json) VALUES (?, ?, ?)').run(
    DEFAULT_TEMPLATE.name,
    'project',
    JSON.stringify(DEFAULT_TEMPLATE.slots),
  );
  return db;
}

/** Adds a column to an existing table when an older database doesn't have it yet. */
function addColumn(db: DB, table: string, column: string, type: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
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
