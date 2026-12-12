const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
// Enumerate explicitly: Node 20 and Windows do not consistently expand shell globs.
const files = ['apps/local-tool/tests', 'apps/chrome-extension/tests', 'scripts/tests']
  .flatMap(directory => fs.readdirSync(path.join(root, directory)).filter(file => file.endsWith('.test.cjs')).map(file => path.join(directory, file)));
const result = spawnSync(process.execPath, ['--test', ...files], { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status === null ? 1 : result.status;
