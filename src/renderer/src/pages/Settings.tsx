import { useEffect, useState } from 'react';
import { api, bridge, Candidate, useLive, useUpdate } from '../api';
import { useAction, useToast } from '../components';

type Link = 'connected' | 'outdated' | 'missing';
type Links = { desktop: Link; code: Link };
type McpInfo = {
  command: string;
  args: string[];
  serverExists: boolean;
  dbPath: string;
  dataDir: string;
  claudeCode: string;
  claudePrompt: string;
  links: Links;
  cli: string | null;
  desktopConfig: string;
  desktopJson: string;
};

export function Settings() {
  const [settings] = useLive(() => api.settings(), []);
  const [info, setInfo] = useState<McpInfo | null>(null);
  const run = useAction();
  const toast = useToast();
  useEffect(() => {
    bridge.sys('mcpInfo').then((i) => setInfo(i as McpInfo));
  }, []);
  if (!settings) return null;
  const roots: string[] = JSON.parse(settings.scanRoots || '[]');

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      <h1 className="text-xl font-semibold">Settings</h1>

      <ConnectClaude info={info} onChange={(links) => setInfo((i) => (i ? { ...i, links } : i))} />

      <UpdatesSection />

      <ScanSection roots={roots} />

      <section className="card space-y-4 p-5">
        <h2 className="font-semibold">Auto-filing</h2>
        <Threshold
          k="autoThreshold"
          label="File into a branch when similarity is at least"
          hint="Lower files more aggressively; higher sends more to the Inbox."
          value={settings.autoThreshold}
        />
        <Threshold k="clusterThreshold" label="Inbox notes count as one cluster above" hint="Used to suggest new branches." value={settings.clusterThreshold} />
        <label className="flex items-center gap-3 text-sm">
          <span className="w-80">Suggest a branch once a cluster has</span>
          <input
            type="number"
            min={2}
            max={10}
            className="input w-20"
            defaultValue={settings.clusterMin}
            onBlur={run(async (e: React.FocusEvent<HTMLInputElement>) => { await api.setSetting('clusterMin', e.target.value); })}
          />
          <span className="text-dim">notes</span>
        </label>
      </section>

      <section className="card space-y-1 p-5 text-sm">
        <h2 className="mb-2 font-semibold">Data</h2>
        <div className="text-dim">Everything is stored locally in one SQLite file. The embedding model also runs locally, with no API calls.</div>
        <div className="flex items-center gap-2">
          <code className="text-xs">{info?.dbPath}</code>
          <button className="btn-ghost text-xs" onClick={() => info && bridge.sys('openPath', info.dataDir)}>Open folder</button>
        </div>
      </section>
    </div>
  );
}

function LinkChip({ link }: { link?: Link }) {
  if (!link) return null;
  const label = link === 'connected' ? '✓ Connected' : link === 'outdated' ? 'Needs update' : 'Not added';
  return (
    <span className={`chip ${link === 'connected' ? 'border-ink/60 text-ink' : ''}`} title={link === 'outdated' ? 'An older BrainDump entry is there; adding again fixes it.' : undefined}>
      {label}
    </span>
  );
}

