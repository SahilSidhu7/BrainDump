import { useState } from 'react';
import { api, Suggestion, useLive } from '../api';
import { BranchSelect, Empty, NoteModal, openNewBranch, ProjectSelect, useAction, useToast } from '../components';

export function Inbox() {
  const [notes] = useLive(() => api.listNotes({ inbox: true, limit: 500 }), []);
  const [suggestions] = useLive(() => api.listSuggestions(), []);
  const [open, setOpen] = useState<number | null>(null);
  const run = useAction();
  const toast = useToast();

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-6">
      <div className="flex items-center gap-3">
        <h1 className="flex-1 text-xl font-semibold">Inbox</h1>
        <button
          className="btn"
          onClick={run(async () => {
            const n = await api.rerouteInbox();
            toast(n ? `Filed ${n} notes into the graph` : 'Nothing new matches a branch yet');
          })}
        >
          Re-run placement
        </button>
      </div>
      <p className="text-sm text-dim">
        Notes land here when no branch is a close enough match. Link a note to a project to keep it with that project, use <b>+ New branch</b> to start a topic from it, or wait: when several Inbox notes are about the same thing, BrainDump suggests a branch for them. You can also ask Claude to "review my BrainDump inbox".
      </p>

      {suggestions && suggestions.length > 0 && (
        <section className="space-y-3">
          <h3 className="text-xs font-semibold tracking-wider text-dim uppercase">Suggested branches</h3>
          {suggestions.map((s) => <SuggestionCard key={s.id} s={s} notes={notes ?? []} />)}
        </section>
      )}

      <section>
        <h3 className="mb-2 text-xs font-semibold tracking-wider text-dim uppercase">Unfiled ({notes?.length ?? 0})</h3>
        {notes?.length === 0 && <Empty>Inbox zero. Everything is filed.</Empty>}
        <div className="space-y-1">
          {notes?.map((n) => (
            <div key={n.id} className="flex items-center gap-3 rounded-md px-3 py-2 hover:bg-panel">
              <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(n.id)}>
                <div className="truncate font-medium">{n.title}</div>
                <div className="text-xs text-dim">
                  best match {n.score != null ? `${(n.score * 100).toFixed(0)}%` : 'n/a'}
                </div>
              </button>
              <ProjectSelect
                value={null}
                emptyLabel="Link to project..."
                className="max-w-44 text-xs"
                onChange={run(async (p) => {
                  if (p == null) return;
                  await api.linkNote(n.id, p);
                  toast('Linked to the project. It now lives on the project page.');
                })}
              />
              <button className="btn shrink-0 py-1 text-xs" title="Create a branch for this note and file it there" onClick={() => openNewBranch(n)}>
                + New branch
              </button>
              <BranchSelect value={null} onChange={run(async (b) => { await api.moveNote(n.id, b); })} onNew={() => openNewBranch(n)} />
            </div>
          ))}
        </div>
      </section>
      {open != null && <NoteModal id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function SuggestionCard({ s, notes }: { s: Suggestion; notes: { id: number; title: string }[] }) {
  const [name, setName] = useState(s.payload.name);
  const [description, setDescription] = useState(s.payload.description);
  const [parent, setParent] = useState<number | null>(null);
  const run = useAction();
  const toast = useToast();
  const members = s.payload.noteIds.map((id) => notes.find((n) => n.id === id)).filter(Boolean) as { id: number; title: string }[];
  return (
    <div className="card space-y-2 border-accent/40 p-4">
      <div className="flex gap-2">
        <input className="input font-semibold" value={name} onChange={(e) => setName(e.target.value)} />
        <BranchSelect value={parent} onChange={setParent} includeInbox={false} />
      </div>
      <textarea className="input h-16 text-sm" value={description} onChange={(e) => setDescription(e.target.value)} />
      <ul className="space-y-0.5 text-sm text-dim">
        {members.map((n) => <li key={n.id}>· {n.title}</li>)}
      </ul>
      <div className="flex gap-2">
        <button
          className="btn-primary"
          onClick={run(async () => {
            const r = await api.acceptSuggestion(s.id, { name, description, parentId: parent });
            toast(`Created ${r.branch.name} and filed ${r.moved} notes`);
          })}
        >
          Create branch
        </button>
        <button className="btn" onClick={run(async () => { await api.dismissSuggestion(s.id); })}>Dismiss</button>
      </div>
    </div>
  );
}
