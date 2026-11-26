// Bundles the MCP server into a single ESM file; native/runtime deps stay external.
import { build } from 'esbuild';

await build({
  entryPoints: ['src/mcp/server.ts'],
  outfile: 'out/mcp/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  packages: 'external',
  logLevel: 'info',
});
