# BrainDump

A local desktop "second brain". It files everything you write into a graph of topics by meaning, and it keeps a project board that Claude maintains for you over MCP.

- **Capture anything:** type a note in the app or press **Ctrl+Shift+Space** from anywhere. A local embedding model files it into the best matching branch, or into the Inbox if nothing fits.
- **Graph of branches:** each branch has a name and a description, and you can nest branches. New notes are matched against the description and against the notes already in each branch. Dashed links connect branches that notes often sit between.
- **Inbox and suggestions:** when several Inbox notes are about the same thing, BrainDump proposes a new branch for them. Accept it, rename it, or dismiss it.
- **Projects without upkeep:** every project has a status (idea, planning, active, paused, done or archived), template files (idea-raw, plan, tech-stack, how-it-works and any others you add), an activity log, and "related ideas" pulled from your graph. Claude keeps this up to date through MCP.
- **Templates:** define your own sets of files, for example *Research* = question, sources, findings.
- **Laptop scan:** finds git repos and projects (package.json, pyproject, Cargo, go.mod, ...) and imports their README and detected tech stack.
- **Cheap on credits:** embedding, search and filing all run locally and for free. The MCP tools return short summaries and only send full file bodies when Claude asks for them.

Everything is stored locally in one SQLite file (`%APPDATA%\BrainDump\braindump.db`) using sqlite-vec for vectors. The embedding model is `bge-base-en-v1.5`, which runs on your CPU. It downloads once, about 440 MB, then works offline.

## Run it

```powershell
npm install
npm run dev        # app with hot reload (also builds the MCP server)
```

Or `npm run build` followed by `npm start`. Closing the window keeps BrainDump in the tray. Use the tray menu's **Quit** to exit.

## Connect Claude

Build first (`npm run build`), then open **Settings → Connect Claude**:

- **Claude Desktop:** click *Add to Claude Desktop*, which merges an entry into `claude_desktop_config.json` and keeps a `.bak` copy. Then restart Claude Desktop.
- **Claude Code:** copy the `claude mcp add braindump ...` command shown there and run it once.

The MCP server is a separate process that uses the same database, so the app doesn't need to be open. When the app *is* open, changes Claude makes appear within a second.

Things to say to Claude:

- "Save this idea to BrainDump: ..." (`capture_note`)
- "What's the status of my projects?" (`list_projects`)
- "I finished auth on Weather bot. Mark it active and log it." (`set_status`, `log_activity`)
- "Write the tech stack and how-it-works for this repo into BrainDump." (`write_project_doc`)
- "Scan C:\Projs and add my projects." (`scan_folders`, `import_project`)
- "What ideas do I have that relate to Portfolio site?" (`related_ideas`)
- "Review my BrainDump inbox and organise it." (`review_inbox`, `accept_suggestion`, `create_branch`)
- The **project_checkin** and **import_my_projects** prompts run these routines with as few calls as possible.

Full tool list: `capture_note`, `search`, `get_note`, `list_branches`, `create_branch`, `update_branch`, `move_note`, `review_inbox`, `accept_suggestion`, `list_projects`, `get_project`, `upsert_project`, `write_project_doc`, `set_status`, `log_activity`, `related_ideas`, `list_templates`, `save_template`, `scan_folders`, `import_project`.

## How filing works

For a new note, every branch gets a score:

```
score = max( similarity(note, branch description),
             mean similarity to the branch's 2 nearest notes - noteOffset )
```

1. If the best score is below **autoThreshold** (0.40), the note goes to the **Inbox**.
2. **Specificity must be earned:** a note goes into a child branch only if the child beats its parent by **minGap** (0.03).
3. **Ambiguity:** if an unrelated branch is within `minGap` of the winner, the note goes to their common parent, or to the Inbox if they share none. Scores above **strongThreshold** (0.55) skip this check.
4. Unrelated branches within **relatedMargin** get a "related" cross-link in the graph.
5. Inbox notes that are similar to each other (above **clusterThreshold**, at least **clusterMin** of them) produce a new-branch suggestion.

You can tune the thresholds in Settings. The values were chosen by benchmarking on the labelled set in `tests/router.test.ts`.

If the embedding model ever changes, the app re-embeds everything automatically on startup (`ensureIndex`).

## Development

```powershell
npm test           # vitest, run under Electron's Node so native modules match
npm run typecheck
npm run mcp:smoke  # spawns the MCP server against a temp DB and calls the main tools
npm run dist       # Windows installer via electron-builder
```

```
src/core/      shared logic (no Electron): db, embed, graph, router, notes, projects, templates, scanner, maintenance
src/main/      Electron main: windows, tray, global shortcut, IPC, MCP registration, live refresh
src/preload/   bridge exposed to the UI as window.bd
src/renderer/  React UI (Capture, Graph, Inbox, Projects, Search, Templates, Settings, quick-capture window)
src/mcp/       MCP server (bundled to out/mcp/server.mjs, run with Electron in node mode)
```

The native modules (better-sqlite3, onnxruntime) are built for Electron's ABI, so tests and the MCP server run with `ELECTRON_RUN_AS_NODE=1` through Electron's binary instead of your system Node.
