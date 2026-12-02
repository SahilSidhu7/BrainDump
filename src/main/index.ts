import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import { exec, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDir, defaultDbPath, ensureIndex, migrateDataDir, openDb, warmup } from '../core';
import { makeApi, READ_ONLY } from './api';
import { ensureMcpRuntime, mcpPaths } from './mcpRuntime';
import { setupUpdates } from './updates';

// Testing hooks: run a second copy against its own profile without touching Claude's configs.
if (process.env.BD_USER_DATA) app.setPath('userData', process.env.BD_USER_DATA);
const primary = app.requestSingleInstanceLock();
if (!primary) app.quit();

let main: BrowserWindow | null = null;
let capture: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

// 0.1.6 moved the data folder out of AppData (see dataDir); move it once, before opening the database.
if (primary) {
  try {
    const m = migrateDataDir();
    if (m.moved) console.log(`Moved BrainDump data from ${m.from} to ${m.to}`);
    else if (m.reason !== 'already moved' && m.reason !== 'nothing to move') console.warn(`Data folder not moved: ${m.reason}`);
  } catch (e) {
    console.error('Moving the data folder failed; still using the old one', e);
  }
}
const db = openDb();
const api = makeApi(db);
const preload = path.join(__dirname, '../preload/index.js');

function load(win: BrowserWindow, hash = '') {
  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL + (hash ? `#${hash}` : ''));
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash });
}

function broadcast() {
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('bd:changed');
}

function createMain() {
  main = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    backgroundColor: '#efede7',
    title: 'BrainDump',
    icon: appIcon(64),
    autoHideMenuBar: true,
    webPreferences: { preload, contextIsolation: true, sandbox: true },
  });
  load(main);
  main.on('close', (e) => {
    if (!quitting) {
      e.preventDefault();
      main?.hide();
    }
  });
  main.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
}

function toggleCapture() {
  if (capture && !capture.isDestroyed()) {
    if (capture.isVisible()) capture.hide();
    else {
      capture.show();
      capture.focus();
    }
    return;
  }
  capture = new BrowserWindow({
    width: 620,
    height: 230,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    transparent: true,
    webPreferences: { preload, contextIsolation: true, sandbox: true },
  });
  load(capture, 'capture');
  capture.once('ready-to-show', () => capture?.show());
  capture.on('blur', () => capture?.hide());
}

function showMain(route?: string) {
  if (!main || main.isDestroyed()) createMain();
  main!.show();
  main!.focus();
  if (route) main!.webContents.send('bd:navigate', route);
}

/** Small generated icon so the app needs no binary assets: a black ink dot with a paper-coloured core. */
function appIcon(size: number) {
  const buf = Buffer.alloc(size * size * 4);
  const c = (size - 1) / 2;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - c, y - c) / (size / 2);
      const i = (y * size + x) * 4;
      if (d <= 0.95) {
        const inner = d < 0.45;
        // BGRA
        buf[i] = inner ? 231 : 20;
        buf[i + 1] = inner ? 237 : 20;
        buf[i + 2] = inner ? 239 : 20;
        buf[i + 3] = 255;
      }
    }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

// ---------- MCP registration ----------

function mcpLaunch() {
  // Installed app: Claude runs a private per-version copy (see mcpRuntime.ts) so the installer
  // never has to replace files a Claude session is using. The server runs from inside app.asar
  // (its dependencies live there); native modules load from app.asar.unpacked automatically.
  const p = mcpPaths();
  return { command: p.command, args: [p.server], env: { ELECTRON_RUN_AS_NODE: '1' }, serverExists: p.ready };
}

/**
 * Keep existing Claude registrations pointed at this version's copy: after an update (or from
 * older versions that ran the server from the install folder), rewrite our Claude Desktop entry
 * and re-register with Claude Code through its CLI. Entries that don't exist are left alone.
 */
async function syncClaudeRegistrations() {
  if (!app.isPackaged || process.env.BD_SKIP_CLAUDE_SYNC === '1') return;
  await ensureMcpRuntime();
  const want = norm(mcpLaunch().args[0]);
  for (const file of claudeDesktopConfigPaths()) {
    try {
      writeDesktopEntry(file, true);
    } catch {
      // Leave a config we can't read alone; Settings shows its status.
    }
  }
  const code = readEntry(path.join(os.homedir(), '.claude.json'), (j) => (j.mcpServers as Record<string, McpEntry> | undefined)?.braindump);
  if (code && norm(code.args?.[0]) !== want && claudeCli()) await registerClaudeCode().catch(() => {});
}

