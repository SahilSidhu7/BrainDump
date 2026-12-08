import { useEffect, useMemo, useState } from 'react';
import { Background, Controls, Edge, Handle, MiniMap, Node, NodeProps, Position, ReactFlow, BackgroundVariant } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { api, Branch, useLive } from '../api';
import { BranchSelect, NoteModal, NoteRow, useAction, useToast } from '../components';
import { GRAPH_COLORS, useTheme } from '../theme';

type BranchData = { label: string; count: number; description: string; inbox?: boolean; selected?: boolean; onDropNote: (noteId: number) => void };

function BranchNode({ data }: NodeProps<Node<BranchData>>) {
  const [over, setOver] = useState(false);
  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('text/note-id')) {
          e.preventDefault();
          setOver(true);
        }
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = Number(e.dataTransfer.getData('text/note-id'));
        if (id) data.onDropNote(id);
      }}
      className={`w-56 rounded-lg border px-3 py-2 shadow-lg transition ${
        over ? 'border-accent bg-accent/20' : data.selected ? 'border-accent bg-panel2' : data.inbox ? 'border-dashed border-ink/50 bg-panel2' : 'border-line bg-panel'
      }`}
    >
      <Handle type="target" position={Position.Left} className="!border-0 !bg-line" />
      <div className="flex items-center gap-2">
        <span className="flex-1 truncate font-semibold">{data.label}</span>
        <span className="chip">{data.count}</span>
      </div>
      {data.description && <div className="mt-1 line-clamp-2 text-xs text-dim">{data.description}</div>}
      <Handle type="source" position={Position.Right} className="!border-0 !bg-line" />
    </div>
  );
}

const nodeTypes = { branch: BranchNode };

function layout(branches: Branch[]): Map<number, { x: number; y: number }> {
  const kids = new Map<number | null, Branch[]>();
  for (const b of branches) kids.set(b.parent_id, [...(kids.get(b.parent_id) ?? []), b]);
  const pos = new Map<number, { x: number; y: number }>();
  let row = 0;
  const place = (b: Branch, depth: number): number => {
    const ch = kids.get(b.id) ?? [];
    let y: number;
    if (!ch.length) y = row++ * 96;
    else {
      const ys = ch.map((c) => place(c, depth + 1));
      y = (ys[0] + ys[ys.length - 1]) / 2;
    }
    pos.set(b.id, { x: 320 + depth * 300, y });
    return y;
  };
  for (const r of kids.get(null) ?? []) {
    place(r, 0);
    row += 0.4;
  }
  return pos;
}

