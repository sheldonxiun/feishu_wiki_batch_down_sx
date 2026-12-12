const { spawnSync } = require('node:child_process');
const path = require('node:path');

// npm lifecycle supplies its JS entry point: avoid a shell and preserve paths with spaces.
const npm = process.env.npm_execpath;
if (!npm) throw new Error('请通过 npm run setup 安装，或在 apps/local-tool/ 下运行 npm ci 安装依赖');
const result = spawnSync(process.execPath, [npm, 'ci', '--prefix', path.resolve(__dirname, '../apps/local-tool')], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status === null ? 1 : result.status;
