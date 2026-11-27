import { useState } from 'react';
import { api, ago, STATUS_COLOR, STATUSES, useLive } from '../api';
import { Modal, useAction } from '../components';

export function Projects({ go }: { go: (r: string) => void }) {
  const [projects] = useLive(() => api.listProjects(), []);
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const run = useAction();
  const cols = STATUSES.filter((s) => showArchived || s !== 'archived');

  return (
    <div className="flex h-full flex-col p-6">
      <div className="mb-4 flex items-center gap-3">
        <h1 className="flex-1 text-xl font-semibold">Projects</h1>
        <label className="flex items-center gap-1.5 text-sm text-dim">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> archived
        </label>
        <button className="btn" onClick={() => go('settings')}>Import from laptop</button>
        <button className="btn-primary" onClick={() => setCreating(true)}>+ Project</button>
      </div>
      <p className="mb-4 text-sm text-dim">
        You don't have to keep this up to date. Tell Claude what you did (e.g. "I finished auth on BrainDump, move it to active and note the tech stack") and it updates the board through MCP. Dragging cards works too.
      </p>
      <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto pb-2">
        {cols.map((s) => {
          const items = (projects ?? []).filter((p) => p.status === s);
          return (
            <div
              key={s}
              className={`flex w-64 shrink-0 flex-col rounded-lg border p-2 ${dragOver === s ? 'border-accent bg-accent/10' : 'border-line bg-panel/60'}`}
              onDragOver={(e) => { e.preventDefault(); setDragOver(s); }}
              onDragLeave={() => setDragOver(null)}
              onDrop={run(async (e: React.DragEvent) => {
                setDragOver(null);
                const id = Number(e.dataTransfer.getData('text/project-id'));
                if (id) await api.setStatus(id, s);
              })}
            >
              <div className="mb-2 flex items-center gap-2 px-1">
                <span className="h-2 w-2 rounded-full ring-1 ring-ink/50" style={{ background: STATUS_COLOR[s] }} />
                <span className="text-sm font-semibold capitalize">{s}</span>
                <span className="text-xs text-dim">{items.length}</span>
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto">
                {items.map((p) => (
                  <button
                    key={p.id}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('text/project-id', String(p.id))}
                    onClick={() => go(`project/${p.id}`)}
                    className="card w-full p-3 text-left hover:border-accent/60"
                  >
                    <div className="font-medium">{p.name}</div>
                    {p.summary && <div className="mt-1 line-clamp-3 text-xs text-dim">{p.summary}</div>}
                    <div className="mt-2 text-[11px] text-dim/70">updated {ago(p.updated_at)}</div>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {creating && <NewProject onClose={() => setCreating(false)} go={go} />}
    </div>
  );
}

function NewProject({ onClose, go }: { onClose: () => void; go: (r: string) => void }) {
  const [templates] = useLive(() => api.listTemplates(), []);
  const [name, setName] = useState('');
  const [summary, setSummary] = useState('');
  const [template, setTemplate] = useState('Project');
  const [status, setStatus] = useState('idea');
  const run = useAction();
  return (
    <Modal onClose={onClose}>
      <h2 className="mb-4 text-lg font-semibold">New project</h2>
      <div className="space-y-3">
        <input className="input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <textarea className="input h-20" placeholder="One-line summary (optional)" value={summary} onChange={(e) => setSummary(e.target.value)} />
        <div className="flex gap-3">
          <label className="flex-1 text-sm text-dim">
            Template
            <select className="input mt-1" value={template} onChange={(e) => setTemplate(e.target.value)}>
              {templates?.map((t) => <option key={t.id} value={t.name}>{t.name} ({t.slots.map((s) => s.title).join(', ')})</option>)}
            </select>
          </label>
          <label className="w-40 text-sm text-dim">
            Status
            <select className="input mt-1" value={status} onChange={(e) => setStatus(e.target.value)}>
              {STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
        </div>
        <div className="flex gap-2">
          <button
            className="btn-primary"
            disabled={!name.trim()}
            onClick={run(async () => {
              const r = await api.upsertProject({ name, summary, template, status });
              onClose();
              go(`project/${r.project.id}`);
            })}
          >
            Create
          </button>
          <button className="btn" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </Modal>
  );
}
