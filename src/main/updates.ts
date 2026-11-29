import { app, BrowserWindow, ipcMain } from 'electron';
import { autoUpdater, UpdateInfo } from 'electron-updater';
import { DB, getSetting, setSetting } from '../core';

/**
 * Update checks via electron-updater. The feed is any static folder holding the files
 * `npm run dist` writes to dist/ (latest.yml, the Setup .exe and its .blockmap).
 * Its URL is a setting, so you can host it wherever you like.
 */

export type UpdateState =
  | { phase: 'idle' | 'checking' | 'none' | 'disabled'; message?: string }
  | { phase: 'available' | 'downloaded'; version: string; notes?: string; skipped?: boolean }
  | { phase: 'downloading'; version: string; percent: number }
  | { phase: 'error'; message: string };

const SIX_HOURS = 6 * 60 * 60 * 1000;
/** Official releases. A custom "Update source" in Settings overrides it. */
export const DEFAULT_FEED = 'https://github.com/SahilSidhu7/BrainDump/releases/latest/download/';

export function setupUpdates(db: DB, onAvailable: (version: string) => void) {
  let state: UpdateState = { phase: 'idle' };
  let lastChecked: number | null = null;
  let pending: UpdateInfo | null = null;
  // Updating only works for the installed app; `npm run dev` can opt in with BD_UPDATE_DEV=1 to test the flow.
  const enabled = app.isPackaged || process.env.BD_UPDATE_DEV === '1';
  if (!app.isPackaged) autoUpdater.forceDevUpdateConfig = true;

  autoUpdater.autoDownload = false;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.logger = null;

  const send = (s: UpdateState) => {
    state = s;
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('bd:update', snapshot());
  };
  const snapshot = () => ({
    ...state,
    current: app.getVersion(),
    lastChecked,
    auto: getSetting(db, 'updateAuto') === '1',
    feed: getSetting(db, 'updateFeed'),
    defaultFeed: DEFAULT_FEED,
    enabled,
  });
  const notes = (i: UpdateInfo) =>
    typeof i.releaseNotes === 'string'
      ? i.releaseNotes.replace(/<[^>]+>/g, '').trim()
      : (i.releaseNotes ?? []).map((n) => n.note ?? '').join('\n').trim() || undefined;

  autoUpdater.on('update-available', (i) => {
    pending = i;
    const skipped = getSetting(db, 'updateSkip') === i.version;
    send({ phase: 'available', version: i.version, notes: notes(i), skipped });
    if (!skipped) onAvailable(i.version);
  });
  autoUpdater.on('update-not-available', () => send({ phase: 'none' }));
  autoUpdater.on('download-progress', (p) => send({ phase: 'downloading', version: pending?.version ?? '', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => send({ phase: 'downloaded', version: i.version, notes: notes(i) }));
  autoUpdater.on('error', (e) => send({ phase: 'error', message: friendly(e) }));

  async function check(manual: boolean) {
    if (!enabled) return send({ phase: 'disabled', message: 'Updates work in the installed app, not in dev mode.' });
    const feed = getSetting(db, 'updateFeed').trim() || DEFAULT_FEED;
    if (!manual && (state.phase === 'downloading' || state.phase === 'downloaded')) return;
    autoUpdater.setFeedURL({ provider: 'generic', url: feed });
    send({ phase: 'checking' });
    lastChecked = Date.now();
    try {
      await autoUpdater.checkForUpdates();
    } catch (e) {
      send({ phase: 'error', message: friendly(e) });
    }
  }

  ipcMain.handle('sys:updateState', () => snapshot());
  ipcMain.handle('sys:updateCheck', () => check(true));
  ipcMain.handle('sys:updateDownload', async () => {
    if (state.phase !== 'available') return;
    setSetting(db, 'updateSkip', '');
    send({ phase: 'downloading', version: state.version, percent: 0 });
    await autoUpdater.downloadUpdate().catch((e) => send({ phase: 'error', message: friendly(e) }));
  });
  ipcMain.handle('sys:updateInstall', () => {
    // isSilent=false shows the installer's progress; isForceRunAfter=true reopens BrainDump afterwards.
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
  });
  ipcMain.handle('sys:updateSkip', () => {
    if (state.phase !== 'available') return;
    setSetting(db, 'updateSkip', state.version);
    send({ ...state, skipped: true });
  });
  ipcMain.handle('sys:updateConfig', (_e, cfg: { auto?: boolean; feed?: string }) => {
    if (cfg.auto !== undefined) setSetting(db, 'updateAuto', cfg.auto ? '1' : '0');
    if (cfg.feed !== undefined) setSetting(db, 'updateFeed', cfg.feed.trim());
    send(cfg.feed !== undefined ? { phase: 'idle' } : state);
    if (cfg.feed && getSetting(db, 'updateAuto') === '1') void check(false);
  });

  const autoCheck = () => {
    if (db.open && getSetting(db, 'updateAuto') === '1') void check(false);
  };
  setTimeout(autoCheck, 15_000); // after startup work settles
  setInterval(autoCheck, SIX_HOURS);
}

function friendly(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|net::ERR_/.test(m)) return 'Could not reach the update source.';
  if (/404|latest\.yml/.test(m)) return 'No release found at the update source (latest.yml is missing).';
  return m.split('\n')[0].slice(0, 200);
}
