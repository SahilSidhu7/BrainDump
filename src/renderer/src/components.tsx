import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { api, ago, Branch, bridge, Note, Project, useLive } from './api';
import { linkifyPaths, protectPaths } from './pathLinks';
import { guessBranchName } from './branchName';

export { guessBranchName };

marked.setOptions({ gfm: true, breaks: true });

/**
 * Markdown with clickable file/folder paths. `baseDir` (e.g. the branch's folder) also makes
 * relative paths like PDFs/notes.pdf clickable.
 */
export function Markdown({ text, className = '', baseDir }: { text: string; className?: string; baseDir?: string | null }) {
  const html = useMemo(() => linkifyPaths(DOMPurify.sanitize(marked.parse(protectPaths(text || '')) as string), baseDir), [text, baseDir]);
  const toast = useToast();
  return (
    <div
      className={`md ${className}`}
      onClick={(e) => {
        const link = (e.target as HTMLElement).closest('a[data-path]') as HTMLAnchorElement | null;
        if (!link) return;
        e.preventDefault();
        e.stopPropagation();
        void openFolderOrFile(link.dataset.path!, toast);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** Opens a file or folder with Windows; says so when it isn't there. */
export async function openFolderOrFile(p: string, toast: (m: ReactNode, tone?: 'ok' | 'err') => void) {
  const err = (await bridge.sys('openPath', p)) as string;
  if (err) toast(`Couldn't open ${p}: ${err}`, 'err');
}

// ---------- toasts ----------

type ToastItem = { id: number; body: ReactNode; tone?: 'ok' | 'err' };
const ToastCtx = createContext<(body: ReactNode, tone?: 'ok' | 'err') => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastHost({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const push = (body: ReactNode, tone: 'ok' | 'err' = 'ok') => {
    const id = Math.random();
    setItems((x) => [...x, { id, body, tone }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), tone === 'err' ? 7000 : 6000);
  };
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-96 flex-col gap-2">
        {items.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto rounded-sm border px-4 py-3 text-sm shadow-[3px_3px_0_var(--hard-shadow)] ${
              t.tone === 'err' ? 'border-2 border-ink bg-panel font-medium' : 'border-ink/60 bg-panel'
            }`}
          >
            {t.body}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/** Wrap an async UI action so errors become toasts instead of silent failures. */
export function useAction() {
  const toast = useToast();
  return <A extends unknown[]>(fn: (...a: A) => Promise<unknown>) =>
    async (...a: A) => {
      try {
        await fn(...a);
      } catch (e) {
        toast((e as Error).message, 'err');
      }
    };
}

// ---------- modal ----------

export function Modal({ onClose, children, wide }: { onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/25 p-10 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        className={`card max-h-full w-full overflow-auto p-5 shadow-2xl ${wide ? 'max-w-4xl' : 'max-w-2xl'}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

// ---------- branch picker ----------

export function useBranches() {
  return useLive(() => api.listBranches(), [])[0] ?? [];
}

export function branchLabel(branches: Branch[], id: number | null): string {
  const parts: string[] = [];
  let cur = id;
  for (let i = 0; cur != null && i < 30; i++) {
    const b = branches.find((x) => x.id === cur);
    if (!b) break;
    parts.unshift(b.name);
    cur = b.parent_id;
  }
  return parts.join(' / ') || 'Inbox';
}

export function BranchSelect({
  value,
  onChange,
  includeInbox = true,
  className = '',
  onNew,
  emptyLabel,
}: {
  value: number | null;
  onChange: (id: number | null) => void;
  includeInbox?: boolean;
  className?: string;
  /** Overrides the label of the "no branch" option. */
  emptyLabel?: string;
  /** When set, the list ends with "+ New branch..." which calls this instead of changing the value. */
  onNew?: () => void;
}) {
  const branches = useBranches();
  const sorted = [...branches].sort((a, b) => branchLabel(branches, a.id).localeCompare(branchLabel(branches, b.id)));
  return (
    <select
      className={`input w-auto py-1 ${className}`}
      value={value ?? ''}
      onChange={(e) => {
        if (e.target.value === 'new') return onNew?.();
        onChange(e.target.value === '' ? null : Number(e.target.value));
      }}
    >
      <option value="">{emptyLabel ?? (includeInbox ? 'Inbox' : '(top level)')}</option>
      {sorted.map((b) => (
        <option key={b.id} value={b.id}>
          {branchLabel(branches, b.id)}
        </option>
      ))}
      {onNew && <option value="new">+ New branch...</option>}
    </select>
  );
}

// ---------- new branch from a note ----------

type NoteRef = { id: number; title: string; onCreated?: (branchPath: string) => void };
const NEW_BRANCH_EVENT = 'bd:new-branch';

/** Opens the "new branch from this note" dialog from anywhere (e.g. a toast that is about to disappear). */
export function openNewBranch(note: NoteRef) {
  window.dispatchEvent(new CustomEvent<NoteRef>(NEW_BRANCH_EVENT, { detail: note }));
}

/** Mount once per window. Shows the dialog whenever openNewBranch() is called. */
export function NewBranchHost() {
  const [note, setNote] = useState<NoteRef | null>(null);
  useEffect(() => {
    const h = (e: Event) => setNote((e as CustomEvent<NoteRef>).detail);
    window.addEventListener(NEW_BRANCH_EVENT, h);
    return () => window.removeEventListener(NEW_BRANCH_EVENT, h);
  }, []);
  if (!note) return null;
  return <NewBranchFromNote key={note.id} note={note} onClose={() => setNote(null)} />;
}

function NewBranchFromNote({ note, onClose }: { note: NoteRef; onClose: () => void }) {
  const [name, setName] = useState(() => guessBranchName(note.title));
  const [description, setDescription] = useState(note.title);
  const [parent, setParent] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const create = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const r = await api.createBranch({ name: name.trim(), description: description.trim(), parentId: parent });
      await api.moveNote(note.id, r.branch.id);
      note.onCreated?.(r.branch.name);
      const others = Math.max(0, r.moved - 1);
      toast(
        <span>
          Created <b>{r.branch.name}</b> and filed this note{others ? `, plus ${others} similar Inbox note${others > 1 ? 's' : ''}` : ''}.
        </span>,
      );
      onClose();
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return (
    <Modal onClose={onClose}>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void create();
        }}
      >
        <div>
          <h3 className="serif text-lg font-semibold">New branch for this note</h3>
          <p className="truncate text-sm text-dim">“{note.title}”</p>
        </div>
        <label className="block space-y-1">
          <span className="text-xs font-semibold tracking-wider text-dim uppercase">Name</span>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus onFocus={(e) => e.target.select()} />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-semibold tracking-wider text-dim uppercase">What belongs here</span>
          <textarea className="input h-20 text-sm" value={description} onChange={(e) => setDescription(e.target.value)} />
          <span className="text-xs text-dim">New notes are matched against this, so add a few keywords or examples.</span>
        </label>
        <div className="flex items-center gap-2 text-sm">
          <span className="text-dim">Inside</span>
          <BranchSelect value={parent} onChange={setParent} includeInbox={false} className="flex-1" />
        </div>
        <div className="flex gap-2 pt-1">
          <button type="submit" className="btn-primary" disabled={!name.trim() || busy}>
            {busy ? 'Creating...' : 'Create and file note'}
          </button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </form>
    </Modal>
  );
}

export function ProjectSelect({
  value,
  onChange,
  emptyLabel = 'No project',
  className = '',
}: {
  value: number | null;
  onChange: (id: number | null) => void;
  emptyLabel?: string;
  className?: string;
}) {
  const [projects] = useLive(() => api.listProjects(), []);
  return (
    <select className={`input w-auto py-1 ${className}`} value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">{emptyLabel}</option>
      {(projects ?? []).map((p: Project) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

// ---------- note view / edit ----------

export function NoteModal({ id, onClose }: { id: number; onClose: () => void }) {
  const [note] = useLive(() => api.getNote(id), [id]);
  const branches = useBranches();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const run = useAction();
  if (!note) return null;
  return (
    <Modal onClose={onClose}>
      <div className="mb-3 flex items-center gap-2">
        <h2 className="flex-1 text-lg font-semibold">{note.title}</h2>
        <span className="chip">{note.kind}</span>
        <span className="text-xs text-dim">{ago(note.created_at)}</span>
      </div>
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-dim">Branch</span>
        <BranchSelect value={note.branch_id} onChange={run((b) => api.moveNote(note.id, b))} />
        <span className="ml-3 text-dim">Project</span>
        <ProjectSelect value={note.project_id} onChange={run((p) => api.linkNote(note.id, p))} />
      </div>
      {editing ? (
        <textarea className="input ruled serif min-h-64 text-[15px]" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
      ) : (
        <Markdown text={note.body} className="min-h-24" baseDir={branches.find((b) => b.id === note.branch_id)?.path} />
      )}
      <div className="mt-4 flex gap-2">
        {editing ? (
          <>
            <button className="btn-primary" onClick={run(async () => { await api.updateNote(note.id, { text: draft }); setEditing(false); })}>
              Save
            </button>
            <button className="btn" onClick={() => setEditing(false)}>Cancel</button>
          </>
        ) : (
          <button className="btn" onClick={() => { setDraft(note.body); setEditing(true); }}>Edit</button>
        )}
        <div className="flex-1" />
        <button
          className="btn-ghost text-ink underline decoration-dotted"
          onClick={run(async () => {
            if (confirm('Delete this note?')) {
              await api.deleteNote(note.id);
              onClose();
            }
          })}
        >
          Delete
        </button>
      </div>
    </Modal>
  );
}

export function NoteRow({ note, path, onOpen, draggable }: { note: Pick<Note, 'id' | 'title' | 'body' | 'kind' | 'created_at'>; path?: string; onOpen: (id: number) => void; draggable?: boolean }) {
  return (
    <button
      className="group w-full border-b border-dashed border-line px-3 py-2.5 text-left hover:bg-panel"
      onClick={() => onOpen(note.id)}
      draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData('text/note-id', String(note.id))}
    >
      <div className="flex items-center gap-2">
        <span className="serif flex-1 truncate text-[15px] font-semibold">{note.title}</span>
        {note.kind !== 'note' && <span className="chip">{note.kind}</span>}
        {path && <span className="chip max-w-48 truncate">{path}</span>}
        <span className="text-xs text-dim">{ago(note.created_at)}</span>
      </div>
      {note.body !== note.title && <div className="mt-0.5 truncate text-xs text-dim">{note.body.replace(/\s+/g, ' ')}</div>}
    </button>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-sm border border-dashed border-ink/30 p-8 text-center text-dim italic serif">{children}</div>;
}
