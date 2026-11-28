import { useEffect, useState } from 'react';

/** Two black-and-white themes: Paper (black ink on white) and Ink (white chalk on black). */
export type Theme = 'light' | 'dark';

const KEY = 'bd-theme';
const listeners = new Set<() => void>();
const media = () => window.matchMedia('(prefers-color-scheme: dark)');

function stored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

/** The saved choice, or the system preference if nothing was chosen yet. */
export function currentTheme(): Theme {
  return stored() ?? (media().matches ? 'dark' : 'light');
}

export function applyTheme(): void {
  document.documentElement.dataset.theme = currentTheme();
}

export function setTheme(t: Theme): void {
  try {
    localStorage.setItem(KEY, t);
  } catch {
    /* storage unavailable: still switch for this session */
    document.documentElement.dataset.theme = t;
  }
  applyTheme();
  listeners.forEach((f) => f());
}

/** Current theme; re-renders when it changes here, in the quick-capture window, or in the OS. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const [t, setT] = useState(currentTheme);
  useEffect(() => {
    const f = () => {
      applyTheme();
      setT(currentTheme());
    };
    const m = media();
    listeners.add(f);
    window.addEventListener('storage', f);
    m.addEventListener('change', f);
    return () => {
      listeners.delete(f);
      window.removeEventListener('storage', f);
      m.removeEventListener('change', f);
    };
  }, []);
  return [t, setTheme];
}

/** Colours for things drawn outside CSS (graph edges, minimap). */
export const GRAPH_COLORS: Record<Theme, { tree: string; related: string; dots: string; mask: string; node: string }> = {
  light: { tree: '#a8a398', related: '#141414', dots: '#c9c5bb', mask: '#efede7cc', node: '#d8d4ca' },
  dark: { tree: '#5a5853', related: '#ece9e2', dots: '#34332f', mask: '#121212cc', node: '#3a3935' },
};
