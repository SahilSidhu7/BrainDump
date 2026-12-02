# BrainDump

[![License: Apache 2.0](https://img.shields.io/badge/license-Apache%202.0-141414)](LICENSE)
[![Latest release](https://img.shields.io/github/v/release/SahilSidhu7/BrainDump?color=141414)](https://github.com/SahilSidhu7/BrainDump/releases/latest)
[![Website](https://img.shields.io/badge/site-braindump.sahilsidhu.pro-141414)](https://braindump.sahilsidhu.pro)

**[Download for Windows](https://github.com/SahilSidhu7/BrainDump/releases/latest/download/BrainDump-Setup.exe)** · [Watch the demo](https://github.com/SahilSidhu7/BrainDump/releases/download/v0.1.0/braindump-demo.mp4) · [Website](https://braindump.sahilsidhu.pro) · [Report a bug](https://github.com/SahilSidhu7/BrainDump/issues)

[![Watch the 1-minute BrainDump demo](docs/demo-preview.jpg)](https://github.com/SahilSidhu7/BrainDump/releases/download/v0.1.0/braindump-demo.mp4)

<sub>Click to watch the 1-minute demo (MP4, 19 MB), recorded from the real app.</sub>

A local desktop "second brain". It files everything you write into a graph of topics by meaning, and it keeps a project board that Claude maintains for you over MCP.

- **Capture anything:** type a note in the app or press **Ctrl+Shift+Space** from anywhere. A local embedding model files it into the best matching branch, or into the Inbox if nothing fits.
- **Graph of branches:** each branch has a name and a description, and you can nest branches. New notes are matched against the description and against the notes already in each branch. Dashed links connect branches that notes often sit between.
- **Inbox and suggestions:** when several Inbox notes are about the same thing, BrainDump proposes a new branch for them. Accept it, rename it, or dismiss it.
- **Project notes:** a note that names a project ("BrainDump: code-sign the installer") is linked to it automatically, or pick the project yourself. Project notes stay with the project (its Notes panel) instead of the Inbox, and only also go into a branch on a strong match. Inbox notes can be moved onto a project with *Link to project*.
- **Projects without upkeep:** every project has a status (idea, planning, active, paused, done or archived), template files (idea-raw, plan, tech-stack, how-it-works and any others you add), an activity log, and "related ideas" pulled from your graph. Claude keeps this up to date through MCP.
- **Templates:** define your own sets of files, for example *Research* = question, sources, findings.
- **Laptop scan:** finds git repos and projects (package.json, pyproject, Cargo, go.mod, ...) and imports their README and detected tech stack.
- **Auto type:** captures default to *Auto*, which marks each one as a note, idea, task or log from its wording and meaning (you can still pick one by hand, or start with `idea:`, `todo:` and so on).
- **Paper or Ink:** a black-and-white notebook look, with a Paper (light) / Ink (dark) switch at the bottom of the sidebar. The first time, it follows your system theme.
- **Cheap on credits:** embedding, search and filing all run locally and for free. The MCP tools return short summaries and only send full file bodies when Claude asks for them.

Everything is stored locally in one SQLite file (`%USERPROFILE%\.braindump\braindump.db`; versions before 0.1.6 used `%APPDATA%\BrainDump`, and the app moves it on first launch) using sqlite-vec for vectors. The embedding model is `bge-base-en-v1.5`, which runs on your CPU. It downloads once, about 440 MB, then works offline.

## Install

Download **BrainDump-Setup.exe** from the [latest release](https://github.com/SahilSidhu7/BrainDump/releases/latest) and run it. It installs for your user only, so no admin rights are needed. The installer isn't code-signed yet, so Windows SmartScreen may warn you: choose **More info → Run anyway**. BrainDump then keeps itself up to date from GitHub Releases.

## Run from source

```powershell
npm install
npm run dev        # app with hot reload (also builds the MCP server)
```

Or `npm run build` followed by `npm start`. Closing the window keeps BrainDump in the tray. Use the tray menu's **Quit** to exit.

## Install and updates

`npm run dist` builds the Windows installer in `dist/`: `BrainDump-Setup.exe`, plus `latest.yml` and a `.blockmap` used for updates. The installer is per-user (no admin rights), lets you pick the folder, and adds Start menu and desktop shortcuts. It is not code-signed, so Windows SmartScreen will warn on first run (More info → Run anyway).

**Shipping an update:**

1. Bump `version` in `package.json`, then run `npm run dist`.
2. Create a GitHub release tagged `v<version>` and attach `dist/latest.yml`, `dist/BrainDump-Setup.exe` and `dist/BrainDump-Setup.exe.blockmap`:
   `gh release create v<version> dist/latest.yml dist/BrainDump-Setup.exe dist/BrainDump-Setup.exe.blockmap --generate-notes`

Installed apps read `releases/latest/download/latest.yml` from this repo. A fork can point at its own feed, either by changing `DEFAULT_FEED` in `src/main/updates.ts` or by setting **Settings → Updates → Update source** to any web folder holding those three files.

With *Check for updates automatically* on (the default), BrainDump checks 15 seconds after it starts and then every 6 hours. When a new version is out, a card appears in the sidebar and the tray shows a notification. *Update* downloads it in the background; *Restart* installs it and reopens the app. You can also check by hand, read the release notes, or skip a version in Settings. If you don't press Restart, the update installs the next time you quit.

To try the flow without installing: `BD_UPDATE_DEV=1 npm run dev` (uses `dev-app-update.yml`).

## Connect Claude

Build first (`npm run build`), then open **Settings → Connect Claude**:

- **Claude Desktop:** click *Add to Claude Desktop*, which merges an entry into `claude_desktop_config.json` and keeps a `.bak` copy. Then restart Claude Desktop.
- **Claude Code:** copy the `claude mcp add braindump ...` command shown there and run it once.

The MCP server is a separate process that uses the same database, so the app doesn't need to be open. In the installed app, Claude runs it from a private per-version copy in `%LOCALAPPDATA%\BrainDump\mcp-runtime`, so updates never have to close Claude's connection; the app repoints Claude Desktop and Claude Code to the new copy after each update. When the app *is* open, changes Claude makes appear within a second.

Things to say to Claude:

- "Save this idea to BrainDump: ..." (`capture_note`)
- "What's the status of my projects?" (`list_projects`)
- "I finished auth on Weather bot. Mark it active and log it." (`set_status`, `log_activity`)
- "Write the tech stack and how-it-works for this repo into BrainDump." (`write_project_doc`)
- "Scan C:\Projs and add my projects." (`scan_folders`, `import_project`)
- "What ideas do I have that relate to Portfolio site?" (`related_ideas`)
- "Review my BrainDump inbox and organise it." (`review_inbox`, `accept_suggestion`, `create_branch`)
- The **project_checkin** and **import_my_projects** prompts run these routines with as few calls as possible.

Full tool list: `capture_note`, `search`, `get_note`, `list_branches`, `create_branch`, `update_branch`, `move_note`, `link_note`, `review_inbox`, `accept_suggestion`, `list_projects`, `get_project`, `upsert_project`, `write_project_doc`, `set_status`, `log_activity`, `related_ideas`, `list_templates`, `save_template`, `scan_folders`, `import_project`.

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

The website (https://braindump.sahilsidhu.pro) lives in `site/`: a static `index.html` with screenshots, `sitemap.xml`, `robots.txt` and Cloudflare Pages `_headers`. Preview it with `node scripts/serve-site.mjs` (http://localhost:4321) and deploy it with `npm run site:deploy`.

```
src/core/      shared logic (no Electron): db, embed, graph, router, notes, projects, templates, scanner, maintenance
src/main/      Electron main: windows, tray, global shortcut, IPC, MCP registration, live refresh
src/preload/   bridge exposed to the UI as window.bd
src/renderer/  React UI (Capture, Graph, Inbox, Projects, Search, Templates, Settings, quick-capture window)
src/mcp/       MCP server (bundled to out/mcp/server.mjs, run with Electron in node mode)
```

The native modules (better-sqlite3, onnxruntime) are built for Electron's ABI, so tests and the MCP server run with `ELECTRON_RUN_AS_NODE=1` through Electron's binary instead of your system Node.

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[Apache License 2.0](LICENSE). Copyright 2026 Sahil Sidhu.
