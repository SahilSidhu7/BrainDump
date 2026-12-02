import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDir, homeDataDir, legacyDataDir, migrateDataDir, openDb, upsertProject } from '../src/core';

const saved = { APPDATA: process.env.APPDATA, USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME, BRAINDUMP_HOME: process.env.BRAINDUMP_HOME };
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

function sandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-datadir-'));
  delete process.env.BRAINDUMP_HOME;
  process.env.APPDATA = path.join(root, 'Roaming');
  process.env.USERPROFILE = path.join(root, 'user');
  process.env.HOME = process.env.USERPROFILE;
  fs.mkdirSync(process.env.USERPROFILE, { recursive: true });
  return root;
}

describe('data folder move', () => {
  it('new installs use ~/.braindump', () => {
    sandbox();
    expect(dataDir()).toBe(homeDataDir());
    expect(homeDataDir()).toBe(path.join(process.env.USERPROFILE!, '.braindump'));
  });

  it('keeps using the old folder until it has been moved, then moves everything safely', () => {
    sandbox();
    const legacy = legacyDataDir();
    fs.mkdirSync(path.join(legacy, 'models', 'Xenova'), { recursive: true });
    fs.writeFileSync(path.join(legacy, 'models', 'Xenova', 'model.onnx'), 'weights');
    const old = openDb(path.join(legacy, 'braindump.db'));
    old.pragma('wal_autocheckpoint = 0'); // leave the writes in the WAL, like a running app would
    upsertProject(old, { name: 'BrainDump', summary: 'second brain' });
    expect(dataDir()).toBe(legacy); // not moved yet: never open an empty database instead

    const m = migrateDataDir();
    old.close();
    expect(m.moved).toBe(true);
    expect(dataDir()).toBe(homeDataDir());

    const moved = openDb(path.join(homeDataDir(), 'braindump.db'));
    expect(moved.prepare('SELECT name FROM projects').all()).toEqual([{ name: 'BrainDump' }]);
    moved.close();
    expect(fs.readFileSync(path.join(homeDataDir(), 'models', 'Xenova', 'model.onnx'), 'utf8')).toBe('weights');
    expect(fs.existsSync(path.join(legacy, 'braindump.db'))).toBe(true); // old copy kept as a backup
    expect(fs.readFileSync(path.join(legacy, 'MOVED.txt'), 'utf8')).toContain(homeDataDir());

    expect(migrateDataDir().reason).toBe('already moved');
  });

  it('leaves custom locations alone', () => {
    sandbox();
    process.env.BRAINDUMP_HOME = path.join(os.tmpdir(), 'custom-bd');
    expect(migrateDataDir().reason).toBe('custom location');
  });
});
