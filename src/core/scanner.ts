import fs from 'node:fs';
import path from 'node:path';
import { DB } from './db';
import { findProject, logActivity, Project, upsertProject, writeDoc, Actor } from './projects';

const MARKERS = ['.git', 'package.json', 'pyproject.toml', 'requirements.txt', 'Cargo.toml', 'go.mod', 'pom.xml',
  'build.gradle', 'composer.json', 'Gemfile', 'pubspec.yaml', 'CMakeLists.txt', '.sln', '.csproj'];
const SKIP = new Set(['node_modules', '.git', '.venv', 'venv', 'env', '__pycache__', 'dist', 'build', 'out', 'target',
  '.next', '.cache', 'AppData', '$Recycle.Bin', 'Windows', 'Program Files', 'Program Files (x86)', 'ProgramData', '.idea', '.vscode']);

export interface Candidate {
  name: string;
  path: string;
  markers: string[];
  stack: string[];
  readme: string; // first ~3 meaningful lines
  lastCommit: string | null; // ISO date
  imported: boolean;
}

function safeRead(file: string, max = 200_000): string {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > max) return '';
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function hasMarker(dir: string, entries: string[]): string[] {
  return MARKERS.filter((m) => (m.startsWith('.') && m !== '.git' ? entries.some((e) => e.endsWith(m)) : entries.includes(m)));
}

export function findReadme(dir: string): string {
  try {
    const f = fs.readdirSync(dir).find((e) => /^readme(\.(md|txt|rst))?$/i.test(e));
    return f ? safeRead(path.join(dir, f), 500_000) : '';
  } catch {
    return '';
  }
}

