// Explicit opt-in smoke test: no target or credentials are committed.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { parseWikiTarget, verifySession } = require('../apps/local-tool/lib/feishu-login');
const { redact } = require('../apps/local-tool/lib/redact');
const { resolveCookieFile } = require('../apps/local-tool/lib/runtime-paths');
const root = path.resolve(__dirname, '..');
(async () => {
  const target = parseWikiTarget(process.argv[2]);
  if (!target) throw new Error('请显式提供授权测试的 Wiki 链接');
  const resultDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-live-audit-'));
  const cookieFile = resolveCookieFile(root);
  const valid = await verifySession(target, fs.readFileSync(cookieFile, 'utf8').trim(), fetch);
  console.log('身份校验:', valid === true ? '已登录' : valid === false ? '已失效' : '暂无法验证');
  function run(script, args) {
    const result = spawnSync(process.execPath, [path.join(root, script), ...args], { cwd: root, encoding: 'utf8', timeout: 180000 });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(redact(result.stderr + '\n' + result.stdout));
    return result;
  }
  const tree = JSON.parse(run('apps/local-tool/feishu-wiki-dl.js', ['--url', target.referer, '--cookie', cookieFile, '--list']).stdout);
  fs.writeFileSync(path.join(resultDirectory, 'tree.json'), JSON.stringify(tree));
  console.log('目录篇数:', tree.entries.length);
  console.log('临时验收目录:', resultDirectory);
  if (valid !== true) throw new Error('目录读取完成，但真实身份尚未验证，暂停导出');
  const selected = tree.entries.find(entry => entry.wiki === target.token) || tree.entries.find(entry => !entry.hasKids) || tree.entries[0];
  if (!selected) throw new Error('没有可测试文档');
  const exported = run('apps/local-tool/feishu-wiki-dl.js', ['--url', target.referer, '--cookie', cookieFile, '--only', selected.wiki, '--formats', 'md,html,pdf', '--out', resultDirectory, '--concurrency', '1']);
  const directories = fs.readdirSync(resultDirectory).filter(name => name.startsWith('wiki-'));
  if (directories.length !== 1) throw new Error('未生成唯一导出目录');
  const output = path.join(resultDirectory, directories[0]);
  if (fs.existsSync(path.join(output, '_failed.json'))) throw new Error('存在导出失败项：' + redact(exported.stdout));
  run('apps/local-tool/build-bundle.js', ['--out', output]);
  for (const relative of ['md/全部文档.md', 'html/index.html', 'pdf/全部文档.pdf']) {
    const file = path.join(output, relative);
    if (!fs.existsSync(file) || !fs.statSync(file).size) throw new Error('缺少合并产物: ' + relative);
  }
  console.log('PASS 真实接口：身份、目录、单篇三格式、自动资源与独立合并');
})().catch(error => { console.error(redact(error.message)); process.exitCode = 1; });
