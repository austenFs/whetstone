// The version must match in package.json and .claude-plugin/plugin.json.
// Claude Code caches installed plugins by plugin.json version, so a bump that
// misses it never reaches users.
import { readFileSync } from 'node:fs';

const read = (f) => JSON.parse(readFileSync(f, 'utf8'));
const pkg = read('package.json').version;
const plugin = read('.claude-plugin/plugin.json').version;
if (pkg !== plugin) {
  console.error(`Version mismatch: package.json ${pkg}, .claude-plugin/plugin.json ${plugin}`);
  process.exit(1);
}
console.log(`Version ${pkg} matches.`);
