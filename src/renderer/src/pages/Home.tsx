import { useState } from 'react';
import { api, ago, STATUS_COLOR, useLive } from '../api';
import { branchLabel, Empty, NoteModal, NoteRow, useBranches } from '../components';
import { CaptureBox } from './Capture';

export function Home({ go }: { go: (r: string) => void }) {
  const [notes] = useLive(() => api.listNotes({ limit: 30 }), []);
  const [projects] = useLive(() => api.listProjects(), []);
  const [activity] = useLive(() => api.listActivity(undefined, 12), []);
  const branches = useBranches();
  const [open, setOpen] = useState<number | null>(null);
  const active = (projects ?? []).filter((p) => ['active', 'planning'].includes(p.status));
  const pname = (id: number | null) => projects?.find((p) => p.id === id)?.name ?? '';

  return (
    <div className="mx-auto grid max-w-6xl grid-cols-[1fr_320px] gap-6 p-6">
      <div className="min-w-0 space-y-4">
        <CaptureBox />
        <h3 className="text-xs font-semibold tracking-wider text-dim uppercase">Recent</h3>
        {notes?.length === 0 && <Empty>Nothing here yet. Write your first thought above, or press Ctrl+Shift+Space anywhere.</Empty>}
        <div className="space-y-0.5">
          {notes?.map((n) => (
            <NoteRow key={n.id} note={n} path={n.project_id != null ? `▦ ${pname(n.project_id)}` : branchLabel(branches, n.branch_id)} onOpen={setOpen} />
          ))}
        </div>
      </div>
      <aside className="space-y-4">
        <div className="card p-4">
          <div className="mb-2 flex items-center">
            <h3 className="flex-1 text-xs font-semibold tracking-wider text-dim uppercase">In flight</h3>
            <button className="btn-ghost text-xs" onClick={() => go('projects')}>All projects</button>
          </div>
          {active.length === 0 && <div className="text-sm text-dim">No active projects.</div>}
          {active.map((p) => (
            <button key={p.id} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-panel2" onClick={() => go(`project/${p.id}`)}>
              <span className="h-2 w-2 rounded-full ring-1 ring-ink/50" style={{ background: STATUS_COLOR[p.status] }} />
              <span className="flex-1 truncate">{p.name}</span>
              <span className="text-xs text-dim">{ago(p.updated_at)}</span>
            </button>
          ))}
        </div>
        <div className="card p-4">
          <h3 className="mb-2 text-xs font-semibold tracking-wider text-dim uppercase">Activity</h3>
          {activity?.length === 0 && <div className="text-sm text-dim">Changes by you or Claude show up here.</div>}
          <div className="space-y-2">
            {activity?.map((a) => (
              <div key={a.id} className="text-xs">
                <span className={a.actor === 'claude' ? 'text-accent2' : 'text-ink'}>{a.actor === 'claude' ? 'Claude' : 'You'}</span>{' '}
                <span className="text-dim">{a.action}</span> <b>{pname(a.project_id)}</b>
                {a.detail && <div className="truncate text-dim">{a.detail}</div>}
                <div className="text-dim/60">{ago(a.at)}</div>
              </div>
            ))}
          </div>
        </div>
      </aside>
      {open != null && <NoteModal id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
