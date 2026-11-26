import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  addNote, getDoc, importProject, listActivity, listDocs, openDb, relatedIdeas, saveTemplate, scanFolders,
  setStatus, upsertProject, writeDoc,
} from '../src/core';

describe('projects', () => {
  const db = openDb(':memory:');

  it('creates a project from the default template with all its files', () => {
    const { project, created } = upsertProject(db, { name: 'BrainDump', summary: 'second brain app' }, 'claude');
    expect(created).toBe(true);
    expect(listDocs(db, project.id).map((d) => d.slot)).toEqual(['idea-raw', 'plan', 'tech-stack', 'how-it-works']);
  });

  it('custom templates, status changes, docs and activity', () => {
    saveTemplate(db, 'Research', [{ title: 'Question' }, { title: 'Sources' }, { title: 'Findings' }]);
    const { project } = upsertProject(db, { name: 'LLM eval study', template: 'Research' });
    expect(listDocs(db, project.id).map((d) => d.slot)).toEqual(['question', 'sources', 'findings']);

    setStatus(db, 'llm eval', 'active', 'started reading', 'claude'); // partial name match
    writeDoc(db, project.id, 'findings', 'first', { actor: 'claude' });
    writeDoc(db, project.id, 'findings', 'second', { mode: 'append', actor: 'claude' });
    writeDoc(db, project.id, 'api notes', 'new slot on the fly');
    expect(getDoc(db, project.id, 'findings')!.body).toBe('first\n\nsecond');
    expect(getDoc(db, project.id, 'api-notes')).toBeTruthy();
    const acts = listActivity(db, project.id).map((a) => `${a.actor}:${a.action}`);
    expect(acts).toContain('claude:status');
    expect(() => setStatus(db, project.id, 'flying')).toThrow(/Status must be/);
  });

  it('related ideas pulls matching notes', async () => {
    await addNote(db, { text: 'A second brain app that sorts my notes into a graph automatically', kind: 'idea' });
    await addNote(db, { text: 'Grocery list: eggs, milk, bread' });
    const hits = await relatedIdeas(db, 'BrainDump', 2);
    expect(hits[0].title).toMatch(/second brain/i);
  });

  it('scans folders and imports a project', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-scan-'));
    const proj = path.join(root, 'code', 'weather-bot');
    fs.mkdirSync(path.join(proj, 'node_modules', 'x'), { recursive: true });
    fs.writeFileSync(path.join(proj, 'package.json'), JSON.stringify({ dependencies: { react: '1', express: '1' }, devDependencies: { typescript: '1' } }));
    fs.writeFileSync(path.join(proj, 'README.md'), '# Weather bot\n\nA Discord bot that posts the forecast.\n');
    const c = scanFolders(db, [root], 3);
    expect(c).toHaveLength(1);
    expect(c[0].stack).toEqual(expect.arrayContaining(['TypeScript', 'React', 'Express']));
    const { project } = importProject(db, proj);
    expect(project.name).toBe('weather-bot');
    expect(getDoc(db, project.id, 'tech-stack')!.body).toMatch(/React/);
    expect(getDoc(db, project.id, 'how-it-works')!.body).toMatch(/Discord bot/);
    expect(scanFolders(db, [root], 3)[0].imported).toBe(true);
  });
});
