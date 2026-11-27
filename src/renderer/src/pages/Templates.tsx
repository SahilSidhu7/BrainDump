import { useEffect, useState } from 'react';
import { api, Template, useLive } from '../api';
import { useAction, useToast } from '../components';

type Slot = { slot: string; title: string; starter: string };

export function Templates() {
  const [templates] = useLive(() => api.listTemplates(), []);
  const [sel, setSel] = useState<number | 'new' | null>(null);
  useEffect(() => {
    if (sel == null && templates?.length) setSel(templates[0].id);
  }, [templates, sel]);
  const current = templates?.find((t) => t.id === sel);

  return (
    <div className="flex h-full">
      <aside className="w-64 shrink-0 border-r border-line p-3">
        <div className="mb-2 flex items-center px-2">
          <h2 className="flex-1 font-semibold">Templates</h2>
          <button className="btn-ghost text-xs" onClick={() => setSel('new')}>+ New</button>
        </div>
        {templates?.map((t) => (
          <button
            key={t.id}
            className={`block w-full rounded px-3 py-2 text-left ${sel === t.id ? 'bg-panel2 text-ink' : 'text-dim hover:bg-panel'}`}
            onClick={() => setSel(t.id)}
          >
            <div className="font-medium">{t.name}</div>
            <div className="truncate text-xs">{t.slots.map((s) => s.title).join(' · ')}</div>
          </button>
        ))}
      </aside>
      <div className="min-w-0 flex-1 overflow-auto p-6">
        {sel === 'new' ? (
          <Editor key="new" onSaved={(t) => setSel(t.id)} />
        ) : current ? (
          <Editor key={current.id} template={current} onSaved={() => {}} onDeleted={() => setSel(null)} />
        ) : null}
      </div>
    </div>
  );
}

function Editor({ template, onSaved, onDeleted }: { template?: Template; onSaved: (t: Template) => void; onDeleted?: () => void }) {
  const [name, setName] = useState(template?.name ?? '');
  const [slots, setSlots] = useState<Slot[]>(template?.slots ?? [{ slot: '', title: 'Idea (raw)', starter: '' }]);
  const run = useAction();
  const toast = useToast();
  const set = (i: number, p: Partial<Slot>) => setSlots((s) => s.map((x, j) => (j === i ? { ...x, ...p } : x)));
  const move = (i: number, d: number) =>
    setSlots((s) => {
      const n = [...s];
      const j = i + d;
      if (j < 0 || j >= n.length) return s;
      [n[i], n[j]] = [n[j], n[i]];
      return n;
    });

  return (
    <div className="max-w-3xl space-y-4">
      <input className="input text-lg font-semibold" placeholder="Template name, e.g. Side project" value={name} onChange={(e) => setName(e.target.value)} />
      <p className="text-sm text-dim">
        Each file becomes a tab on every project made from this template. Claude can fill them in ("write the plan for X"). Starter text is pre-filled on new projects.
      </p>
      {slots.map((s, i) => (
        <div key={i} className="card space-y-2 p-3">
          <div className="flex items-center gap-2">
            <input className="input font-medium" placeholder="File title" value={s.title} onChange={(e) => set(i, { title: e.target.value, slot: template ? s.slot : '' })} />
            <button className="btn-ghost" onClick={() => move(i, -1)} title="Move up">↑</button>
            <button className="btn-ghost" onClick={() => move(i, 1)} title="Move down">↓</button>
            <button className="btn-ghost text-ink underline decoration-dotted" onClick={() => setSlots((x) => x.filter((_, j) => j !== i))} title="Remove">✕</button>
          </div>
          <textarea
            className="input h-20 font-mono text-xs"
            placeholder="Starter markdown (optional), e.g. ## Goals\n\n## Milestones"
            value={s.starter}
            onChange={(e) => set(i, { starter: e.target.value })}
          />
          {s.slot && <div className="text-xs text-dim">id: {s.slot}</div>}
        </div>
      ))}
      <div className="flex gap-2">
        <button className="btn" onClick={() => setSlots((s) => [...s, { slot: '', title: '', starter: '' }])}>+ File</button>
        <div className="flex-1" />
        {template && onDeleted && template.name !== 'Project' && (
          <button
            className="btn-ghost text-ink underline decoration-dotted"
            onClick={run(async () => {
              if (confirm(`Delete template "${template.name}"? Existing projects keep their files.`)) {
                await api.deleteTemplate(template.id);
                onDeleted();
              }
            })}
          >
            Delete
          </button>
        )}
        <button
          className="btn-primary"
          disabled={!name.trim()}
          onClick={run(async () => {
            if (template && name.trim() !== template.name) await api.renameTemplate(template.id, name);
            const t = await api.saveTemplate(name, slots);
            toast(`Saved template ${t.name}`);
            onSaved(t);
          })}
        >
          Save template
        </button>
      </div>
    </div>
  );
}
