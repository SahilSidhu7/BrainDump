import { useEffect, useState } from 'react';
import { api, SearchHit } from '../api';
import { Empty, NoteModal } from '../components';

export function Search() {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    if (!q.trim()) {
      setHits(null);
      return;
    }
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        setHits(await api.search(q, 25));
      } finally {
        setBusy(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div className="mx-auto max-w-4xl p-6">
      <input
        className="input mb-1 py-3 text-base"
        placeholder="Search by meaning, e.g. 'ideas about monetising side projects'"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
      />
      <div className="mb-4 h-4 text-xs text-dim">{busy ? 'Searching...' : hits ? `${hits.length} results · semantic + keyword` : ''}</div>
      {hits?.length === 0 && <Empty>No matches.</Empty>}
      <div className="space-y-1">
        {hits?.map((h) => (
          <button key={h.id} className="w-full rounded-md px-3 py-2 text-left hover:bg-panel" onClick={() => setOpen(h.id)}>
            <div className="flex items-center gap-2">
              <span className="flex-1 truncate font-medium">{h.title}</span>
              <span className="chip">{h.path}</span>
              <span className="w-10 text-right text-xs text-dim">{(h.score * 100).toFixed(0)}%</span>
            </div>
            <div className="truncate text-xs text-dim">{h.snippet}</div>
          </button>
        ))}
      </div>
      {open != null && <NoteModal id={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