export function Graph() {
  const [theme] = useTheme();
  const gc = GRAPH_COLORS[theme];
  const [branches] = useLive(() => api.listBranches(), []);
  const [edges] = useLive(() => api.listEdges(), []);
  const [counts] = useLive(() => api.counts(), []);
  const [selected, setSelected] = useState<number | 'inbox' | null>(null);
  const [creating, setCreating] = useState(false);
  const toast = useToast();

  const moveTo = (branchId: number | null) => async (noteId: number) => {
    try {
      await api.moveNote(noteId, branchId);
      toast(`Moved to ${await api.branchPath(branchId)}`);
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  const { nodes, flowEdges } = useMemo(() => {
    const bs = branches ?? [];
    const pos = layout(bs);
    const nodes: Node<BranchData>[] = [
      {
        id: 'inbox',
        type: 'branch',
        position: { x: 0, y: 0 },
        data: { label: 'Inbox', count: counts?.inbox ?? 0, description: 'Notes that did not match a branch yet', inbox: true, selected: selected === 'inbox', onDropNote: moveTo(null) },
      },
      ...bs.map((b) => ({
        id: String(b.id),
        type: 'branch',
        position: pos.get(b.id) ?? { x: 0, y: 0 },
        data: { label: b.name, count: b.note_count, description: b.description, selected: selected === b.id, onDropNote: moveTo(b.id) },
      })),
    ];
    const flowEdges: Edge[] = [
      ...bs.filter((b) => b.parent_id != null).map((b) => ({
        id: `t${b.id}`,
        source: String(b.parent_id),
        target: String(b.id),
        style: { stroke: gc.tree, strokeWidth: 2 },
      })),
      ...(edges ?? []).map((e) => ({
        id: `r${e.src_id}-${e.dst_id}`,
        source: String(e.src_id),
        target: String(e.dst_id),
        animated: true,
        style: { stroke: gc.related, strokeDasharray: '4 4', strokeWidth: Math.min(1 + e.weight * 0.5, 4), opacity: 0.6 },
        label: e.weight > 1 ? String(e.weight) : undefined,
      })),
    ];
    return { nodes, flowEdges };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branches, edges, counts, selected, theme]);

  return (
    <div className="flex h-full">
      <div className="relative flex-1">
        {branches && (<ReactFlow
          key={branches.length}
          nodes={nodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          forceColorMode={theme}
          fitView
          minZoom={0.2}
          nodesConnectable={false}
          onNodeClick={(_e, n) => setSelected(n.id === 'inbox' ? 'inbox' : Number(n.id))}
          onPaneClick={() => setSelected(null)}
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} color={gc.dots} bgColor="var(--color-bg)" />
          <Controls showInteractive={false} />
          <MiniMap pannable zoomable maskColor={gc.mask} nodeColor={gc.node} bgColor="var(--color-panel)" />
        </ReactFlow>)}
        <div className="absolute top-3 left-3 flex gap-2">
          <button className="btn-primary" onClick={() => { setCreating(true); setSelected(null); }}>+ Branch</button>
          <span className="chip self-center">Drag notes from the side panel onto a branch to move them</span>
        </div>
      </div>
      <aside className="w-[380px] shrink-0 overflow-auto border-l border-line bg-panel">
        {creating ? (
          <NewBranch parentId={null} onDone={() => setCreating(false)} />
        ) : selected === 'inbox' ? (
          <BranchNotes branchId={null} title="Inbox" />
        ) : selected != null && branches?.find((b) => b.id === selected) ? (
          <BranchPanel key={selected} branch={branches.find((b) => b.id === selected)!} onDeleted={() => setSelected(null)} />
        ) : (
          <div className="p-5 text-sm text-dim">
            <p className="mb-2 text-ink">Your knowledge graph</p>
            <p>Each branch has a description. New notes are matched against it (and against the notes already inside) using a local embedding model, so filing costs no credits.</p>
            <p className="mt-2">Solid lines are parent/child. Dashed lines link branches that notes often sit between.</p>
            <p className="mt-2">Click a branch to edit it or see its notes.</p>
          </div>
        )}
      </aside>
    </div>
  );
}

function NewBranch({ parentId, onDone }: { parentId: number | null; onDone: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [parent, setParent] = useState<number | null>(parentId);
  const toast = useToast();
  const run = useAction();
  return (
    <div className="space-y-3 p-5">
      <h3 className="font-semibold">New branch</h3>
      <input className="input" placeholder="Name, e.g. Game dev" value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      <textarea
        className="input h-24"
        placeholder="Describe what belongs here. This is what new notes are matched against, so be specific: topics, keywords, examples."
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="flex items-center gap-2 text-sm">
        <span className="text-dim">Parent</span>
        <BranchSelect value={parent} onChange={setParent} includeInbox={false} className="flex-1" />
        {parent != null && <button className="btn-ghost text-xs" onClick={() => setParent(null)}>top level</button>}
      </div>
      <div className="flex gap-2">
        <button
          className="btn-primary"
          disabled={!name.trim()}
          onClick={run(async () => {
            const r = await api.createBranch({ name, description, parentId: parent });
            toast(`Created ${r.branch.name}${r.moved ? `. ${r.moved} Inbox notes moved in.` : ''}`);
            onDone();
          })}
        >
          Create
        </button>
        <button className="btn" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

function BranchPanel({ branch, onDeleted }: { branch: Branch; onDeleted: () => void }) {
  const [name, setName] = useState(branch.name);
  const [description, setDescription] = useState(branch.description);
  const [adding, setAdding] = useState(false);
  const run = useAction();
  const toast = useToast();
  useEffect(() => {
    setName(branch.name);
    setDescription(branch.description);
  }, [branch.name, branch.description]);
  const dirty = name !== branch.name || description !== branch.description;

  if (adding) return <NewBranch parentId={branch.id} onDone={() => setAdding(false)} />;
  return (
    <div>
      <div className="space-y-2 border-b border-line p-5">
        <input className="input text-base font-semibold" value={name} onChange={(e) => setName(e.target.value)} />
        <textarea className="input h-20 text-sm" value={description} placeholder="What belongs here?" onChange={(e) => setDescription(e.target.value)} />
        <div className="flex items-center gap-2 text-sm">
          <span className="text-dim">Parent</span>
          <BranchSelect
            value={branch.parent_id}
            includeInbox={false}
            className="flex-1"
            onChange={run(async (p) => { await api.updateBranch(branch.id, { parentId: p }); })}
          />
          {branch.parent_id != null && (
            <button className="btn-ghost text-xs" onClick={run(async () => { await api.updateBranch(branch.id, { parentId: null }); })}>top level</button>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          {dirty && (
            <button className="btn-primary" onClick={run(async () => { await api.updateBranch(branch.id, { name, description }); toast('Branch updated'); })}>
              Save
            </button>
          )}
          <button className="btn" onClick={() => (location.hash = `branch/${branch.id}`)}>Open page →</button>
          <button className="btn" onClick={() => setAdding(true)}>+ Child branch</button>
          <div className="flex-1" />
          <button
            className="btn-ghost text-ink underline decoration-dotted"
            onClick={run(async () => {
              if (confirm(`Delete "${branch.name}"? Its notes go back to the Inbox and child branches move up.`)) {
                await api.deleteBranch(branch.id);
                onDeleted();
              }
            })}
          >
            Delete
          </button>
        </div>
      </div>
      <BranchNotes branchId={branch.id} title={`${branch.note_count} notes`} />
    </div>
  );
}

function BranchNotes({ branchId, title }: { branchId: number | null; title: string }) {
  const [notes] = useLive(() => api.listNotes(branchId === null ? { inbox: true, limit: 300 } : { branchId, limit: 300 }), [branchId]);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="p-3">
      <div className="px-2 pb-2 text-xs font-semibold tracking-wider text-dim uppercase">{title}</div>
      {notes?.length === 0 && <div className="px-2 text-sm text-dim">Empty.</div>}
      {notes?.map((n) => <NoteRow key={n.id} note={n} onOpen={setOpen} draggable />)}
      {open != null && <NoteModal id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
