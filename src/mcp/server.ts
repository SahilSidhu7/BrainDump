import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { createRequire } from 'node:module';
import {
  acceptSuggestion, addNote, branchPath, createBranch, dismissSuggestion, findBranch, getDoc, getNote, importProject,
  linkNote, listActivity, listBranches, listDocs, listEdges, listNotes, listProjects, listSuggestions, listTemplates, logActivity,
  moveNote, openDb, relatedIdeas, requireProject, saveTemplate, scanFolders, search, setStatus, STATUSES, updateBranch,
  upsertProject, writeDoc, getSetting, warmup, ensureIndex,
} from '../core';

/**
 * BrainDump MCP server. Every tool answers in short plain text to keep Claude's token use low:
 * lists are one line per item and full bodies are returned only when explicitly asked for.
 */
// stdout carries the MCP protocol; route any library logging to stderr.
console.log = console.info = console.warn = (...a: unknown[]) => console.error(...a);

const db = openDb();
warmup();

const server = new McpServer(
  { name: 'braindump', version: (createRequire(import.meta.url)('../../package.json') as { version: string }).version },
  {
    instructions:
      'BrainDump is the user\'s local second brain and project tracker. Notes are auto-filed into a branch graph by ' +
      'local semantic similarity (free, no tokens). Projects have a status and template files (e.g. idea-raw, plan, ' +
      'tech-stack, how-it-works). Keep it current without being asked twice: when the user tells you about progress, ' +
      'call set_status / write_project_doc / log_activity. Prefer list_projects and get_project with specific slots ' +
      'over reading everything. Use capture_note for any idea or thought the user wants saved.',
  },
);

type Content = { content: { type: 'text'; text: string }[]; isError?: boolean };
const text = (t: string): Content => ({ content: [{ type: 'text', text: t }] });
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 3) + '...' : s);

function tool<S extends z.ZodRawShape>(
  name: string,
  description: string,
  shape: S,
  run: (args: z.infer<z.ZodObject<S>>) => Promise<string> | string,
  readOnly = false,
) {
  server.registerTool(
    name,
    { description, inputSchema: shape, annotations: { readOnlyHint: readOnly } },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (async (args: any) => {
      try {
        return text(await run(args));
      } catch (e) {
        return { ...text(`Error: ${(e as Error).message}`), isError: true };
      }
    }) as never,
  );
}

// ---------- notes & graph ----------

tool(
  'capture_note',
  'Save a note/idea. It is auto-filed into the best matching branch by local semantic similarity. Notes about a project belong with that project: pass `project` (a note that names a project is linked automatically). Project notes that fit no branch stay with the project; other unmatched notes go to the Inbox.',
  {
    text: z.string().describe('The note content (markdown ok)'),
    title: z.string().optional(),
    kind: z.enum(['auto', 'note', 'idea', 'log', 'task']).optional().describe('Leave out (or "auto") to detect it from the text'),
    project: z.string().optional().describe('Project name to keep the note with. Leave out to auto-link when the text names a project; "none" to skip linking'),
    branch: z.string().optional().describe('Force a branch (name or id) instead of auto-filing'),
  },
  async (a) => {
    const projectId = !a.project ? undefined : a.project.toLowerCase() === 'none' ? null : requireProject(db, a.project).id;
    let branchId: number | undefined;
    if (a.branch) {
      const b = findBranch(db, a.branch);
      if (!b) throw new Error(`No branch "${a.branch}"`);
      branchId = b.id;
    }
    const r = await addNote(db, { text: a.text, title: a.title, kind: a.kind, projectId, branchId });
    const where = r.note.branch_id == null && r.project ? `project ${r.project.name}` : r.path;
    let out = `Saved ${r.note.kind} #${r.note.id} -> ${where}${r.score != null && r.note.branch_id != null ? ` (match ${r.score.toFixed(2)})` : ''}`;
    if (r.project && r.note.branch_id != null) out += `; linked to project ${r.project.name}`;
    if (r.related.length) out += `; also related: ${r.related.join(', ')}`;
    if (r.suggestionId) out += `. Inbox cluster found: suggestion #${r.suggestionId} proposes a new branch (see review_inbox).`;
    return out;
  },
);

tool(
  'search',
  'Semantic + keyword search over notes. Returns id, title, branch and a one-line snippet. Use get_note for full text.',
  {
    query: z.string(),
    k: z.number().int().min(1).max(30).optional(),
    branch: z.string().optional(),
    project: z.string().optional(),
  },
  async (a) => {
    const scope: { branchId?: number; projectId?: number } = {};
    if (a.branch) scope.branchId = findBranch(db, a.branch)?.id ?? -1;
    if (a.project) scope.projectId = requireProject(db, a.project).id;
    const hits = await search(db, a.query, a.k ?? 6, scope);
    if (!hits.length) return 'No matches.';
    return hits.map((h) => `#${h.id} [${h.path}] ${h.title} -- ${clip(h.snippet, 100)}`).join('\n');
  },
  true,
);