/**
 * Claude Desktop config files, the one Claude actually reads first. The Microsoft Store (MSIX)
 * build of Claude has Windows redirect its AppData writes into its package folder, and once that
 * private copy exists Claude reads it instead of %APPDATA%\Claude\claude_desktop_config.json.
 * So both are kept up to date.
 */
function claudeDesktopConfigPaths(): string[] {
  const normal = path.join(app.getPath('appData'), 'Claude', 'claude_desktop_config.json');
  const packages = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Packages');
  const store: string[] = [];
  try {
    for (const d of fs.readdirSync(packages)) {
      if (!/^Claude_/i.test(d)) continue;
      const f = path.join(packages, d, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json');
      if (fs.existsSync(f)) store.push(f);
    }
  } catch {
    // no Packages folder
  }
  return [...store, normal];
}
function claudeDesktopConfigPath() {
  return claudeDesktopConfigPaths()[0];
}

/** Point one Claude Desktop config at this version's server. `onlyIfPresent` updates an existing entry only. */
function writeDesktopEntry(file: string, onlyIfPresent: boolean): boolean {
  let cfg: { mcpServers?: Record<string, McpEntry> } = {};
  let raw: string | null = null;
  if (fs.existsSync(file)) {
    raw = fs.readFileSync(file, 'utf8');
    try {
      cfg = JSON.parse(raw || '{}');
    } catch {
      throw new Error(`${file} is not valid JSON; fix it or add the entry by hand`);
    }
  } else if (onlyIfPresent) return false;
  const entry = cfg.mcpServers?.braindump;
  if (onlyIfPresent && !entry) return false;
  const { command, args, env } = mcpLaunch();
  if (entry && norm(entry.command) === norm(command) && norm(entry.args?.[0]) === norm(args[0])) return false;
  if (raw != null) fs.writeFileSync(file + '.bak', raw);
  else fs.mkdirSync(path.dirname(file), { recursive: true });
  cfg.mcpServers = { ...(cfg.mcpServers ?? {}), braindump: { command, args, env } };
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
  return true;
}

type McpEntry = { command?: string; args?: string[]; env?: Record<string, string> };
type Link = 'connected' | 'outdated' | 'missing';

const norm = (p?: string) => (p ?? '').replace(/\\/g, '/').toLowerCase();
function readEntry(file: string, pick: (j: Record<string, unknown>) => McpEntry | undefined): McpEntry | undefined {
  try {
    return fs.existsSync(file) ? pick(JSON.parse(fs.readFileSync(file, 'utf8') || '{}')) : undefined;
  } catch {
    return undefined;
  }
}
/** Is this BrainDump wired into each Claude app, and with the current paths? */
function claudeLinks(): { desktop: Link; code: Link } {
  const want = norm(mcpLaunch().args[0]);
  const judge = (e?: McpEntry): Link => (!e ? 'missing' : norm(e.args?.[0]) === want ? 'connected' : 'outdated');
  const mcp = (j: Record<string, unknown>) => (j.mcpServers as Record<string, McpEntry> | undefined)?.braindump;
  return {
    desktop: judge(readEntry(claudeDesktopConfigPath(), mcp)),
    code: judge(readEntry(path.join(os.homedir(), '.claude.json'), mcp)),
  };
}
/** Path of the Claude Code CLI, or null when it isn't installed / not on PATH. */
function claudeCli(): string | null {
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
    return out.split(/\r?\n/).find(Boolean) ?? null;
  } catch {
    return null;
  }
}
const q = (s: string) => `"${s}"`;
function claudeCodeCommand() {
  const l = mcpLaunch();
  return `claude mcp add braindump --scope user -e ELECTRON_RUN_AS_NODE=1 -- ${q(l.command)} ${q(l.args[0])}`;
}

