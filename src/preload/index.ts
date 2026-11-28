import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('bd', {
  call: (method: string, ...args: unknown[]) => ipcRenderer.invoke('bd:call', method, args),
  sys: (channel: string, ...args: unknown[]) => ipcRenderer.invoke(`sys:${channel}`, ...args),
  onChange: (cb: () => void) => {
    const h = () => cb();
    ipcRenderer.on('bd:changed', h);
    return () => ipcRenderer.removeListener('bd:changed', h);
  },
  onNavigate: (cb: (route: string) => void) => {
    const h = (_e: unknown, r: string) => cb(r);
    ipcRenderer.on('bd:navigate', h);
    return () => ipcRenderer.removeListener('bd:navigate', h);
  },
  onUpdate: (cb: (state: unknown) => void) => {
    const h = (_e: unknown, s: unknown) => cb(s);
    ipcRenderer.on('bd:update', h);
    return () => ipcRenderer.removeListener('bd:update', h);
  },
});