tool('get_note', 'Full text of one note.', { id: z.number().int() }, (a) => {
  const n = getNote(db, a.id);
  if (!n) throw new Error(`No note ${a.id}`);
  return `#${n.id} ${n.title}\nBranch: ${branchPath(db, n.branch_id)} | kind: ${n.kind} | ${day(n.created_at)}\n\n${n.body}`;
}, true);

tool(
  'list_branches',
  'The branch graph as an indented tree with note counts and descriptions. Pass a branch to see its notes.',
  { branch: z.string().optional().describe('Show this branch\'s notes instead of the whole tree') },
  (a) => {
    if (a.branch) {
      const b = findBranch(db, a.branch);
      if (!b) throw new Error(`No branch "${a.branch}"`);
      const notes = listNotes(db, { branchId: b.id, limit: 50 });
      return `${branchPath(db, b.id)} -- ${b.description}${b.path ? `\nFolder: ${b.path}` : ''}\n` + (notes.map((n) => `  #${n.id} ${n.title}`).join('\n') || '  (empty)');
    }
    const all = listBranches(db);
    const kids = new Map<number | null, typeof all>();
    for (const b of all) kids.set(b.parent_id, [...(kids.get(b.parent_id) ?? []), b]);
    const lines: string[] = [];
    const walk = (p: number | null, d: number) => {
      for (const b of kids.get(p) ?? []) {
        lines.push(`${'  '.repeat(d)}- [${b.id}] ${b.name} (${b.note_count}) ${clip(b.description, 80)}`);
        walk(b.id, d + 1);
      }
    };
    walk(null, 0);
    const inbox = listNotes(db, { inbox: true, limit: 1000 }).length;
    const edges = listEdges(db).length;
    return (lines.join('\n') || '(no branches yet)') + `\nInbox: ${inbox} notes | cross-links: ${edges}`;
  },
  true,
);

tool(
  'create_branch',
  'Add a branch to the graph. The description matters: new notes are matched against it. Inbox notes that now fit are moved in.',
  { name: z.string(), description: z.string(), parent: z.string().optional().describe('Parent branch name or id'), path: z.string().optional().describe('A folder on disk this branch is about') },
  async (a) => {
    const parentId = a.parent ? findBranch(db, a.parent)?.id : null;
    if (a.parent && !parentId) throw new Error(`No branch "${a.parent}"`);
    const b = await createBranch(db, { name: a.name, description: a.description, parentId, path: a.path });
    const { rerouteInbox } = await import('../core/router');
    const moved = rerouteInbox(db);
    return `Created branch [${b.id}] ${branchPath(db, b.id)}${moved ? `; moved ${moved} Inbox notes into the graph` : ''}`;
  },
);

tool(
  'update_branch',
  'Rename, re-describe, re-parent a branch, or set the folder it points at.',
  { branch: z.string(), name: z.string().optional(), description: z.string().optional(), parent: z.string().optional().describe('New parent; "root" for top level'), path: z.string().optional().describe('Folder on disk; "" to clear') },
  async (a) => {
    const b = findBranch(db, a.branch);
    if (!b) throw new Error(`No branch "${a.branch}"`);
    let parentId: number | null | undefined;
    if (a.parent) parentId = a.parent === 'root' ? null : (findBranch(db, a.parent)?.id ?? (() => { throw new Error(`No branch "${a.parent}"`); })());
    const u = await updateBranch(db, b.id, { name: a.name, description: a.description, parentId, path: a.path === undefined ? undefined : a.path || null });
    return `Updated [${u.id}] ${branchPath(db, u.id)}`;
  },
);

tool('move_note', 'Move a note to a branch ("inbox" for the Inbox).', { id: z.number().int(), branch: z.string() }, (a) => {
  const target = a.branch.toLowerCase() === 'inbox' ? null : findBranch(db, a.branch);
  if (target === undefined) throw new Error(`No branch "${a.branch}"`);
  moveNote(db, a.id, target?.id ?? null);
  return `Moved #${a.id} -> ${branchPath(db, target?.id ?? null)}`;
});

tool(
  'link_note',
  'Keep a note with a project (or "none" to unlink). Use it for Inbox notes that belong to a project instead of creating a branch for them.',
  { id: z.number().int(), project: z.string() },
  (a) => {
    const p = a.project.toLowerCase() === 'none' ? null : requireProject(db, a.project);
    const n = linkNote(db, a.id, p?.id ?? null);
    return p ? `Linked #${n.id} "${clip(n.title, 60)}" to ${p.name}` : `Unlinked #${n.id}`;
  },
);