ipcMain.handle('sys:mcpInfo', async () => {
  await ensureMcpRuntime().catch((e) => console.error('MCP runtime setup failed', e));
  const l = mcpLaunch();
  const cmd = claudeCodeCommand();
  return {
    ...l,
    dbPath: defaultDbPath(),
    dataDir: dataDir(),
    claudeCode: cmd,
    claudePrompt: `Connect my BrainDump app to Claude Code: run "claude mcp remove braindump -s user" (ignore it if there's nothing to remove), then run ${cmd} and confirm with "claude mcp get braindump".`,
    links: claudeLinks(),
    cli: claudeCli(),
    desktopConfig: claudeDesktopConfigPath(),
    desktopJson: JSON.stringify({ mcpServers: { braindump: { command: l.command, args: l.args, env: l.env } } }, null, 2),
  };
});

/** Registers BrainDump with Claude Code through its own CLI (replacing any older entry). */
ipcMain.handle('sys:registerClaudeCode', () => registerClaudeCode());

async function registerClaudeCode() {
  if (!claudeCli()) throw new Error('Claude Code CLI not found. Copy the line below and paste it into Claude Code instead.');
  await ensureMcpRuntime();
  const run = (c: string) =>
    new Promise<string>((resolve, reject) =>
      exec(c, { timeout: 60_000, windowsHide: true }, (err, out, errOut) => (err ? reject(new Error((errOut || err.message).trim().split('\n')[0])) : resolve(out))),
    );
  await run('claude mcp remove braindump -s user').catch(() => {});
  await run(claudeCodeCommand());
  return claudeLinks();
}

ipcMain.handle('sys:registerClaudeDesktop', async () => {
  await ensureMcpRuntime();
  const files = claudeDesktopConfigPaths();
  for (const file of files) writeDesktopEntry(file, false);
  return { file: files[0], links: claudeLinks() };
});

ipcMain.handle('sys:copy', (_e, text: string) => clipboard.writeText(text));
ipcMain.handle('sys:openPath', (_e, p: string) => shell.openPath(p));
ipcMain.handle('sys:pickFolder', async () => {
  const r = await dialog.showOpenDialog(main!, { properties: ['openDirectory', 'multiSelections'] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('sys:hideCapture', () => capture?.hide());
ipcMain.handle('sys:showMain', (_e, route?: string) => showMain(route));

// ---------- data API ----------

ipcMain.handle('bd:call', async (_e, method: string, args: unknown[]) => {
  const fn = (api as Record<string, (...a: unknown[]) => unknown>)[method];
  if (typeof fn !== 'function') throw new Error(`Unknown method ${method}`);
  const result = await fn(...(args ?? []));
  if (!READ_ONLY.has(method)) broadcast();
  return result;
});

// Pick up writes made by the MCP server (a separate process) and refresh the UI.
let lastVersion = db.pragma('data_version', { simple: true });
const watcher = setInterval(() => {
  if (!db.open) return;
  const v = db.pragma('data_version', { simple: true });
  if (v !== lastVersion) {
    lastVersion = v;
    broadcast();
  }
}, 1000);

app.on('second-instance', () => showMain());

app.whenReady().then(async () => {
  void syncClaudeRegistrations().catch((e) => console.error('MCP runtime setup failed', e));
  await ensureIndex(db).catch((e) => console.error('re-index failed', e));
  setupUpdates(db, (version) => {
    tray?.setToolTip(`BrainDump: version ${version} is available`);
    tray?.displayBalloon({
      title: 'BrainDump update available',
      content: `Version ${version} is ready to download. Open Settings to update.`,
      iconType: 'info',
    });
  });
  createMain();
  warmup();
  tray = new Tray(appIcon(16));
  tray.setToolTip('BrainDump');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Quick capture (Ctrl+Shift+Space)', click: toggleCapture },
      { label: 'Open BrainDump', click: () => showMain() },
      { type: 'separator' },
      { label: 'Quit', click: () => { quitting = true; app.quit(); } },
    ]),
  );
  tray.on('click', () => showMain());
  tray.on('balloon-click', () => showMain('settings'));
  if (!globalShortcut.register('CommandOrControl+Shift+Space', toggleCapture)) {
    console.error('Could not register Ctrl+Shift+Space (in use by another app)');
  }
});

app.on('before-quit', () => { quitting = true; });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  clearInterval(watcher);
  db.close();
});
app.on('window-all-closed', () => { /* stay in tray */ });
