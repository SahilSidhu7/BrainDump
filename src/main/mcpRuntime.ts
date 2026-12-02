import { app } from 'electron';
import os from 'node:os';
import path from 'node:path';

/**
 * Claude Desktop and Claude Code keep BrainDump's MCP server running in the background. If that
 * process ran from the install folder, it would lock the files the installer has to replace, and
 * updates would stop with "BrainDump cannot be closed" (Claude restarts it as soon as it is closed).
 *
 * So the installed app keeps a private copy of itself for Claude, one folder per version, outside
 * the install folder: %LOCALAPPDATA%\BrainDump\mcp-runtime\<version>\. Claude is pointed at that
 * copy, the installer never touches it, and older copies are removed once nothing uses them.
 */

// Node's fs without Electron's asar patch, so app.asar is copied as one file, not as a folder.
// eslint-disable-next-line no-eval
const ofs: typeof import('node:fs') = eval('require')('original-fs');

/** Top-level files the server doesn't need in Node mode (GPU, locales, licences, uninstaller). */
const SKIP = new Set(
  [
    'locales', 'LICENSES.chromium.html', 'LICENSE.electron.txt', 'debug.log',
    'chrome_100_percent.pak', 'chrome_200_percent.pak',
    'd3dcompiler_47.dll', 'dxcompiler.dll', 'dxil.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'vulkan-1.dll',
    'Uninstall BrainDump.exe',
  ].map((s) => s.toLowerCase()),
);
const SKIP_IN_RESOURCES = new Set(['app-update.yml', 'elevate.exe']);
const MARKER = '.complete';

const root = () => path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'BrainDump', 'mcp-runtime');
const installDir = () => path.dirname(process.execPath);
export const runtimeDir = () => path.join(root(), app.getVersion());

/** Paths Claude should launch: the per-version copy in the installed app, the repo build in dev. */
export function mcpPaths(): { command: string; server: string; ready: boolean } {
  if (!app.isPackaged) {
    const server = path.join(app.getAppPath(), 'out', 'mcp', 'server.mjs');
    return { command: process.execPath, server, ready: ofs.existsSync(server) };
  }
  const dir = runtimeDir();
  return {
    command: path.join(dir, path.basename(process.execPath)),
    server: path.join(dir, 'resources', 'app.asar', 'out', 'mcp', 'server.mjs'),
    ready: ofs.existsSync(path.join(dir, MARKER)),
  };
}

let pending: Promise<string | null> | null = null;

/** Make sure this version's copy exists (copied in the background on first launch after an update). */
export function ensureMcpRuntime(): Promise<string | null> {
  if (!app.isPackaged) return Promise.resolve(null);
  pending ??= build().catch((e) => {
    pending = null;
    throw e;
  });
  return pending;
}

async function build(): Promise<string> {
  const dir = runtimeDir();
  if (ofs.existsSync(path.join(dir, MARKER))) {
    void cleanup(dir);
    return dir;
  }
  const src = installDir();
  const tmp = `${dir}.partial-${process.pid}`;
  await ofs.promises.rm(tmp, { recursive: true, force: true });
  await ofs.promises.mkdir(path.dirname(dir), { recursive: true });
  await ofs.promises.cp(src, tmp, {
    recursive: true,
    filter: (from) => {
      const rel = path.relative(src, from);
      if (!rel) return true;
      const parts = rel.split(path.sep);
      if (parts.length === 1) return !SKIP.has(parts[0].toLowerCase());
      if (parts.length === 2 && parts[0].toLowerCase() === 'resources') return !SKIP_IN_RESOURCES.has(parts[1].toLowerCase());
      return true;
    },
  });
  await ofs.promises.writeFile(path.join(tmp, MARKER), `${app.getVersion()}\n${new Date().toISOString()}\n`);
  await ofs.promises.rm(dir, { recursive: true, force: true }); // a leftover without its marker
  await ofs.promises.rename(tmp, dir);
  void cleanup(dir);
  return dir;
}

/** Remove other versions' copies. One still in use by a Claude session can't be deleted yet; try again next launch. */
async function cleanup(keep: string) {
  let names: string[] = [];
  try {
    names = await ofs.promises.readdir(root());
  } catch {
    return;
  }
  for (const n of names) {
    const p = path.join(root(), n);
    if (p === keep) continue;
    // Renaming fails while a file inside is in use (a running server), so an in-use copy is
    // left whole instead of being half deleted under a Claude session.
    const doomed = n.includes('.deleting') ? p : `${p}.deleting-${process.pid}`;
    try {
      if (doomed !== p) await ofs.promises.rename(p, doomed);
      await ofs.promises.rm(doomed, { recursive: true, force: true });
    } catch {
      // still in use; next launch tries again
    }
  }
}
