// Finds file and folder paths in note text so they can be opened with a click.
// Absolute Windows paths (C:\StudyMaterial\Employability) always count. Relative paths
// (PDFs/01_Aptitude.pdf, Test_Log.md, source/) count only when a base folder is known,
// e.g. on a branch that points at a folder, and are resolved against it.

export type PathHit = { start: number; end: number; text: string; path: string };

const ABS = /[A-Za-z]:\\[^\s<>"'`|?*()[\]{}]*/g;
const EXT = 'pdf|md|txt|docx?|xlsx?|pptx?|png|jpe?g|gif|svg|html?|ps1|py|js|ts|tsx|json|csv|zip|ipynb|java|cpp|c|h|sql|yml|yaml';
// a/b/file.ext or file.ext, or a folder written with a trailing slash (source/)
const REL = new RegExp(`(?<![\\w:\\\\/.@-])(?:(?:[\\w.-]+[\\\\/])*[\\w.-]+\\.(?:${EXT})(?![\\w])|[\\w.-]+(?:[\\\\/][\\w.-]+)*[\\\\/](?=[\\s,.;:)]|$))`, 'gi');

const trimEnd = (s: string) => s.replace(/[.,;:!]+$/, '');

export function joinPath(base: string, rel: string): string {
  return `${base.replace(/[\\/]+$/, '')}\\${rel.replace(/\//g, '\\').replace(/^[\\]+/, '')}`;
}

export function findPaths(text: string, baseDir?: string | null): PathHit[] {
  const hits: PathHit[] = [];
  for (const m of text.matchAll(ABS)) {
    const t = trimEnd(m[0]);
    if (t.length > 3) hits.push({ start: m.index!, end: m.index! + t.length, text: t, path: t.replace(/[\\]+$/, '') || t });
  }
  if (baseDir) {
    for (const m of text.matchAll(REL)) {
      const start = m.index!;
      const t = trimEnd(m[0]);
      if (!t || hits.some((h) => start < h.end && start + t.length > h.start)) continue;
      if (/^https?:/i.test(text.slice(Math.max(0, start - 8), start + 1))) continue;
      hits.push({ start, end: start + t.length, text: t, path: joinPath(baseDir, t) });
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

/**
 * Markdown treats `\P` as an escaped `P` and drops the backslash, so C:\Projs\App would render as C:ProjsApp.
 * Doubles backslashes inside Windows paths before parsing, except in code spans and fenced blocks, where they already show as typed.
 */
export function protectPaths(md: string): string {
  return md
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) => (i % 2 ? part : part.replace(ABS, (p) => p.replace(/\\/g, '\\\\'))))
    .join('');
}

/** Wraps found paths in sanitized HTML with <a data-path> links (text inside existing links is left alone). */
export function linkifyPaths(html: string, baseDir?: string | null): string {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!(n.parentElement?.closest('a'))) nodes.push(n as Text);
  }
  for (const node of nodes) {
    const text = node.data;
    const hits = findPaths(text, baseDir);
    if (!hits.length) continue;
    const frag = document.createDocumentFragment();
    let at = 0;
    for (const h of hits) {
      if (h.start > at) frag.append(text.slice(at, h.start));
      const a = document.createElement('a');
      a.href = '#';
      a.className = 'path-link';
      a.dataset.path = h.path;
      a.title = `Open ${h.path}`;
      a.textContent = h.text;
      frag.append(a);
      at = h.end;
    }
    if (at < text.length) frag.append(text.slice(at));
    node.replaceWith(frag);
  }
  return tpl.innerHTML;
}