function readmeLead(text: string, lines = 3): string {
  return text
    .split(/\r?\n/)
    .map((l) => l.trim().replace(/^#+\s*/, ''))
    .filter((l) => l && !/^(!\[|<img|<p|\[!\[|---|```)/.test(l))
    .slice(0, lines)
    .join(' ')
    .slice(0, 300);
}

function lastCommit(dir: string): string | null {
  const log = safeRead(path.join(dir, '.git', 'logs', 'HEAD'), 50_000_000);
  const last = log.trimEnd().split('\n').pop();
  const m = last?.match(/> (\d{9,11}) [+-]\d{4}/);
  if (m) return new Date(Number(m[1]) * 1000).toISOString().slice(0, 10);
  try {
    return fs.statSync(path.join(dir, '.git')).mtime.toISOString().slice(0, 10);
  } catch {
    return null;
  }
}

/** Detect languages, frameworks and key dependencies from manifest files. */
export function detectStack(dir: string): { stack: string[]; deps: Record<string, string[]> } {
  const stack = new Set<string>();
  const deps: Record<string, string[]> = {};
  const pkg = safeRead(path.join(dir, 'package.json'));
  if (pkg) {
    try {
      const j = JSON.parse(pkg);
      const all = { ...(j.dependencies ?? {}), ...(j.devDependencies ?? {}) };
      const names = Object.keys(all);
      deps['npm'] = names;
      stack.add(names.includes('typescript') || fs.existsSync(path.join(dir, 'tsconfig.json')) ? 'TypeScript' : 'JavaScript');
      const known: Record<string, string> = {
        react: 'React', next: 'Next.js', vue: 'Vue', svelte: 'Svelte', '@angular/core': 'Angular', express: 'Express',
        fastify: 'Fastify', electron: 'Electron', 'react-native': 'React Native', vite: 'Vite', tailwindcss: 'Tailwind',
        prisma: 'Prisma', '@nestjs/core': 'NestJS', astro: 'Astro', 'three': 'three.js', '@tauri-apps/api': 'Tauri',
      };
      for (const [k, v] of Object.entries(known)) if (names.includes(k)) stack.add(v);
    } catch {
      stack.add('JavaScript');
    }
  }
  const py = safeRead(path.join(dir, 'pyproject.toml')) + '\n' + safeRead(path.join(dir, 'requirements.txt'));
  if (py.trim()) {
    stack.add('Python');
    const names = [...py.matchAll(/^\s*"?([A-Za-z][A-Za-z0-9_.-]+)\s*(?:[=<>~!]=|>|<|"|,|$)/gm)].map((m) => m[1].toLowerCase());
    deps['python'] = [...new Set(names)].filter((n) => !['name', 'version', 'description', 'requires-python', 'authors', 'readme'].includes(n)).slice(0, 60);
    const known: Record<string, string> = { django: 'Django', flask: 'Flask', fastapi: 'FastAPI', torch: 'PyTorch',
      tensorflow: 'TensorFlow', pandas: 'pandas', streamlit: 'Streamlit', langchain: 'LangChain', anthropic: 'Anthropic SDK' };
    for (const [k, v] of Object.entries(known)) if (deps['python'].includes(k)) stack.add(v);
  }
  if (fs.existsSync(path.join(dir, 'Cargo.toml'))) stack.add('Rust');
  if (fs.existsSync(path.join(dir, 'go.mod'))) stack.add('Go');
  if (fs.existsSync(path.join(dir, 'pom.xml')) || fs.existsSync(path.join(dir, 'build.gradle'))) stack.add('Java/Kotlin');
  if (fs.existsSync(path.join(dir, 'pubspec.yaml'))) stack.add('Flutter/Dart');
  if (fs.existsSync(path.join(dir, 'composer.json'))) stack.add('PHP');
  if (fs.existsSync(path.join(dir, 'Gemfile'))) stack.add('Ruby');
  if (fs.existsSync(path.join(dir, 'CMakeLists.txt'))) stack.add('C/C++');
  try {
    if (fs.readdirSync(dir).some((e) => e.endsWith('.sln') || e.endsWith('.csproj'))) stack.add('C#/.NET');
  } catch { /* ignore */ }
  if (fs.existsSync(path.join(dir, 'Dockerfile'))) stack.add('Docker');
  return { stack: [...stack], deps };
}

/**
 * Walk the given roots looking for project folders. Read-only: nothing is imported.
 * Stops descending once a folder is recognised as a project.
 */
export function scanFolders(db: DB, roots: string[], depth = 3, limit = 200): Candidate[] {
  const out: Candidate[] = [];
  const imported = new Set(
    (db.prepare('SELECT path FROM projects WHERE path IS NOT NULL').all() as { path: string }[]).map((r) =>
      path.resolve(r.path).toLowerCase(),
    ),
  );
  const walk = (dir: string, d: number) => {
    if (out.length >= limit) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    const names = entries.map((e) => e.name);
    const markers = hasMarker(dir, names);
    if (markers.length && d > 0) {
      const { stack } = detectStack(dir);
      out.push({
        name: path.basename(dir),
        path: dir,
        markers,
        stack,
        readme: readmeLead(findReadme(dir)),
        lastCommit: markers.includes('.git') ? lastCommit(dir) : null,
        imported: imported.has(path.resolve(dir).toLowerCase()),
      });
      return;
    }
    if (d >= depth) return;
    for (const e of entries) {
      if (e.isDirectory() && !SKIP.has(e.name) && !e.name.startsWith('.')) walk(path.join(dir, e.name), d + 1);
    }
  };
  for (const r of roots) {
    const root = path.resolve(r);
    if (fs.existsSync(root)) walk(root, 0);
  }
  return out;
}

/**
 * Import a folder as a project: README -> how-it-works, detected stack -> tech-stack,
 * first README paragraph -> summary. Re-importing refreshes those files.
 */
export function importProject(
  db: DB,
  dir: string,
  opts: { template?: string; name?: string; status?: string; actor?: Actor } = {},
): { project: Project; created: boolean } {
  const full = path.resolve(dir);
  if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new Error(`Not a folder: ${full}`);
  const byPath = db.prepare('SELECT name FROM projects WHERE lower(path) = lower(?)').get(full) as { name: string } | undefined;
  const name = opts.name ?? byPath?.name ?? path.basename(full);
  const readme = findReadme(full);
  const { stack, deps } = detectStack(full);
  const commit = fs.existsSync(path.join(full, '.git')) ? lastCommit(full) : null;
  const recent = commit ? Date.now() - Date.parse(commit) < 30 * 864e5 : false;
  const existed = !!findProject(db, name);
  const { project, created } = upsertProject(
    db,
    {
      name,
      template: opts.template,
      path: full,
      summary: existed ? undefined : readmeLead(readme, 2),
      status: existed ? opts.status : (opts.status ?? (recent ? 'active' : 'paused')),
    },
    opts.actor ?? 'user',
  );
  const stackMd = [
    `**Detected:** ${stack.join(', ') || 'unknown'}`,
    ...Object.entries(deps).map(([k, v]) => `\n**${k} dependencies:** ${v.slice(0, 40).join(', ')}${v.length > 40 ? ', ...' : ''}`),
    commit ? `\n_Last commit: ${commit}_` : '',
  ].join('\n');
  writeDoc(db, project.id, 'tech-stack', stackMd, { actor: opts.actor });
  if (readme.trim()) writeDoc(db, project.id, 'how-it-works', readme.slice(0, 8000), { actor: opts.actor });
  logActivity(db, project.id, 'imported', full, opts.actor ?? 'user');
  return { project, created };
}
