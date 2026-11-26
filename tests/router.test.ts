import { beforeAll, describe, expect, it } from 'vitest';
import { openDb, DB } from '../src/core/db';
import { createBranch, branchPath } from '../src/core/graph';
import { acceptSuggestion, addNote, listSuggestions, search } from '../src/core/notes';
import { ensureIndex } from '../src/core/maintenance';
import { MODEL_KEY } from '../src/core/embed';
import { getSetting } from '../src/core/db';

let db: DB;
const B: Record<string, number> = {};

// Labelled placement set. null = should NOT be auto-filed into an unrelated branch.
// "Programming" accepts a note in any of its children only when the label is the child.
const LABELLED: [string, string | null][] = [
  ['Carbonara: guanciale, pecorino, eggs, no cream', 'Cooking'],
  ['Slow-roast the chicken at 150C for juicier meat', 'Cooking'],
  ['Meal prep ideas: rice bowls for the week', 'Cooking'],
  ['Fix the lifetime error in my struct holding a &str', 'Rust'],
  ['cargo clippy warnings about needless borrow', 'Rust'],
  ['Leg day: 5x5 squats then deadlifts', 'Fitness'],
  ['Run 5k three times a week before work', 'Fitness'],
  ['Set up Postgres backups with a nightly cron job', 'Programming'],
  ['Write integration tests for the payments API', 'Programming'],
  ['Use CSS grid for the dashboard layout', 'Web frontend'],
  ['Dark mode toggle for the landing page', 'Web frontend'],
  ['Max out my Roth IRA contribution this year', 'Personal finance'],
  ['Call mom on Sunday', null],
  ['Learn to play the guitar riff from that song', null],
];

beforeAll(async () => {
  db = openDb(':memory:');
  await ensureIndex(db);
  B.Cooking = (await createBranch(db, { name: 'Cooking', description: 'recipes, food, kitchen techniques, meals' })).id;
  B.Fitness = (await createBranch(db, { name: 'Fitness', description: 'workouts, gym, running, strength training' })).id;
  B.Programming = (await createBranch(db, { name: 'Programming', description: 'software development, code, APIs, databases, debugging, devops' })).id;
  B.Rust = (await createBranch(db, { name: 'Rust', description: 'Rust language, cargo, borrow checker, crates', parentId: B.Programming })).id;
  B['Web frontend'] = (await createBranch(db, { name: 'Web frontend', description: 'websites, CSS, React, HTML, UI', parentId: B.Programming })).id;
  B['Personal finance'] = (await createBranch(db, { name: 'Personal finance', description: 'budgeting, saving, investing, taxes' })).id;
}, 300_000);

describe('placement', () => {
  it('a new database is stamped with the current model', () => {
    expect(getSetting(db, 'embedModel')).toBe(MODEL_KEY);
  });

  it('files labelled notes correctly', async () => {
    const wrong: string[] = [];
    for (const [text, label] of LABELLED) {
      const r = await addNote(db, { text });
      const ok = label == null ? r.note.branch_id == null : r.note.branch_id === B[label];
      if (!ok) wrong.push(`${text} -> ${r.path} (${r.score?.toFixed(3)}), expected ${label ?? 'Inbox'}`);
    }
    // Allow at most one miss: the toast's Move button and the Inbox handle the rest.
    expect(wrong.length, wrong.join('\n')).toBeLessThanOrEqual(1);
  });

  it('clusters unfiled notes and proposes a branch', async () => {
    const travel = [
      'Book flights to Tokyo for the cherry blossom season',
      'Japan rail pass covers the shinkansen between Tokyo and Kyoto',
      'Hotels in Kyoto near Gion are cheaper midweek',
      'Pack a travel adapter for Japanese power outlets',
    ];
    for (const text of travel) {
      const r = await addNote(db, { text });
      expect(r.note.branch_id, `${text} -> ${r.path} (${r.score?.toFixed(3)})`).toBeNull();
    }
    const s = listSuggestions(db);
    expect(s.length).toBe(1);
    expect(s[0].payload.noteIds.length).toBeGreaterThanOrEqual(3);
    const { branch, moved } = await acceptSuggestion(db, s[0].id, { name: 'Japan trip', description: 'travel to Japan' });
    expect(branch.name).toBe('Japan trip');
    expect(moved).toBeGreaterThanOrEqual(3);

    const next = await addNote(db, { text: 'Buy a Suica card at Narita airport' });
    expect(next.path).toBe('Japan trip');
  });

  it('finds notes by meaning', async () => {
    const hits = await search(db, 'italian dinner', 3);
    expect(hits[0].title).toMatch(/carbonara/i);
  });

  it('re-indexes when the model changes', async () => {
    db.prepare("UPDATE settings SET value = 'old-model' WHERE key = 'embedModel'").run();
    expect(await ensureIndex(db)).toBe(true);
    const r = await addNote(db, { text: 'Bench press: 3x8 at 60kg' });
    expect(branchPath(db, r.note.branch_id)).toBe('Fitness');
  }, 300_000);
});
