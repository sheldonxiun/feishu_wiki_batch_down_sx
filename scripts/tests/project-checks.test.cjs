const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { checkDocs, checkContracts, checkResources } = require('../project-checks.cjs');

function fixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'project-gates-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return { directory, write(file, content) {
    const target = path.join(directory, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  } };
}

test('文档门禁检查中文、空格、重复标题、引用式链接和图片，忽略代码示例', t => {
  const { directory, write } = fixture(t);
  write('README.md', '[入口](<docs/测试 文档.md#标题-1>)正文\n[图片][pic]\n[pic]: docs/picture.png\n\n```md\n[示例](不存在.md)\n```');
  write('docs/测试 文档.md', '# 标题\n# 标题\n');
  write('docs/picture.png', 'fixture');
  assert.doesNotThrow(() => checkDocs(directory));
  write('docs/测试 文档.md', '# 标题\n');
  assert.throws(() => checkDocs(directory), /标题锚点不存在/);
  write('README.md', '<img src="docs/missing.png">');
  assert.throws(() => checkDocs(directory), /目标不存在/);
});

test('源码资源门禁能发现模块、网页、样式和原静态路径的缺失', t => {
  const { directory, write } = fixture(t);
  write('apps/local-tool/main.js', "require('./lib/module');");
  write('apps/local-tool/lib/module.js', 'module.exports = {};');
  write('apps/local-tool/ui/index.html', '<link href="main.css"><img src="/files/apps/chrome-extension/icons/icon.svg">');
  write('apps/local-tool/ui/main.css', 'body { background: url(image.svg); }');
  write('apps/local-tool/ui/image.svg', '<svg/>');
  write('apps/chrome-extension/icons/icon.svg', '<svg/>');
  assert.doesNotThrow(() => checkResources(directory));
  write('apps/local-tool/main.js', "import thing from './missing.js';");
  assert.throws(() => checkResources(directory), /missing.js/);
  write('apps/local-tool/main.js', "require('./lib/module');");
  write('apps/local-tool/ui/main.css', 'body { background: url(missing.svg); }');
  assert.throws(() => checkResources(directory), /missing.svg/);
});

test('版本门禁拒绝应用版本或依赖锁文件漂移', t => {
  const { directory, write } = fixture(t);
  const root = path.resolve(__dirname, '../..');
  for (const file of ['package.json', 'apps/local-tool/package.json', 'apps/local-tool/package-lock.json',
    'apps/chrome-extension/package.json', 'apps/chrome-extension/manifest.json']) {
    write(file, fs.readFileSync(path.join(root, file)));
  }
  for (const folder of ['apps/chrome-extension']) {
    const manifest = JSON.parse(fs.readFileSync(path.join(directory, folder, 'manifest.json')));
    for (const file of [manifest.background.service_worker, manifest.side_panel.default_path, ...Object.values(manifest.icons)]) {
      write(folder + '/' + file, fs.readFileSync(path.join(root, folder, file)));
    }
  }
  assert.doesNotThrow(() => checkContracts(directory));
  write('apps/chrome-extension/icons/icon-16.png', 'invalid');
  assert.throws(() => checkContracts(directory), /图标尺寸不符/);
  write('apps/chrome-extension/icons/icon-16.png', fs.readFileSync(path.join(root, 'apps/chrome-extension/icons/icon-16.png')));
  const pkg = JSON.parse(fs.readFileSync(path.join(directory, 'apps/local-tool/package.json')));
  pkg.dependencies.playwright = '0.0.0';
  write('apps/local-tool/package.json', JSON.stringify(pkg));
  assert.throws(() => checkContracts(directory), /锁文件与包配置不一致/);
  pkg.version = '0.0.0';
  write('apps/local-tool/package.json', JSON.stringify(pkg));
  assert.throws(() => checkContracts(directory), /包版本不一致/);
});

test('工程门禁拒绝旧目录重新出现', t => {
  const { directory, write } = fixture(t);
  for (const legacy of ['tool', 'chrome-extension']) {
    write(legacy + '/stale.txt', 'stale');
    assert.throws(() => checkContracts(directory), /禁止旧目录/);
    fs.rmSync(path.join(directory, legacy), { recursive: true });
  }
});
