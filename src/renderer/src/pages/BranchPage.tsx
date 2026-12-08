import { useEffect, useMemo, useRef, useState } from 'react';
import { ago, api, bridge, Note, useLive } from '../api';
import { branchLabel, BranchSelect, Markdown, NoteModal, openFolderOrFile, useAction, useBranches, useToast } from '../components';
import { findPaths } from '../pathLinks';
import { NewBranchDialog } from './Branches';

/** One branch as a page, like a project: description, folder, sub-branches, a note composer and its notes to read. */
export function BranchPage({ id, go }: { id: number; go: (r: string) => void }) {
  const branches = useBranches();
  const branch = branches.find((b) => b.id === id);
  const [notes] = useLive(() => api.listNotes({ branchId: id, limit: 500 }), [id]);
  const [projects] = useLive(() => api.listProjects(), []);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [openNote, setOpenNote] = useState<number | null>(null);
  const [addingChild, setAddingChild] = useState(false);
  const run = useAction();
  const toast = useToast();

  useEffect(() => {
    setName(branch?.name ?? '');
    setDescription(branch?.description ?? '');
  }, [branch?.name, branch?.description]);

  // A folder mentioned in this branch's notes, offered when the branch has none yet.
  const suggestedFolder = useMemo(() => {
    if (branch?.path) return null;
    for (const n of notes ?? []) {
      const hit = findPaths(`${n.title}\n${n.body}`).find((h) => !/\.[a-z0-9]{1,5}$/i.test(h.path));
      if (hit) return hit.path;
    }
    return null;
  }, [notes, branch?.path]);

  if (!branch) return <div className="p-6 text-dim">{branches.length ? 'This branch no longer exists.' : 'Loading...'}</div>;
  const children = branches.filter((b) => b.parent_id === id);
  const pname = (pid: number | null) => projects?.find((p) => p.id === pid)?.name;

  const pickFolder = run(async () => {
    const picked = (await bridge.sys('pickFolder')) as string[];
    if (picked?.[0]) await api.updateBranch(id, { path: picked[0] });
  });

  return (
    <div className="mx-auto grid max-w-7xl grid-cols-[1fr_320px] gap-6 p-6">
      <div className="min-w-0 space-y-3">
        <button className="btn-ghost -ml-2 text-xs" onClick={() => go('branches')}>← Branches</button>
        {branch.parent_id != null && (
          <div className="text-xs text-dim">
            <button className="hover:underline" onClick={() => go(`branch/${branch.parent_id}`)}>{branchLabel(branches, branch.parent_id)}</button> /
          </div>
        )}
        <div className="flex items-center gap-3">
          <input
            className="serif min-w-0 flex-1 border-0 bg-transparent text-2xl font-semibold outline-none focus:underline focus:decoration-dotted"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={run(async () => { if (name.trim() && name !== branch.name) await api.updateBranch(id, { name }); })}
            onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          />
          <span className="chip">{branch.note_count} {branch.note_count === 1 ? 'note' : 'notes'}</span>
        </div>
        <textarea
          className="input h-16 text-sm"
          placeholder="What belongs here? New notes are matched against this description."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onBlur={run(async () => { if (description !== branch.description) await api.updateBranch(id, { description }); })}
        />

        <div className="flex flex-wrap items-center gap-2 text-sm">
          {branch.path ? (
            <>
              <button className="chip hover:text-ink" title="Open this folder" onClick={() => void openFolderOrFile(branch.path!, toast)}>
                📁 {branch.path}
              </button>
              <button className="btn-primary px-2 py-1 text-xs" onClick={() => void openFolderOrFile(branch.path!, toast)}>Open folder</button>
              <button className="btn-ghost text-xs" onClick={pickFolder}>Change</button>
              <button className="btn-ghost text-xs" onClick={run(async () => { await api.updateBranch(id, { path: null }); })}>Remove</button>
            </>
          ) : (
            <>
              <button className="btn py-1 text-xs" onClick={pickFolder}>📁 Link a folder</button>
              {suggestedFolder && (
                <button
                  className="btn py-1 text-xs"
                  title="Found in this branch's notes"
                  onClick={run(async () => { await api.updateBranch(id, { path: suggestedFolder }); })}
                >
                  Use {suggestedFolder}
                </button>
              )}
            </>
          )}
        </div>

        <Composer branchId={id} branchName={branch.name} />

        <h3 className="pt-2 text-xs font-semibold tracking-wider text-dim uppercase">Notes</h3>
        {notes?.length === 0 && <div className="text-sm text-dim">Nothing here yet. Write the first note above.</div>}
        <div className="space-y-3">
          {notes?.map((n) => (
            <NoteCard key={n.id} note={n} baseDir={branch.path} project={pname(n.project_id)} onOpen={() => setOpenNote(n.id)} />
          ))}
        </div>
      </div>

      <aside className="space-y-4">
        <div className="card p-4">
          <div className="mb-2 flex items-center">
            <h3 className="flex-1 text-xs font-semibold tracking-wider text-dim uppercase">Sub-branches</h3>
            <button className="btn-ghost text-xs" onClick={() => setAddingChild(true)}>+ Add</button>
          </div>
          {children.length === 0 && <div className="text-sm text-dim">None.</div>}
          {children.map((c) => (
            <button key={c.id} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-panel2" onClick={() => go(`branch/${c.id}`)}>
              <span className="flex-1 truncate">{c.name}</span>
              <span className="text-xs text-dim">{c.note_count}</span>
            </button>
          ))}
        </div>
        <div className="card space-y-2 p-4 text-sm">
          <div className="flex items-center gap-2">
            <span className="w-12 text-dim">Inside</span>
            <BranchSelect
              value={branch.parent_id}
              includeInbox={false}
              className="flex-1"
              onChange={run(async (p) => { await api.updateBranch(id, { parentId: p }); })}
            />
          </div>
          <div className="text-xs text-dim">Created {ago(branch.created_at)}</div>
        </div>
        <button
          className="btn-ghost text-xs text-ink underline decoration-dotted"
          onClick={run(async () => {
            if (confirm(`Delete "${branch.name}"? Its notes go back to the Inbox and sub-branches move up.`)) {
              await api.deleteBranch(id);
              toast('Branch deleted');
              go('branches');
            }
          })}
        >
          Delete branch
        </button>
      </aside>

      {openNote != null && <NoteModal id={openNote} onClose={() => setOpenNote(null)} />}
      {addingChild && <NewBranchDialog parentId={id} onClose={() => setAddingChild(false)} onCreated={(cid) => go(`branch/${cid}`)} />}
    </div>
  );
}

