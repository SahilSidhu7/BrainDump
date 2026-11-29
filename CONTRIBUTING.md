# Contributing to BrainDump

Thanks for helping. Bug reports, ideas and pull requests are all welcome.

## Reporting a bug

Open an issue with:

- what you did, what you expected, and what happened instead
- your Windows version and BrainDump version (Settings → Updates)
- any error text (Ctrl+Shift+I opens the developer console in the app)

Please don't attach your `braindump.db`; it holds your notes.

## Working on the code

```powershell
npm install
npm run dev        # app with hot reload
npm test           # vitest under Electron's Node
npm run typecheck
npm run mcp:smoke  # end-to-end check of the MCP server
```

The layout is described in the README. Logic that both the app and the MCP server use lives in `src/core/`, which must not import Electron.

Before you open a pull request:

1. Keep the change focused on one thing.
2. Run `npm test` and `npm run typecheck`.
3. If you change filing (`src/core/router.ts`) or the Auto type (`src/core/kind.ts`), add cases to the tests in `tests/`.
4. Describe what changed and how you checked it.

By sending a contribution you agree that it is licensed under the Apache License 2.0, like the rest of the project.
