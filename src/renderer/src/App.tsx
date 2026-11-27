import { useEffect, useState } from 'react';
import { api, bridge, useLive } from './api';
import { ToastHost } from './components';
import { CaptureWindow } from './pages/Capture';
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
          const active = top === n.r || (n.r === 'projects' && top === 'project');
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
        <div className="px-3 text-[11px] leading-relaxed text-dim/70">
          Ctrl+Shift+Space opens quick capture from anywhere.
        </div>
      </nav>
      <main className="min-w-0 flex-1 overflow-auto">{page}</main>
    </div>
  );
}
