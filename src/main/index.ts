import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, shell, Tray } from 'electron';
import { exec, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dataDir, defaultDbPath, ensureIndex, openDb, warmup } from '../core';
import { makeApi, READ_ONLY } from './api';
import { setupUpdates } from './updates';

if (!app.requestSingleInstanceLock()) app.quit();

let main: BrowserWindow | null = null;
let capture: BrowserWindow | null = null;
let tray: Tray | null = null;
let quitting = false;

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
  // In the installed app the server must run from inside app.asar: its dependencies
  // (@modelcontextprotocol/sdk, zod, ...) live there, and Electron's Node mode can read asar
  // paths. Native modules still load from app.asar.unpacked automatically.
  const server = path.join(app.getAppPath(), 'out', 'mcp', 'server.mjs');
  return { command: process.execPath, args: [server], env: { ELECTRON_RUN_AS_NODE: '1' }, serverExists: fs.existsSync(server) };
}

/** 0.1.0 registered the server from app.asar.unpacked, where it can't find its dependencies. Fix our own Claude Desktop entry. */
function migrateClaudeDesktopEntry() {
  try {
    const file = claudeDesktopConfigPath();
    if (!app.isPackaged || !fs.existsSync(file)) return;
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8') || '{}') as { mcpServers?: Record<string, { command?: string; args?: string[]; env?: Record<string, string> }> };
    const entry = cfg.mcpServers?.braindump;
    if (!entry?.args?.some((a) => a.includes('app.asar.unpacked'))) return;
    const { command, args, env } = mcpLaunch();
    cfg.mcpServers!.braindump = { command, args, env };
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
  } catch {
    // Leave a config we can't read alone; Settings shows the right values.
  }
}

function claudeDesktopConfigPath() {
  return path.join(app.getPath('appData'), 'Claude', 'claude_desktop_config.json');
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

ipcMain.handle('sys:mcpInfo', () => {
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
ipcMain.handle('sys:registerClaudeCode', async () => {
  if (!claudeCli()) throw new Error('Claude Code CLI not found. Copy the line below and paste it into Claude Code instead.');
  const run = (c: string) =>
    new Promise<string>((resolve, reject) =>
      exec(c, { timeout: 60_000, windowsHide: true }, (err, out, errOut) => (err ? reject(new Error((errOut || err.message).trim().split('\n')[0])) : resolve(out))),
    );
  await run('claude mcp remove braindump -s user').catch(() => {});
  await run(claudeCodeCommand());
  return claudeLinks();
});

ipcMain.handle('sys:registerClaudeDesktop', () => {
  const file = claudeDesktopConfigPath();
  let cfg: { mcpServers?: Record<string, unknown> } = {};
  if (fs.existsSync(file)) {
    const raw = fs.readFileSync(file, 'utf8');
    try {
      cfg = JSON.parse(raw || '{}');
    } catch {
      throw new Error(`${file} is not valid JSON; fix it or add the entry by hand`);
    }
    fs.writeFileSync(file + '.bak', raw);
  } else fs.mkdirSync(path.dirname(file), { recursive: true });
  const { command, args, env } = mcpLaunch();
  cfg.mcpServers = { ...(cfg.mcpServers ?? {}), braindump: { command, args, env } };
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
  return { file, links: claudeLinks() };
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
  migrateClaudeDesktopEntry();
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
