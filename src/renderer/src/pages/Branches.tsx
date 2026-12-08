import { useState } from 'react';
import { api, bridge, useLive } from '../api';
import { branchLabel, BranchSelect, Empty, Modal, useAction, useBranches, useToast } from '../components';

/** All branches as cards, like the Projects board. Click one to open its page. */
export function Branches({ go }: { go: (r: string) => void }) {
  const branches = useBranches();
  const [counts] = useLive(() => api.counts(), []);
  const [creating, setCreating] = useState(false);
  const sorted = [...branches].sort((a, b) => branchLabel(branches, a.id).localeCompare(branchLabel(branches, b.id)));

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-6">
      <div className="flex items-center gap-3">
        <h1 className="flex-1 text-xl font-semibold">Branches</h1>
        <button className="btn" onClick={() => go('graph')}>View as graph</button>
        <button className="btn-primary" onClick={() => setCreating(true)}>+ Branch</button>
      </div>
      <p className="text-sm text-dim">
        Each branch is a topic. Open one to write notes straight into it, read everything filed there, and open the folder it points at.
      </p>
      {branches.length === 0 && <Empty>No branches yet. Add one with + Branch.</Empty>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {sorted.map((b) => {
          const parent = b.parent_id != null ? branchLabel(branches, b.parent_id) : null;
          return (
            <button key={b.id} className="card flex flex-col gap-1.5 p-4 text-left hover:border-accent/60" onClick={() => go(`branch/${b.id}`)}>
              {parent && <span className="truncate text-xs text-dim">{parent} /</span>}
              <div className="flex items-start gap-2">
                <span className="serif flex-1 text-lg leading-tight font-semibold">{b.name}</span>
                <span className="chip">{b.note_count} {b.note_count === 1 ? 'note' : 'notes'}</span>
              </div>
              {b.description && <span className="line-clamp-3 text-sm text-dim">{b.description}</span>}
              {b.path && <span className="mt-1 truncate text-xs text-dim">📁 {b.path}</span>}
            </button>
          );
        })}
        <button className="card flex flex-col gap-1.5 border-dashed p-4 text-left hover:border-accent/60" onClick={() => go('inbox')}>
          <div className="flex items-start gap-2">
            <span className="serif flex-1 text-lg font-semibold">Inbox</span>
            <span className="chip">{counts?.inbox ?? 0} notes</span>
          </div>
          <span className="text-sm text-dim">Notes that didn't match a branch yet.</span>
        </button>
      </div>
      {creating && <NewBranchDialog onClose={() => setCreating(false)} onCreated={(id) => go(`branch/${id}`)} />}
    </div>
  );
}

export function NewBranchDialog({ parentId = null, onClose, onCreated }: { parentId?: number | null; onClose: () => void; onCreated: (id: number) => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [parent, setParent] = useState<number | null>(parentId);
  const [folder, setFolder] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = useAction();
  const toast = useToast();
  return (
    <Modal onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            if (!name.trim() || busy) return;
            setBusy(true);
            try {
              const r = await api.createBranch({ name, description, parentId: parent, path: folder });
              toast(`Created ${r.branch.name}${r.moved ? `. ${r.moved} Inbox notes moved in.` : ''}`);
              onClose();
              onCreated(r.branch.id);
            } finally {
              setBusy(false);
            }
          })();
        }}
      >
        <h3 className="serif text-lg font-semibold">New branch</h3>
        <input className="input" placeholder="Name, e.g. Employability" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <textarea
          className="input h-24 text-sm"
          placeholder="What belongs here? New notes are matched against this, so add topics, keywords or examples."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
        <div className="flex items-center gap-2 text-sm">
          <span className="w-14 text-dim">Inside</span>
          <BranchSelect value={parent} onChange={setParent} includeInbox={false} className="flex-1" />
        </div>
        <div className="flex items-center gap-2 text-sm">
          <span className="w-14 text-dim">Folder</span>
          {folder ? (
            <>
              <span className="chip max-w-80 truncate">📁 {folder}</span>
              <button type="button" className="btn-ghost text-xs" onClick={() => setFolder(null)}>✕</button>
            </>
          ) : (
            <button
              type="button"
              className="btn py-1 text-xs"
              onClick={async () => {
                const picked = (await bridge.sys('pickFolder')) as string[];
                if (picked?.[0]) setFolder(picked[0]);
              }}
            >
              Choose a folder (optional)
            </button>
          )}
        </div>
        <div className="flex gap-2 pt-1">
          <button type="submit" className="btn-primary" disabled={!name.trim() || busy}>{busy ? 'Creating...' : 'Create branch'}</button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}