function ConnectClaude({ info, onChange }: { info: McpInfo | null; onChange: (l: Links) => void }) {
  const run = useAction();
  const toast = useToast();
  const [busy, setBusy] = useState<'desktop' | 'code' | null>(null);
  const copy = (text: string, what: string) => bridge.sys('copy', text).then(() => toast(`${what} copied`));
  return (
    <section className="card space-y-4 p-5">
      <div>
        <h2 className="font-semibold">Connect Claude</h2>
        <p className="text-sm text-dim">
          Let Claude save notes, search them and keep your projects up to date. BrainDump does not need to be open for this to work.
        </p>
      </div>
      {info && !info.serverExists && (
        <div className="rounded border border-ink/40 bg-panel2 p-2 text-sm text-ink">
          MCP server not built yet. Run <code>npm run build</code> first.
        </div>
      )}

      <div className="rounded border border-line p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 font-medium">Claude Desktop <LinkChip link={info?.links.desktop} /></div>
            <div className="text-xs text-dim">One click. Then quit and reopen Claude Desktop.</div>
          </div>
          <button
            className="btn-primary"
            disabled={busy != null}
            onClick={run(async () => {
              setBusy('desktop');
              try {
                const r = (await bridge.sys('registerClaudeDesktop')) as { links: Links };
                onChange(r.links);
                toast('Added to Claude Desktop. Quit and reopen Claude Desktop to load it.');
              } finally {
                setBusy(null);
              }
            })}
          >
            {info?.links.desktop === 'connected' ? 'Add again' : 'Add to Claude Desktop'}
          </button>
        </div>
      </div>

      <div className="space-y-3 rounded border border-line p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 font-medium">Claude Code <LinkChip link={info?.links.code} /></div>
            <div className="text-xs text-dim">
              {info?.cli ? 'One click, or paste the line below into Claude Code.' : 'Paste the line below into Claude Code (terminal, desktop app or IDE). Claude sets it up for you.'}
            </div>
          </div>
          {info?.cli && (
            <button
              className="btn-primary"
              disabled={busy != null}
              onClick={run(async () => {
                setBusy('code');
                try {
                  const links = (await bridge.sys('registerClaudeCode')) as Links;
                  onChange(links);
                  toast(links.code === 'connected' ? 'Connected to Claude Code. Start a new Claude Code session to use it.' : 'Claude Code did not pick it up. Try pasting the line below instead.');
                } finally {
                  setBusy(null);
                }
              })}
            >
              {busy === 'code' ? 'Connecting...' : info?.links.code === 'connected' ? 'Add again' : 'Add to Claude Code'}
            </button>
          )}
        </div>
        <div>
          <div className="mb-1 text-xs font-semibold tracking-wider text-dim uppercase">Paste into Claude Code</div>
          <div className="flex gap-2">
            <code className="input block font-mono text-xs break-all whitespace-pre-wrap select-all">{info?.claudePrompt}</code>
            <button className="btn shrink-0" onClick={() => info && copy(info.claudePrompt, 'Line')}>Copy</button>
          </div>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer text-dim">Prefer a terminal command, or setting it up by hand?</summary>
          <div className="mt-2 space-y-2">
            <div className="flex gap-2">
              <code className="input block overflow-x-auto font-mono text-xs whitespace-nowrap">{info?.claudeCode}</code>
              <button className="btn shrink-0" onClick={() => info && copy(info.claudeCode, 'Command')}>Copy</button>
            </div>
            <div className="text-xs text-dim">Claude Desktop config ({info?.desktopConfig}):</div>
            <pre className="input font-mono text-xs">{info?.desktopJson}</pre>
          </div>
        </details>
      </div>

      <p className="text-xs text-dim">
        Then try: "add this idea to BrainDump", "what's the status of my projects?", "mark X as paused, I'm blocked on Y", "write the tech stack for X from this repo", or the <b>project_checkin</b> prompt.
      </p>
    </section>
  );
}

function Threshold({ k, label, hint, value }: { k: string; label: string; hint: string; value: string }) {
  const [v, setV] = useState(Number(value));
  const run = useAction();
  return (
    <div className="text-sm">
      <label className="flex items-center gap-3">
        <span className="w-80">{label}</span>
        <input
          type="range"
          min={0.3}
          max={0.85}
          step={0.01}
          value={v}
          onChange={(e) => setV(Number(e.target.value))}
          onMouseUp={run(async () => { await api.setSetting(k, String(v)); })}
          className="flex-1 accent-black"
        />
        <span className="w-12 text-right font-mono">{v.toFixed(2)}</span>
      </label>
      <div className="ml-80 pl-3 text-xs text-dim">{hint}</div>
    </div>
  );
}

