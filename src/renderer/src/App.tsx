import { useEffect, useState } from 'react';
import { api, bridge, useLive, useUpdate } from './api';
import { NewBranchHost, ToastHost } from './components';
import { useTheme } from './theme';
import { CaptureWindow } from './pages/Capture';
import { BranchPage } from './pages/BranchPage';
import { Branches } from './pages/Branches';
import { Graph } from './pages/Graph';
import { Home } from './pages/Home';
import { Inbox } from './pages/Inbox';
import { ProjectPage } from './pages/ProjectPage';
import { Projects } from './pages/Projects';
import { Search } from './pages/Search';
import { Settings } from './pages/Settings';
import { Templates } from './pages/Templates';

const NAV = [
  { r: 'home', label: 'Capture', icon: '✎' },
  { r: 'branches', label: 'Branches', icon: '❖' },
  { r: 'graph', label: 'Graph', icon: '◈' },
  { r: 'inbox', label: 'Inbox', icon: '⇣' },
  { r: 'projects', label: 'Projects', icon: '▦' },
  { r: 'search', label: 'Search', icon: '⌕' },
  { r: 'templates', label: 'Templates', icon: '❏' },
  { r: 'settings', label: 'Settings', icon: '⚙' },
];

const readRoute = () => location.hash.replace(/^#\/?/, '') || 'home';

export function App() {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const h = () => setRoute(readRoute());
    window.addEventListener('hashchange', h);
    const off = bridge.onNavigate((r) => (location.hash = r));
    return () => {
      window.removeEventListener('hashchange', h);
      off();
    };
  }, []);

  if (route === 'capture') {
    return (
      <ToastHost>
        <CaptureWindow />
      </ToastHost>
    );
  }
  return (
    <ToastHost>
      <Shell route={route} />
      <NewBranchHost />
    </ToastHost>
  );
}

function Shell({ route }: { route: string }) {
  const [counts] = useLive(() => api.counts(), []);
  const go = (r: string) => (location.hash = r);
  const top = route.split('/')[0];

  let page;
  if (top === 'graph') page = <Graph />;
  else if (top === 'inbox') page = <Inbox />;
  else if (top === 'projects') page = <Projects go={go} />;
  else if (top === 'project') page = <ProjectPage key={route} id={Number(route.split('/')[1])} go={go} />;
  else if (top === 'branches') page = <Branches go={go} />;
  else if (top === 'branch') page = <BranchPage key={route} id={Number(route.split('/')[1])} go={go} />;
  else if (top === 'search') page = <Search />;
  else if (top === 'templates') page = <Templates />;
  else if (top === 'settings') page = <Settings />;
  else page = <Home go={go} />;

  return (
    <div className="flex h-full">
      <nav className="flex w-52 shrink-0 flex-col border-r border-line bg-panel px-2 py-4">
        <div className="mb-6 px-3">
          <div className="serif text-xl font-bold tracking-tight">
            Brain<span className="italic font-normal">Dump</span>
          </div>
          <div className="text-xs text-dim">{counts ? `${counts.notes} notes · ${counts.projects} projects` : ' '}</div>
        </div>
        {NAV.map((n) => {
          const active = top === n.r || (n.r === 'projects' && top === 'project') || (n.r === 'branches' && top === 'branch');
          const badge = n.r === 'inbox' && counts ? counts.inbox + counts.suggestions : 0;
          return (
            <button
              key={n.r}
              onClick={() => go(n.r)}
              className={`mb-0.5 flex items-center gap-3 rounded-md px-3 py-2 text-left ${
                active ? 'bg-ink text-panel' : 'text-dim hover:bg-panel2 hover:text-ink'
              }`}
            >
              <span className="w-4 text-center grayscale">{n.icon}</span>
              <span className="flex-1">{n.label}</span>
              {badge > 0 && <span className="rounded-sm border border-current px-1.5 text-xs">{badge}</span>}
            </button>
          );
        })}
        <div className="flex-1" />
        <UpdateNudge go={go} />
        <ThemeToggle />
        <div className="px-3 text-[11px] leading-relaxed text-dim/70">
          Ctrl+Shift+Space opens quick capture from anywhere.
        </div>
      </nav>
      <main className="min-w-0 flex-1 overflow-auto">{page}</main>
    </div>
  );
}

/** Paper (black on white) / Ink (white on black) switch. Remembered on this computer. */
export function ThemeToggle() {
  const [theme, setTheme] = useTheme();
  return (
    <div className="mx-3 mb-3 flex rounded-sm border border-line p-0.5 text-xs" role="radiogroup" aria-label="Theme">
      {([['light', '☀ Paper'], ['dark', '☾ Ink']] as const).map(([t, label]) => (
        <button
          key={t}
          role="radio"
          aria-checked={theme === t}
          title={t === 'light' ? 'Black ink on paper' : 'White chalk on black'}
          onClick={() => setTheme(t)}
          className={`flex-1 rounded-[1px] px-2 py-1 ${theme === t ? 'bg-ink text-panel' : 'text-dim hover:text-ink'}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

/** Suggests a new version as soon as the background check finds one. "Later" hides it until the next launch. */
function UpdateNudge({ go }: { go: (r: string) => void }) {
  const u = useUpdate();
  const [later, setLater] = useState(false);
  if (!u || later) return null;
  const ready = u.phase === 'downloaded';
  const show = (u.phase === 'available' && !u.skipped) || u.phase === 'downloading' || ready;
  if (!show) return null;
  return (
    <div className="card mx-2 mb-3 space-y-2 p-3 text-xs" role="status">
      <div className="serif text-sm font-semibold">
        {ready ? 'Update ready' : `Version ${u.version} is out`}
      </div>
      <div className="text-dim">
        {ready
          ? `Restart to finish installing ${u.version}.`
          : u.phase === 'downloading'
            ? `Downloading... ${u.percent ?? 0}%`
            : `You have ${u.current}.`}
      </div>
      {u.phase === 'downloading' ? (
        <div className="h-1 overflow-hidden rounded-sm bg-panel2">
          <div className="h-full bg-ink" style={{ width: `${u.percent ?? 0}%` }} />
        </div>
      ) : (
        <div className="flex gap-1.5">
          <button
            className="btn-primary flex-1 px-2 py-1 text-xs"
            onClick={() => void bridge.sys(ready ? 'updateInstall' : 'updateDownload')}
          >
            {ready ? 'Restart' : 'Update'}
          </button>
          <button className="btn px-2 py-1 text-xs" onClick={() => setLater(true)}>Later</button>
          {!ready && (
            <button className="btn px-2 py-1 text-xs" title="See details in Settings" onClick={() => go('settings')}>
              ...
            </button>
          )}
        </div>
      )}
    </div>
  );
}
