import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { api, ago, Branch, Note, Project, useLive } from './api';

marked.setOptions({ gfm: true, breaks: true });

export function Markdown({ text, className = '' }: { text: string; className?: string }) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text || '') as string), [text]);
  return <div className={`md ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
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
            className={`pointer-events-auto rounded-lg border px-4 py-3 text-sm shadow-xl ${
              t.tone === 'err' ? 'border-red-500/50 bg-[#2a1215]' : 'border-line bg-panel2'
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
    <div className="fixed inset-0 z-40 flex items-start justify-center bg-black/60 p-10" onMouseDown={onClose}>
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
}: {
  value: number | null;
  onChange: (id: number | null) => void;
  includeInbox?: boolean;
  className?: string;
}) {
  const branches = useBranches();
  const sorted = [...branches].sort((a, b) => branchLabel(branches, a.id).localeCompare(branchLabel(branches, b.id)));
  return (
    <select
      className={`input w-auto py-1 ${className}`}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
    >
      <option value="">{includeInbox ? 'Inbox' : '(top level)'}</option>
      {sorted.map((b) => (
        <option key={b.id} value={b.id}>
          {branchLabel(branches, b.id)}
        </option>
      ))}
    </select>
  );
}

export function ProjectSelect({ value, onChange }: { value: number | null; onChange: (id: number | null) => void }) {
  const [projects] = useLive(() => api.listProjects(), []);
  return (
    <select className="input w-auto py-1" value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">No project</option>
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
        <textarea className="input min-h-64 font-mono" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus />
      ) : (
        <Markdown text={note.body} className="min-h-24" />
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
          className="btn-ghost text-red-400"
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
      className="group w-full rounded-md border border-transparent px-3 py-2 text-left hover:border-line hover:bg-panel2"
      onClick={() => onOpen(note.id)}
      draggable={draggable}
      onDragStart={(e) => e.dataTransfer.setData('text/note-id', String(note.id))}
    >
      <div className="flex items-center gap-2">
        <span className="flex-1 truncate font-medium">{note.title}</span>
        {note.kind !== 'note' && <span className="chip">{note.kind}</span>}
        {path && <span className="chip max-w-48 truncate">{path}</span>}
        <span className="text-xs text-dim">{ago(note.created_at)}</span>
      </div>
      {note.body !== note.title && <div className="mt-0.5 truncate text-xs text-dim">{note.body.replace(/\s+/g, ' ')}</div>}
    </button>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-line p-8 text-center text-dim">{children}</div>;
}
