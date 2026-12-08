import * as core from '../core';
import type { DB } from '../core';

/**
 * Everything the renderer may call. Each entry is (db, ...args) => result.
 * `mutating` methods trigger a refresh broadcast to every window.
 */
export function makeApi(db: DB) {
  const api = {
    // graph
    listBranches: () => core.listBranches(db),
    listEdges: () => core.listEdges(db),
    createBranch: (i: { name: string; description?: string; parentId?: number | null; path?: string | null }) =>
      core.createBranch(db, i).then((b) => ({ branch: b, moved: core.rerouteInbox(db) })),
    updateBranch: (id: number, p: { name?: string; description?: string; parentId?: number | null; path?: string | null }) => core.updateBranch(db, id, p),
    deleteBranch: (id: number) => core.deleteBranch(db, id),
    branchPath: (id: number | null) => core.branchPath(db, id),
    // notes
    addNote: (i: { text: string; title?: string; kind?: string; projectId?: number | null; branchId?: number | null }) => core.addNote(db, i),
    updateNote: (id: number, p: { text?: string; title?: string; kind?: string }) => core.updateNote(db, id, p),
    moveNote: (id: number, branchId: number | null) => core.moveNote(db, id, branchId),
    linkNote: (id: number, projectId: number | null) => core.linkNote(db, id, projectId),
    deleteNote: (id: number) => core.deleteNote(db, id),
    getNote: (id: number) => core.getNote(db, id),
    listNotes: (o: { branchId?: number | null; projectId?: number; inbox?: boolean; limit?: number }) => core.listNotes(db, o),
    search: (q: string, k?: number) => core.search(db, q, k),
    // inbox
    listSuggestions: () => core.listSuggestions(db),
    acceptSuggestion: (id: number, o: { name?: string; description?: string; parentId?: number | null }) => core.acceptSuggestion(db, id, o),
    dismissSuggestion: (id: number) => core.dismissSuggestion(db, id),
    rerouteInbox: () => core.rerouteInbox(db),
    // projects
    listProjects: () => core.listProjects(db),
    getProject: (id: number) => core.getProject(db, id),
    upsertProject: (i: core.UpsertInput) => core.upsertProject(db, i, 'user'),
    setStatus: (id: number, s: string) => core.setStatus(db, id, s, '', 'user'),
    deleteProject: (id: number) => core.deleteProject(db, id),
    listDocs: (projectId: number) => core.listDocs(db, projectId),
    writeDoc: (projectId: number, slot: string, md: string, title?: string) => core.writeDoc(db, projectId, slot, md, { title, actor: 'user' }),
    deleteDoc: (projectId: number, slot: string) => core.deleteDoc(db, projectId, slot),
    applyTemplate: (projectId: number, t: string | number) => core.applyTemplate(db, projectId, t),
    listActivity: (projectId?: number, limit?: number) => core.listActivity(db, projectId, limit),
    logActivity: (projectId: number, text: string) => core.logActivity(db, projectId, 'log', text, 'user'),
    relatedIdeas: (projectId: number, k?: number) => core.relatedIdeas(db, projectId, k),
    // templates
    listTemplates: () => core.listTemplates(db),
    saveTemplate: (name: string, slots: core.TemplateSlot[]) => core.saveTemplate(db, name, slots),
    renameTemplate: (id: number, name: string) => core.renameTemplate(db, id, name),
    deleteTemplate: (id: number) => core.deleteTemplate(db, id),
    // laptop
    scanFolders: (roots: string[], depth?: number) => core.scanFolders(db, roots, depth),
    importProject: (path: string, template?: string) => core.importProject(db, path, { template }),
    // settings
    settings: () => core.allSettings(db),
    setSetting: (k: string, v: string) => core.setSetting(db, k, v),
    counts: () => ({
      inbox: (db.prepare('SELECT count(*) c FROM notes WHERE branch_id IS NULL AND project_id IS NULL').get() as { c: number }).c,
      suggestions: (db.prepare("SELECT count(*) c FROM suggestions WHERE status = 'pending'").get() as { c: number }).c,
      notes: (db.prepare('SELECT count(*) c FROM notes').get() as { c: number }).c,
      projects: (db.prepare('SELECT count(*) c FROM projects').get() as { c: number }).c,
    }),
  };
  return api;
}

export type Api = ReturnType<typeof makeApi>;

export const READ_ONLY = new Set<string>([
  'listBranches', 'listEdges', 'branchPath', 'getNote', 'listNotes', 'search', 'listSuggestions', 'listProjects',
  'getProject', 'listDocs', 'listActivity', 'relatedIdeas', 'listTemplates', 'scanFolders', 'settings', 'counts',
]);
