import { useEffect, useState } from 'react';
import { api, ago, bridge, Note, ProjectDoc, STATUSES, useLive } from '../api';
import { Markdown, NoteModal, NoteRow, useAction, useToast } from '../components';

export function ProjectPage({ id, go }: { id: number; go: (r: string) => void }) {
  const [project] = useLive(() => api.getProject(id), [id]);
  const [docs] = useLive(() => api.listDocs(id), [id]);
  const [activity] = useLive(() => api.listActivity(id, 100), [id]);
  const [linked] = useLive(() => api.listNotes({ projectId: id, limit: 100 }), [id]);
  const [templates] = useLive(() => api.listTemplates(), []);
  const [tab, setTab] = useState<string>('');
  const [related, setRelated] = useState<Awaited<ReturnType<typeof api.relatedIdeas>> | null>(null);
  const [openNote, setOpenNote] = useState<number | null>(null);
  const [summary, setSummary] = useState('');
  const run = useAction();
  const toast = useToast();

  useEffect(() => setSummary(project?.summary ?? ''), [project?.summary]);
  useEffect(() => {
    if (docs?.length && !tab) setTab(docs[0].slot);
  }, [docs, tab]);
  useEffect(() => {
    setRelated(null);
    api.relatedIdeas(id, 8).then(setRelated).catch(() => setRelated([]));
  }, [id, project?.summary]);

  if (!project) return <div className="p-6 text-dim">Loading...</div>;
  const doc = docs?.find((d) => d.slot === tab);

  return (
    <div className="mx-auto grid max-w-7xl grid-cols-[1fr_340px] gap-6 p-6">
      <div className="min-w-0">
        <button className="btn-ghost mb-2 -ml-2 text-xs" onClick={() => go('projects')}>← Projects</button>
        <div className="mb-3 flex items-center gap-3">
          <h1 className="flex-1 truncate text-2xl font-semibold">{project.name}</h1>
          <select
            className="input w-auto font-medium"
            value={project.status}
            onChange={run(async (e: React.ChangeEvent<HTMLSelectElement>) => { await api.setStatus(id, e.target.value); })}
          >
            {STATUSES.map((s) => <option key={s}>{s}</option>)}
          </select>
        </div>
        <textarea
          className="input mb-2 h-16 text-sm"
          placeholder="Summary: what is this project? (Claude also uses this to find related ideas)"
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
          onBlur={run(async () => { if (summary !== project.summary) await api.upsertProject({ name: project.name, summary }); })}
        />
        {project.path && (
          <button className="chip mb-4 hover:text-ink" onClick={() => bridge.sys('openPath', project.path)}>📁 {project.path}</button>
        )}

        <div className="flex items-end gap-1 border-b border-line">
          {docs?.map((d) => (
            <button
              key={d.slot}
              onClick={() => setTab(d.slot)}
              className={`-mb-px rounded-t-md border px-3 py-1.5 text-sm ${
                tab === d.slot ? 'border-line border-b-bg bg-bg text-ink' : 'border-transparent text-dim hover:text-ink'
              }`}
            >
              {d.title}
              {!d.body.trim() && <span className="ml-1 text-dim/50">·</span>}
            </button>
          ))}
          <AddFile projectId={id} templates={templates ?? []} onAdded={setTab} />
        </div>
        {doc ? <DocEditor key={doc.id} doc={doc} /> : <div className="p-6 text-dim">No files yet. Add one above.</div>}
      </div>

      <aside className="space-y-4">
        <ProjectNotes projectId={id} notes={linked ?? []} onOpen={setOpenNote} />
        <div className="card p-4">
          <h3 className="mb-2 text-xs font-semibold tracking-wider text-dim uppercase">Related ideas from your graph</h3>
          {related == null && <div className="text-sm text-dim">Searching...</div>}
          {related?.length === 0 && <div className="text-sm text-dim">Add a summary or idea-raw to find related notes.</div>}
          {related?.filter((h) => !linked?.some((n) => n.id === h.id)).map((h) => (
            <button key={h.id} className="block w-full rounded px-2 py-1.5 text-left hover:bg-panel2" onClick={() => setOpenNote(h.id)}>
              <div className="truncate text-sm">{h.title}</div>
              <div className="truncate text-xs text-dim">{h.path} · {(h.score * 100).toFixed(0)}%</div>
            </button>
          ))}
        </div>
        <ActivityLog projectId={id} activity={activity ?? []} />
        <button
          className="btn-ghost text-xs text-ink underline decoration-dotted"
          onClick={run(async () => {
            if (confirm(`Delete project "${project.name}" and all its files? Linked notes are kept.`)) {
              await api.deleteProject(id);
              toast('Project deleted');
              go('projects');
            }
          })}
        >
          Delete project
        </button>
      </aside>
      {openNote != null && <NoteModal id={openNote} onClose={() => setOpenNote(null)} />}
    </div>
  );
}