tool('review_inbox', 'Unfiled notes (not linked to any project) plus pending new-branch suggestions. Notes about a project: use link_note.', {}, () => {
  const notes = listNotes(db, { inbox: true, limit: 40 });
  const sugg = listSuggestions(db);
  const out = [`Inbox (${notes.length}):`, ...notes.map((n) => `  #${n.id} ${n.title}`)];
  if (sugg.length) {
    out.push('Suggestions:');
    for (const s of sugg) out.push(`  #${s.id} new branch "${s.payload.name}" for notes ${s.payload.noteIds.join(', ')} -- ${s.payload.description}`);
  }
  return out.join('\n');
}, true);

tool(
  'accept_suggestion',
  'Accept a new-branch suggestion (optionally with a better name/description), or dismiss it.',
  { id: z.number().int(), name: z.string().optional(), description: z.string().optional(), parent: z.string().optional(), dismiss: z.boolean().optional() },
  async (a) => {
    if (a.dismiss) {
      dismissSuggestion(db, a.id);
      return `Dismissed suggestion #${a.id}`;
    }
    const parentId = a.parent ? (findBranch(db, a.parent)?.id ?? null) : null;
    const { branch, moved } = await acceptSuggestion(db, a.id, { name: a.name, description: a.description, parentId });
    return `Created branch [${branch.id}] ${branch.name}; filed ${moved} notes`;
  },
);

// ---------- projects ----------

tool(
  'list_projects',
  'All projects, one line each: name, status, last update, summary.',
  { status: z.enum(STATUSES).optional() },
  (a) => {
    const ps = listProjects(db, a.status);
    if (!ps.length) return 'No projects yet.';
    return ps.map((p) => `${p.name} | ${p.status} | ${day(p.updated_at)} | ${clip(p.summary || '-', 90)}`).join('\n');
  },
  true,
);

tool(
  'get_project',
  'One project: status, summary, path, the list of its files (with sizes), its notes, recent activity. File bodies are included only for the slots you name.',
  { project: z.string(), slots: z.array(z.string()).optional().describe('e.g. ["plan","tech-stack"]; omit for metadata only'), activity: z.number().int().optional() },
  (a) => {
    const p = requireProject(db, a.project);
    const docs = listDocs(db, p.id);
    const out = [
      `${p.name} [${p.status}]${p.path ? ` @ ${p.path}` : ''}`,
      `Summary: ${p.summary || '-'}`,
      `Files: ${docs.map((d) => `${d.slot}(${d.body.length ? `${d.body.length}ch, ${day(d.updated_at)}` : 'empty'})`).join(', ')}`,
    ];
    const notes = listNotes(db, { projectId: p.id, limit: 12 });
    if (notes.length) out.push(`Notes (${notes.length === 12 ? '12+' : notes.length}): ` + notes.map((n) => `#${n.id} ${clip(n.title, 50)}`).join(' | '));
    const acts = listActivity(db, p.id, a.activity ?? 5);
    if (acts.length) out.push('Recent: ' + acts.map((x) => `${day(x.at)} ${x.actor} ${x.action} ${clip(x.detail, 60)}`).join(' | '));
    for (const s of a.slots ?? []) {
      const d = getDoc(db, p.id, s);
      out.push(`\n## ${s}\n${d ? d.body || '(empty)' : '(no such file)'}`);
    }
    return out.join('\n');
  },
  true,
);

tool(
  'upsert_project',
  'Create a project (from a template; default "Project") or update its summary/status/path/name. Only given fields change.',
  {
    name: z.string(),
    template: z.string().optional(),
    status: z.enum(STATUSES).optional(),
    summary: z.string().optional(),
    path: z.string().optional(),
    new_name: z.string().optional(),
  },
  (a) => {
    const { project, created } = upsertProject(
      db,
      { name: a.name, template: a.template, status: a.status, summary: a.summary, path: a.path, newName: a.new_name },
      'claude',
    );
    const docs = listDocs(db, project.id).map((d) => d.slot);
    return `${created ? 'Created' : 'Updated'} ${project.name} [${project.status}] files: ${docs.join(', ')}`;
  },
);

tool(
  'write_project_doc',
  'Write a project file (slot) in markdown. mode=append adds to the end (good for logs/changelogs). Unknown slots are created.',
  { project: z.string(), slot: z.string(), markdown: z.string(), mode: z.enum(['replace', 'append']).optional(), title: z.string().optional() },
  (a) => {
    const d = writeDoc(db, a.project, a.slot, a.markdown, { mode: a.mode, title: a.title, actor: 'claude' });
    return `Wrote ${d.slot} (${d.body.length} chars)`;
  },
);

