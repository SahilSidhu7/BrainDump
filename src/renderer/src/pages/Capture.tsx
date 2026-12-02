import { useEffect, useRef, useState } from 'react';
import { api, bridge } from '../api';
import { BranchSelect, openNewBranch, ProjectSelect, useToast } from '../components';

type Saved = Awaited<ReturnType<typeof api.addNote>>;

/** The capture box: Enter saves (Shift+Enter for a new line). The note is filed by meaning. */
export function CaptureBox({ compact, onSaved }: { compact?: boolean; onSaved?: (r: Saved) => void }) {
  const [text, setText] = useState('');
  const [kind, setKind] = useState('auto');
  const [projectId, setProjectId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);

  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const r = await api.addNote({ text, kind, projectId: projectId ?? undefined });
      setText('');
      onSaved?.(r);
      if (!compact) toast(<SavedToast r={r} />);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
      ref.current?.focus();
    }
  };

  return (
    <div className={compact ? '' : 'card p-3'}>
      <textarea
        ref={ref}
        className={`input ruled serif resize-none border-0 text-[16px] focus:border-0 ${compact ? 'h-28' : 'h-24'}`}
        placeholder="Dump a thought, idea, task, link... (Enter to save, Shift+Enter for new line)"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void save();
          }
          if (e.key === 'Escape' && compact) void bridge.sys('hideCapture');
        }}
      />
      <div className="flex items-center gap-2 border-t border-line pt-2">
        <select className="input w-auto py-1" value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="auto">✦ Auto</option>
          <option value="note">Note</option>
          <option value="idea">Idea</option>
          <option value="task">Task</option>
          <option value="log">Log</option>
        </select>
        <ProjectSelect value={projectId} onChange={setProjectId} />
        <div className="flex-1" />
        <span className="text-xs text-dim">{busy ? 'Embedding...' : 'Filed automatically by meaning'}</span>
        <button className="btn-primary" disabled={busy || !text.trim()} onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
}

export function SavedToast({ r }: { r: Saved }) {
  const [moved, setMoved] = useState<string | null>(null);
  const [project, setProject] = useState(r.project);
  const unfiled = r.note.branch_id == null && !moved;
  return (
    <div>
      <div>
        {r.note.kind !== 'note' && <span className="chip mr-1.5 capitalize">{r.note.kind}</span>}
        {unfiled && project ? (
          <>Saved to project <b className="text-accent2">{project.name}</b></>
        ) : unfiled ? (
          <>Saved to <b className="text-accent2">Inbox</b><span className="text-dim">: no branch fits yet</span></>
        ) : (
          <>Filed under <b className="text-accent2">{moved ?? r.path}</b></>
        )}
        {r.score != null && !moved && r.note.branch_id != null && <span className="text-dim"> · match {(r.score * 100).toFixed(0)}%</span>}
      </div>
      {project && !unfiled && <div className="text-xs text-dim">Linked to project {project.name}</div>}
      {r.related.length > 0 && <div className="text-xs text-dim">Also related to {r.related.join(', ')}</div>}
      {r.suggestionId && !project && <div className="mt-1 text-xs text-accent2">Similar Inbox notes found. A new branch was suggested in the Inbox.</div>}
      {unfiled && !project && (
        <div className="mt-2 flex items-center gap-2">
          <span className="text-xs text-dim">Keep with</span>
          <ProjectSelect
            value={null}
            emptyLabel="a project..."
            className="text-xs"
            onChange={async (p) => {
              if (p == null) return;
              await api.linkNote(r.note.id, p);
              const found = (await api.listProjects()).find((x) => x.id === p);
              setProject(found ? { id: found.id, name: found.name } : null);
            }}
          />
        </div>
      )}
      <div className="mt-2 flex items-center gap-2">
        <span className="text-xs text-dim">Move to</span>
        <BranchSelect
          value={r.note.branch_id}
          onChange={async (b) => {
            await api.moveNote(r.note.id, b);
            setMoved(await api.branchPath(b));
          }}
          onNew={() => openNewBranch({ ...r.note, onCreated: setMoved })}
          emptyLabel={project ? 'No branch (stays with project)' : undefined}
        />
        {unfiled && !project && (
          <button className="btn-primary px-2 py-1 text-xs" onClick={() => openNewBranch({ ...r.note, onCreated: setMoved })}>
            + New branch
          </button>
        )}
        <button className="btn-ghost text-xs" onClick={() => api.deleteNote(r.note.id).then(() => setMoved('deleted'))}>
          Undo
        </button>
      </div>
    </div>
  );
}

/** Frameless always-on-top window opened with Ctrl+Shift+Space. */
export function CaptureWindow() {
  const [last, setLast] = useState<Saved | null>(null);
  useEffect(() => {
    document.body.classList.add('capture');
  }, []);
  return (
    <div className="h-full p-2">
      <div className="card h-full border-ink/50 p-3 shadow-2xl">
        <div className="mb-1 flex items-center text-xs text-dim">
          <span className="font-semibold text-accent2">BrainDump</span>
          <span className="ml-2">quick capture · Esc to close</span>
          <div className="flex-1" />
          {last && (
            <span>
              Saved to <b className="text-ink">{last.note.branch_id == null && last.project ? last.project.name : last.path}</b>
              {last.note.branch_id != null && last.project && <span> · {last.project.name}</span>}
            </span>
          )}
        </div>
        <CaptureBox compact onSaved={setLast} />
      </div>
    </div>
  );
}
