// Runs a Node script using Electron's bundled Node so native modules match the app's ABI.
import { spawn } from 'node:child_process';
import electron from 'electron';
const child = spawn(electron, process.argv.slice(2), {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
});
child.on('exit', (code) => process.exit(code ?? 0));
