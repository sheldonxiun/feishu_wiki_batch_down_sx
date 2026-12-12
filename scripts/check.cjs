const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status || 1);
}
function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (/\.(js|cjs)$/.test(file) && entry.name !== 'markdown-it.min.js') run(process.execPath, ['--check', file]);
  }
}
for (const directory of ['apps', 'scripts']) walk(path.join(root, directory));
const { checkDocs, checkContracts, checkResources } = require('./project-checks.cjs');
checkDocs(root);
checkContracts(root);
checkResources(root);
run('git', ['diff', '--check']);
