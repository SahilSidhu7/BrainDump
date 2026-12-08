import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findPaths, joinPath, protectPaths } from '../src/renderer/src/pathLinks';
import { createBranch, getBranch, openDb, updateBranch } from '../src/core';

describe('clickable paths in notes', () => {
  it('finds absolute Windows paths, without trailing punctuation or brackets', () => {
    const hits = findPaths('Employability test kit (C:\\StudyMaterial\\Employability). Also see D:\\Notes\\a.pdf, ok');
    expect(hits.map((h) => h.path)).toEqual(['C:\\StudyMaterial\\Employability', 'D:\\Notes\\a.pdf']);
  });

  it('resolves relative paths only when there is a base folder', () => {
    const text = 'PDFs/01_Programming_and_DSA.pdf: Python and C++. Test_Log.md: what came up. Edit the HTML in source/, then run build.ps1';
    expect(findPaths(text)).toEqual([]);
    expect(findPaths(text, 'C:\\StudyMaterial\\Employability').map((h) => h.path)).toEqual([
      'C:\\StudyMaterial\\Employability\\PDFs\\01_Programming_and_DSA.pdf',
      'C:\\StudyMaterial\\Employability\\Test_Log.md',
      'C:\\StudyMaterial\\Employability\\source\\',
      'C:\\StudyMaterial\\Employability\\build.ps1',
    ]);
  });

  it('ignores web addresses, emails and plain words', () => {
    expect(findPaths('See https://example.com/docs/guide.html or mail me@site.md, version 1.2 and e.g. this', 'C:\\Base')).toEqual([]);
  });

  it('keeps backslashes in paths through Markdown, but leaves code spans alone', async () => {
    const { marked } = await import('marked');
    const md = 'Repo lives in C:\\Projs\\BrainDump and `C:\\Raw\\Path` here';
    const html = marked.parse(protectPaths(md)) as string;
    expect(html).toContain('C:\\Projs\\BrainDump');
    expect(html).toContain('<code>C:\\Raw\\Path</code>');
  });

  it('joins with Windows separators', () => {
    expect(joinPath('C:\\A\\', 'b/c.pdf')).toBe('C:\\A\\b\\c.pdf');
  });
});

describe('branch folders', () => {
  it('adds the folder column to an older database', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'bd-branchcol-')), 'old.db');
    const old = new Database(file);
    old.exec(`CREATE TABLE branches (id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
      desc_emb BLOB, centroid BLOB, note_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL)`);
    old.close();
    const db = openDb(file);
    const cols = (db.prepare('PRAGMA table_info(branches)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('path');
    db.close();
  });

  it('stores, changes and clears a branch folder', async () => {
    const db = openDb(':memory:');
    const b = await createBranch(db, { name: 'Employability', description: 'placement tests', path: 'C:\\StudyMaterial\\Employability' });
    expect(getBranch(db, b.id)?.path).toBe('C:\\StudyMaterial\\Employability');
    await updateBranch(db, b.id, { description: 'placement and aptitude tests' });
    expect(getBranch(db, b.id)?.path).toBe('C:\\StudyMaterial\\Employability'); // untouched when not given
    await updateBranch(db, b.id, { path: null });
    expect(getBranch(db, b.id)?.path).toBeNull();
  });
});