tool(
  'set_status',
  `Change project status (${STATUSES.join(' | ')}). Logged with the reason.`,
  { project: z.string(), status: z.enum(STATUSES), reason: z.string().optional() },
  (a) => {
    const p = setStatus(db, a.project, a.status, a.reason ?? '', 'claude');
    return `${p.name} is now ${p.status}`;
  },
);

tool(
  'log_activity',
  'Append a dated entry to a project\'s activity log (what was worked on, decisions, blockers).',
  { project: z.string(), text: z.string() },
  (a) => {
    const p = requireProject(db, a.project);
    logActivity(db, p.id, 'log', a.text, 'claude');
    return `Logged on ${p.name}`;
  },
);

tool(
  'related_ideas',
  'Notes from the graph that semantically relate to a project (uses its summary, idea-raw and plan).',
  { project: z.string(), k: z.number().int().min(1).max(20).optional() },
  async (a) => {
    const hits = await relatedIdeas(db, a.project, a.k ?? 6);
    return hits.map((h) => `#${h.id} [${h.path}] ${h.title} -- ${clip(h.snippet, 100)}`).join('\n') || 'Nothing related yet.';
  },
  true,
);

// ---------- templates ----------

tool('list_templates', 'Project templates and their files.', {}, () =>
  listTemplates(db).map((t) => `${t.name}: ${t.slots.map((s) => s.slot).join(', ')}`).join('\n'), true);

tool(
  'save_template',
  'Create or replace a template. Each file has a title and optional starter markdown.',
  { name: z.string(), files: z.array(z.object({ title: z.string(), slot: z.string().optional(), starter: z.string().optional() })) },
  (a) => {
    const t = saveTemplate(db, a.name, a.files);
    return `Template ${t.name}: ${t.slots.map((s) => s.slot).join(', ')}`;
  },
);

// ---------- laptop ----------

tool(
  'scan_folders',
  'Find project folders on this computer (git repos, package.json, pyproject, Cargo, go.mod...). Read-only; nothing is imported. Defaults to the scan roots set in the app.',
  { roots: z.array(z.string()).optional(), depth: z.number().int().min(1).max(6).optional() },
  (a) => {
    const roots = a.roots?.length ? a.roots : (JSON.parse(getSetting(db, 'scanRoots') || '[]') as string[]);
    if (!roots.length) throw new Error('No roots given and none configured in BrainDump settings');
    const c = scanFolders(db, roots, a.depth ?? 3);
    if (!c.length) return 'No projects found.';
    return c
      .map((x) => `${x.imported ? '(imported) ' : ''}${x.name} | ${x.path} | ${x.stack.join(', ') || '?'} | ${x.lastCommit ?? '-'} | ${clip(x.readme, 80)}`)
      .join('\n');
  },
  true,
);

tool(
  'import_project',
  'Import a folder as a project: README -> how-it-works, detected stack -> tech-stack, status from recent commits. Re-importing refreshes those two files.',
  { path: z.string(), name: z.string().optional(), template: z.string().optional(), status: z.enum(STATUSES).optional() },
  (a) => {
    const { project, created } = importProject(db, a.path, { name: a.name, template: a.template, status: a.status, actor: 'claude' });
    return `${created ? 'Imported' : 'Refreshed'} ${project.name} [${project.status}]`;
  },
);

// ---------- prompts ----------

server.registerPrompt(
  'project_checkin',
  { description: 'Update BrainDump with what changed on my projects, using as few calls as possible.' },
  () => ({
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text:
            'Call list_projects once. From what I tell you (or what you see in this conversation / the repo), update only ' +
            'projects that actually changed: set_status with a short reason, log_activity for work done, and ' +
            'write_project_doc (mode=append for logs) when a plan or tech decision changed. Do not re-read files you ' +
            'do not need. Finish with a 3-line summary of what you changed.',
        },
      },
    ],
  }),
);

server.registerPrompt(
  'import_my_projects',
  { description: 'Scan my laptop for projects and import the ones I pick.' },
  () => ({
    messages: [
      {
        role: 'user',
        content: {
          type: 'text',
          text:
            'Run scan_folders (use the configured roots, or ask me which folders). Show me the list grouped by recent ' +
            'activity, let me pick, then import_project each chosen one. After import, write a 1-2 sentence summary ' +
            'for each with upsert_project if the README summary is weak.',
        },
      },
    ],
  }),
);

await ensureIndex(db);
await server.connect(new StdioServerTransport());
