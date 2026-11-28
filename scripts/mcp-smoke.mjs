// End-to-end check of the MCP server: spawns it, calls the main tools, prints results.
// Usage: node scripts/mcp-smoke.mjs   (uses a throwaway DB in the OS temp dir)
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import electron from 'electron';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bd-mcp-'));
const transport = new StdioClientTransport({
  command: electron,
  args: ['out/mcp/server.mjs'],
  env: {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    BRAINDUMP_HOME: home,
    BRAINDUMP_MODELS: path.join(process.env.APPDATA, 'BrainDump', 'models'),
  },
  stderr: 'inherit',
});
const client = new Client({ name: 'smoke', version: '1' });
await client.connect(transport);

const tools = await client.listTools();
console.log('tools:', tools.tools.map((t) => t.name).join(', '));
const call = async (name, args = {}) => {
  const r = await client.callTool({ name, arguments: args });
  console.log(`\n> ${name} ${JSON.stringify(args)}\n${r.content.map((c) => c.text).join('\n')}`);
  return r;
};

await call('create_branch', { name: 'Web dev', description: 'websites, frontend, CSS, React, HTML' });
await call('capture_note', { text: 'Use CSS grid for the dashboard layout instead of flexbox' });
// Auto type: no kind given, so it is detected from the text.
for (const text of ['Renew the domain before it expires on Friday', 'An app that turns voice memos into branch notes', 'Shipped the update checker today', 'bge-base embeddings are 768-dimensional']) {
  const r = await call('capture_note', { text });
  const id = /#(\d+)/.exec(r.content[0].text)?.[1];
  if (id) await call('get_note', { id: Number(id) });
}
await call('search', { query: 'voice memo app' });
await call('review_inbox');
await call('upsert_project', { name: 'BrainDump', summary: 'Second brain + project tracker', status: 'planning' });
await call('write_project_doc', { project: 'braindump', slot: 'tech-stack', markdown: 'Electron, SQLite, sqlite-vec' });
await call('set_status', { project: 'BrainDump', status: 'active', reason: 'MVP started' });
await call('log_activity', { project: 'BrainDump', text: 'Added installer and auto-updates' });
await call('get_project', { project: 'BrainDump', slots: ['tech-stack'] });
await call('related_ideas', { project: 'BrainDump', k: 3 });
await call('scan_folders', { roots: [path.resolve('..')], depth: 1 });
await call('list_projects');
await call('list_branches');
const prompts = await client.listPrompts();
console.log('\nprompts:', prompts.prompts.map((p) => p.name).join(', '));
await client.close();
fs.rmSync(home, { recursive: true, force: true });