function ScanSection({ roots }: { roots: string[] }) {
  const [found, setFound] = useState<Candidate[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const run = useAction();
  const toast = useToast();
  const saveRoots = (r: string[]) => api.setSetting('scanRoots', JSON.stringify([...new Set(r)]));

  return (
    <section className="card space-y-3 p-5">
      <h2 className="font-semibold">Projects on this laptop</h2>
      <p className="text-sm text-dim">
        Pick folders where you keep code. BrainDump finds git repos and projects (package.json, pyproject, Cargo, go.mod, ...) and imports the README and tech stack. Claude can also do this: "scan my laptop and add my projects".
      </p>
      <div className="flex flex-wrap gap-2">
        {roots.map((r) => (
          <span key={r} className="chip gap-1 text-ink">
            {r}
            <button className="text-dim hover:text-ink" onClick={run(async () => { await saveRoots(roots.filter((x) => x !== r)); })}>✕</button>
          </span>
        ))}
        <button
          className="btn py-1 text-xs"
          onClick={run(async () => {
            const p = (await bridge.sys('pickFolder')) as string[];
            if (p.length) await saveRoots([...roots, ...p]);
          })}
        >
          + Add folder
        </button>
      </div>
      <button
        className="btn-primary"
        disabled={!roots.length || busy}
        onClick={run(async () => {
          setBusy(true);
          try {
            const c = await api.scanFolders(roots, 4);
            setFound(c);
            setPicked(new Set(c.filter((x) => !x.imported).map((x) => x.path)));
          } finally {
            setBusy(false);
          }
        })}
      >
        {busy ? 'Scanning...' : 'Scan'}
      </button>
      {found && (
        <div className="space-y-1">
          {found.length === 0 && <div className="text-sm text-dim">No projects found.</div>}
          {found.map((c) => (
            <label key={c.path} className="flex items-start gap-3 rounded px-2 py-1.5 hover:bg-panel2">
              <input
                type="checkbox"
                className="mt-1"
                checked={picked.has(c.path)}
                onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(c.path); else n.delete(c.path); return n; })}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-medium">{c.name}</span>
                  {c.imported && <span className="chip border-ink text-ink">imported</span>}
                  {c.stack.slice(0, 5).map((s) => <span key={s} className="chip">{s}</span>)}
                  <span className="flex-1" />
                  <span className="text-xs text-dim">{c.lastCommit ?? ''}</span>
                </div>
                <div className="truncate text-xs text-dim">{c.path}{c.readme && ` · ${c.readme}`}</div>
              </div>
            </label>
          ))}
          {found.length > 0 && (
            <button
              className="btn-primary mt-2"
              disabled={!picked.size}
              onClick={run(async () => {
                for (const p of picked) await api.importProject(p);
                toast(`Imported ${picked.size} projects`);
                setFound(await api.scanFolders(roots, 4));
                setPicked(new Set());
              })}
            >
              Import {picked.size} selected
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function UpdatesSection() {
  const u = useUpdate();
  const [feed, setFeed] = useState<string | null>(null);
  const run = useAction();
  if (!u) return null;
  const busy = u.phase === 'checking' || u.phase === 'downloading';
  const status = (() => {
    switch (u.phase) {
      case 'checking': return 'Checking...';
      case 'none': return 'You have the latest version.';
      case 'available': return u.skipped ? `Version ${u.version} is available (you skipped it).` : `Version ${u.version} is available.`;
      case 'downloading': return `Downloading ${u.version}... ${u.percent ?? 0}%`;
      case 'downloaded': return `Version ${u.version} is downloaded. Restart to install it.`;
      case 'error': return `Update check failed: ${u.message}`;
      case 'disabled': return u.message ?? '';
      default: return u.lastChecked ? '' : 'Not checked yet.';
    }
  })();
  const feedValue = feed ?? u.feed;

  return (
    <section className="card space-y-3 p-5">
      <div className="flex items-baseline gap-3">
        <h2 className="font-semibold">Updates</h2>
        <span className="text-sm text-dim">You have version <span className="font-mono text-ink">{u.current}</span></span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button className="btn" disabled={busy} onClick={run(async () => { await bridge.sys('updateCheck'); })}>
          Check for updates
        </button>
        {u.phase === 'available' && (
          <>
            <button className="btn-primary" onClick={run(async () => { await bridge.sys('updateDownload'); })}>
              Download {u.version}
            </button>
            {!u.skipped && (
              <button className="btn-ghost text-xs" onClick={run(async () => { await bridge.sys('updateSkip'); })}>
                Skip this version
              </button>
            )}
          </>
        )}
        {u.phase === 'downloaded' && (
          <button className="btn-primary" onClick={() => void bridge.sys('updateInstall')}>Restart and install</button>
        )}
        <span className={`text-sm ${u.phase === 'error' ? 'text-ink underline decoration-dotted' : 'text-dim'}`} role="status">
          {status}
        </span>
      </div>
      {u.phase === 'downloading' && (
        <div className="h-1.5 overflow-hidden rounded-sm bg-panel2">
          <div className="h-full bg-ink transition-[width]" style={{ width: `${u.percent ?? 0}%` }} />
        </div>
      )}
      {u.notes && (u.phase === 'available' || u.phase === 'downloaded') && (
        <pre className="input max-h-40 overflow-auto whitespace-pre-wrap font-sans text-xs">{u.notes}</pre>
      )}

      <label className="flex items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="accent-black"
          checked={u.auto}
          onChange={run(async (e: React.ChangeEvent<HTMLInputElement>) => { await bridge.sys('updateConfig', { auto: e.target.checked }); })}
        />
        Check for updates automatically and tell me when one is out
        <span className="text-xs text-dim">(at startup and every 6 hours)</span>
      </label>

      <div className="text-sm">
        <div className="mb-1 text-dim">Update source</div>
        <div className="flex gap-2">
          <input
            className="input font-mono text-xs"
            placeholder={u.defaultFeed}
            value={feedValue}
            onChange={(e) => setFeed(e.target.value)}
          />
          <button
            className="btn"
            disabled={feed === null || feed.trim() === u.feed}
            onClick={run(async () => { await bridge.sys('updateConfig', { feed: feedValue }); setFeed(null); })}
          >
            Save
          </button>
        </div>
        <div className="mt-1 text-xs text-dim">
          Leave empty to get official releases from GitHub. To use your own builds, enter the web folder you upload latest.yml, the Setup .exe and its .blockmap to.
        </div>
      </div>
    </section>
  );
}