/** Notes that belong to this project: add one right here, or link any note from the Inbox or Claude. */
function ProjectNotes({ projectId, notes, onOpen }: { projectId: number; notes: Note[]; onOpen: (id: number) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const run = useAction();
  const add = run(async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await api.addNote({ text: text.trim(), projectId });
      setText('');
    } finally {
      setBusy(false);
    }
  });
  return (
    <div className="card p-4">
      <h3 className="mb-2 text-xs font-semibold tracking-wider text-dim uppercase">Notes ({notes.length})</h3>
      <input
        className="input mb-2 py-1.5 text-sm"
        placeholder={busy ? 'Saving...' : 'Add a note to this project... (Enter)'}
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') void add(); }}
      />
      {notes.length === 0 && (
        <div className="text-xs text-dim">
          Notes that name this project are linked here automatically. You can also link one from the Inbox, or from any note's Project field.
        </div>
      )}
      <div className="max-h-80 overflow-y-auto">
        {notes.map((n) => <NoteRow key={n.id} note={n} onOpen={onOpen} />)}
      </div>
    </div>
  );
}

function DocEditor({ doc }: { doc: ProjectDoc }) {
  const [editing, setEditing] = useState(!doc.body.trim());
  const [draft, setDraft] = useState(doc.body);
  const run = useAction();
  useEffect(() => {
    if (!editing) setDraft(doc.body);
  }, [doc.body, editing]);
  const save = run(async () => {
    await api.writeDoc(doc.project_id, doc.slot, draft);
    setEditing(false);
  });
  return (
    <div className="pt-3">
      <div className="mb-2 flex items-center gap-2 text-xs text-dim">
        <span>updated {ago(doc.updated_at)}</span>
        <div className="flex-1" />
        {editing ? (
          <>
            <button className="btn-primary py-1 text-xs" onClick={save}>Save</button>
            <button className="btn py-1 text-xs" onClick={() => { setDraft(doc.body); setEditing(false); }}>Cancel</button>
          </>
        ) : (
          <button className="btn py-1 text-xs" onClick={() => setEditing(true)}>Edit</button>
        )}
        <button
          className="btn-ghost text-xs"
          onClick={run(async () => { if (confirm(`Remove the "${doc.title}" file?`)) await api.deleteDoc(doc.project_id, doc.slot); })}
        >
          Remove
        </button>
      </div>
      {editing ? (
        <textarea
          className="input ruled min-h-[420px] font-mono text-[13px] leading-relaxed"
          value={draft}
          placeholder={`Write ${doc.title} in markdown, or ask Claude: "fill in the ${doc.slot} for this project"`}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 's' && e.ctrlKey) { e.preventDefault(); void save(); } }}
          autoFocus
        />
      ) : (
        <div className="card min-h-60 cursor-text px-8 py-6" onDoubleClick={() => setEditing(true)}>
          <Markdown text={doc.body} />
        </div>
      )}
    </div>
  );
}

function AddFile({ projectId, templates, onAdded }: { projectId: number; templates: { id: number; name: string }[]; onAdded: (slot: string) => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const run = useAction();
  if (!open) return <button className="btn-ghost mb-1 ml-1 text-xs" onClick={() => setOpen(true)}>+ file</button>;
  return (
    <div className="mb-1 ml-2 flex items-center gap-1">
      <input className="input w-36 py-1 text-xs" placeholder="File title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      <button
        className="btn py-1 text-xs"
        disabled={!title.trim()}
        onClick={run(async () => {
          const d = await api.writeDoc(projectId, title, '', title);
          setTitle('');
          setOpen(false);
          onAdded(d.slot);
        })}
      >
        Add
      </button>
      <select
        className="input w-auto py-1 text-xs"
        value=""
        onChange={run(async (e: React.ChangeEvent<HTMLSelectElement>) => {
          if (e.target.value) await api.applyTemplate(projectId, e.target.value);
          setOpen(false);
        })}
      >
        <option value="">or apply template...</option>
        {templates.map((t) => <option key={t.id} value={t.name}>{t.name}</option>)}
      </select>
      <button className="btn-ghost text-xs" onClick={() => setOpen(false)}>✕</button>
    </div>
  );
}

function ActivityLog({ projectId, activity }: { projectId: number; activity: Awaited<ReturnType<typeof api.listActivity>> }) {
  const [text, setText] = useState('');
  const run = useAction();
  return (
    <div className="card p-4">
      <h3 className="mb-2 text-xs font-semibold tracking-wider text-dim uppercase">Activity</h3>
      <input
        className="input mb-3 py-1.5 text-sm"
        placeholder="Log what you did... (Enter)"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={run(async (e: React.KeyboardEvent) => {
          if (e.key === 'Enter' && text.trim()) {
            await api.logActivity(projectId, text.trim());
            setText('');
          }
        })}
      />
      <div className="max-h-96 space-y-2 overflow-y-auto">
        {activity.map((a) => (
          <div key={a.id} className="border-l-2 pl-2 text-xs" style={{ borderColor: a.actor === 'claude' ? 'var(--color-ink)' : 'var(--color-line)' }}>
            <div>
              <span className={a.actor === 'claude' ? 'text-accent2' : ''}>{a.actor === 'claude' ? 'Claude' : 'You'}</span>{' '}
              <span className="text-dim">{a.action}</span>
              <span className="float-right text-dim/60">{ago(a.at)}</span>
            </div>
            {a.detail && <div className="text-dim">{a.detail}</div>}
          </div>
        ))}
      </div>
    </div>
  );
}
