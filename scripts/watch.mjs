// Rebuild dist/ on change: runs the Node (daemon, hooks, CLI) and web TypeScript
// projects in watch mode side by side. Ctrl+C stops both.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
const projects = ['tsconfig.json', 'tsconfig.web.json'];

const children = projects.map((p) =>
  spawn(process.execPath, [tsc, '-p', p, '--watch', '--preserveWatchOutput'], { stdio: 'inherit' }),
);

const stop = () => {
  for (const c of children) c.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const c of children) c.on('exit', (code) => code && stop());