/** Write straight into this branch: Enter saves, Shift+Enter adds a line. */
function Composer({ branchId, branchName }: { branchId: number; branchName: string }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const ref = useRef<HTMLTextAreaElement>(null);
  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      await api.addNote({ text, branchId });
      setText('');
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
      ref.current?.focus();
    }
  };
  return (
    <div className="card p-3">
      <textarea
        ref={ref}
        className="input ruled serif h-24 resize-y border-0 text-[16px] focus:border-0"
        placeholder={`Write a note in ${branchName}... (Enter to save, Shift+Enter for a new line)`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void save();
          }
        }}
      />
      <div className="flex items-center gap-2 border-t border-line pt-2">
        <span className="flex-1 text-xs text-dim">{busy ? 'Saving...' : `Saved straight into ${branchName}. Paths like C:\\Folder become clickable.`}</span>
        <button className="btn-primary" disabled={busy || !text.trim()} onClick={() => void save()}>Save</button>
      </div>
    </div>
  );
}

/** A note shown in full so the branch reads like a page; long ones fold. */
function NoteCard({ note, baseDir, project, onOpen }: { note: Note; baseDir: string | null; project?: string; onOpen: () => void }) {
  // The title is normally the note's first line; show it as the heading and the rest as the body.
  const lines = note.body.trim().split(/\r?\n/);
  const first = lines[0].replace(/^#+\s*/, '').trim();
  const t = note.title.trim();
  const titleIsFirstLine = first === t || (t.endsWith('...') && first.startsWith(t.slice(0, -3)));
  const rest = titleIsFirstLine ? lines.slice(1).join('\n').trim() : note.body;
  const long = rest.length > 700 || rest.split('\n').length > 14;
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="card p-4">
      <div className="mb-1 flex items-center gap-2">
        <h4 className="serif min-w-0 flex-1 text-[17px] font-semibold">
          <Markdown text={titleIsFirstLine ? first : t} baseDir={baseDir} className="inline [&_p]:my-0 [&_p]:inline" />
        </h4>
        {note.kind !== 'note' && <span className="chip">{note.kind}</span>}
        {project && <span className="chip">▦ {project}</span>}
        <span className="text-xs text-dim">{ago(note.created_at)}</span>
        <button className="btn-ghost text-xs" onClick={onOpen}>Edit</button>
      </div>
      {rest && (
        <div className={long && !expanded ? 'relative max-h-72 overflow-hidden' : ''}>
          <Markdown text={rest} baseDir={baseDir} />
          {long && !expanded && <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-panel to-transparent" />}
        </div>
      )}
      {long && (
        <button className="btn-ghost mt-1 text-xs" onClick={() => setExpanded(!expanded)}>{expanded ? 'Show less' : 'Show more'}</button>
      )}
    </div>
  );
}
