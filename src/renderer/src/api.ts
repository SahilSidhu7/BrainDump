import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api } from '../../main/api';

type Bridge = {
  call: (method: string, ...args: unknown[]) => Promise<unknown>;
  sys: (channel: string, ...args: unknown[]) => Promise<unknown>;
  onChange: (cb: () => void) => () => void;
  onNavigate: (cb: (route: string) => void) => () => void;
  onUpdate: (cb: (state: UpdateState) => void) => () => void;
};

export type UpdateState = {
  phase: 'idle' | 'checking' | 'none' | 'disabled' | 'available' | 'downloading' | 'downloaded' | 'error';
  message?: string;
  version?: string;
  notes?: string;
  percent?: number;
  skipped?: boolean;
  current: string;
  lastChecked: number | null;
  auto: boolean;
  feed: string;
  defaultFeed: string;
  enabled: boolean;
};

/** Live update status from the main process. */
export function useUpdate(): UpdateState | null {
  const [s, setS] = useState<UpdateState | null>(null);
  useEffect(() => {
    void bridge.sys('updateState').then((x) => setS(x as UpdateState));
    return bridge.onUpdate(setS);
  }, []);
  return s;
}
export const bridge = (window as unknown as { bd: Bridge }).bd;

/** Typed proxy: api.listProjects() etc. are forwarded to the main process. */
export const api = new Proxy({} as { [K in keyof Api]: (...a: Parameters<Api[K]>) => Promise<Awaited<ReturnType<Api[K]>>> }, {
  get: (_t, method: string) => (...args: unknown[]) => bridge.call(method, ...args).catch((e: Error) => {
    // Electron prefixes errors with "Error invoking remote method 'bd:call': Error: "
    throw new Error(String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
  }),
});

export type Branch = Awaited<ReturnType<Api['listBranches']>>[number];
export type Note = NonNullable<Awaited<ReturnType<Api['getNote']>>>;
export type Project = Awaited<ReturnType<Api['listProjects']>>[number];
export type ProjectDoc = Awaited<ReturnType<Api['listDocs']>>[number];
export type Template = Awaited<ReturnType<Api['listTemplates']>>[number];
export type Suggestion = Awaited<ReturnType<Api['listSuggestions']>>[number];
export type SearchHit = Awaited<ReturnType<Api['search']>>[number];
export type Activity = Awaited<ReturnType<Api['listActivity']>>[number];
export type Candidate = Awaited<ReturnType<Api['scanFolders']>>[number];

/** Load data and reload it whenever anything changes (UI edits or Claude via MCP). */
export function useLive<T>(load: () => Promise<T>, deps: unknown[] = []): [T | undefined, () => void] {
  const [data, setData] = useState<T>();
  const loadRef = useRef(load);
  loadRef.current = load;
  const refresh = useCallback(() => {
    loadRef.current().then(setData).catch((e) => console.error(e));
  }, []);
  useEffect(() => {
    refresh();
    return bridge.onChange(refresh);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return [data, refresh];
}

export const STATUSES = ['idea', 'planning', 'active', 'paused', 'done', 'archived'] as const;
export const STATUS_COLOR: Record<string, string> = {
  idea: 'var(--st-idea)',
  planning: 'var(--st-planning)',
  active: 'var(--st-active)',
  paused: 'var(--st-paused)',
  done: 'var(--st-done)',
  archived: 'var(--st-archived)',
};

export function ago(ms: number): string {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ms).toLocaleDateString();
}
