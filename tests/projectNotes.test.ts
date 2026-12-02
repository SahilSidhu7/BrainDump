import { describe, expect, it } from 'vitest';
import { addNote, linkNote, listNotes, listSuggestions, mentionedProject, openDb, upsertProject } from '../src/core';

describe('notes that belong to projects', () => {
  const db = openDb(':memory:');
  const brain = upsertProject(db, { name: 'BrainDump' }).project;
  const weather = upsertProject(db, { name: 'Weather bot' }).project;
  upsertProject(db, { name: 'Old thing', status: 'archived' });

  it('finds a project named in the text, whole words only, longest name first', () => {
    expect(mentionedProject(db, 'BrainDump: code-sign the installer')?.id).toBe(brain.id);
    expect(mentionedProject(db, 'the weather bot needs rain alerts')?.id).toBe(weather.id);
    expect(mentionedProject(db, 'BrainDumpster fire')).toBeNull();
    expect(mentionedProject(db, 'revive the old thing someday')).toBeNull(); // archived
    expect(mentionedProject(db, 'buy milk')).toBeNull();
  });

  it('auto-links on capture and keeps project notes out of the Inbox', async () => {
    const r = await addNote(db, { text: 'BrainDump: code-sign the Windows installer' });
    expect(r.project?.name).toBe('BrainDump');
    expect(r.note.project_id).toBe(brain.id);
    expect(r.note.branch_id).toBeNull(); // no branches exist, so it would have been an Inbox note
    expect(r.suggestionId).toBeNull();
    expect(listNotes(db, { inbox: true }).map((n) => n.id)).not.toContain(r.note.id);
    expect(listNotes(db, { projectId: brain.id }).map((n) => n.id)).toContain(r.note.id);
  });

  it('respects an explicit project, and null opts out of auto-linking', async () => {
    const given = await addNote(db, { text: 'Add rain alerts', projectId: weather.id });
    expect(given.project?.name).toBe('Weather bot');
    const none = await addNote(db, { text: 'BrainDump would be fun to rewrite in Rust', projectId: null });
    expect(none.project).toBeNull();
    expect(listNotes(db, { inbox: true }).map((n) => n.id)).toContain(none.note.id);
  });

  it('project notes never feed new-branch suggestions', async () => {
    for (const t of ['BrainDump: sourdough starter notes', 'BrainDump: sourdough hydration', 'BrainDump: sourdough bake time'])
      await addNote(db, { text: t });
    expect(listSuggestions(db)).toHaveLength(0);
  });

  it('linking an Inbox note moves it out of the Inbox; unlinking brings it back', async () => {
    const n = (await addNote(db, { text: 'Call the bank about the card', projectId: null })).note;
    expect(listNotes(db, { inbox: true }).map((x) => x.id)).toContain(n.id);
    linkNote(db, n.id, weather.id);
    expect(listNotes(db, { inbox: true }).map((x) => x.id)).not.toContain(n.id);
    linkNote(db, n.id, null);
    expect(listNotes(db, { inbox: true }).map((x) => x.id)).toContain(n.id);
  });
});
