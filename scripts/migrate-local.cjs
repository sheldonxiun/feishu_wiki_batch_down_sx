const fs = require('node:fs');
const path = require('node:path');
const { migrateLocalData } = require('../apps/local-tool/lib/runtime-paths');
const root = path.resolve(__dirname, '..');

function collect(rootDir) {
  const result = migrateLocalData(rootDir);
  for (const [kind, from, to] of [
    ['log', 'debug.log', '.local/logs/debug.log'],
    ['screenshots', '.screenshot', '.local/screenshots']
  ]) {
    const source = path.join(rootDir, from);
    const destination = path.join(rootDir, to);
    let status = 'absent';
    if (fs.existsSync(source)) {
      status = 'existing';
      if (!fs.existsSync(destination)) {
        try {
          fs.mkdirSync(path.dirname(destination), { recursive: true });
          fs.renameSync(source, destination);
          status = 'moved';
        } catch (_) { status = 'fallback'; }
      }
    }
    result.push({ kind, status });
  }
  return result;
}
if (require.main === module) {
  for (const item of collect(root)) console.log(item.kind + ': ' + item.status);
  console.log('本机数据目录: .local/；已存在目标不会覆盖，迁移失败保留原数据。');
}
module.exports = { collect };
