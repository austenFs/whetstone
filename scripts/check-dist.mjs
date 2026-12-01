// Fail if the committed dist/ differs from a fresh build of src/.
// Plugins install straight from git, so a stale dist/ ships old code.
// Run after `npm run build`.
import { execFileSync } from 'node:child_process';

const out = execFileSync('git', ['status', '--porcelain', '--', 'dist'], { encoding: 'utf8' }).trim();
if (out) {
  console.error(out);
  console.error("dist/ is out of date. Run 'npm run build' and commit the result.");
  process.exit(1);
}
console.log('dist/ is up to date.');
