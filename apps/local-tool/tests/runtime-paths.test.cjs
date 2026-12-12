const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { runtimePaths, resolveCookieFile, resolveProfileDir, migrateLocalData } = require('../lib/runtime-paths');
const { createLoginFlow } = require('../lib/feishu-login');

function scenario(name, callback) {
  test(name, async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), '飞书 本机数据-'));
    try { await callback(root, runtimePaths(root)); }
    finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
}

scenario('路径查询没有落盘副作用，默认使用 .local 而保留旧文件读取', (root, p) => {
  assert.equal(resolveCookieFile(root), p.cookieFile);
  assert.equal(resolveProfileDir(root), p.profileDir);
  assert.equal(fs.existsSync(p.localDir), false);
  fs.writeFileSync(p.legacyCookieFile, 'session=legacy');
  fs.mkdirSync(p.legacyProfileDir);
  assert.equal(resolveCookieFile(root), p.legacyCookieFile);
  assert.equal(resolveProfileDir(root), p.legacyProfileDir);
  assert.equal(fs.existsSync(p.localDir), false);
});

scenario('凭据和配置迁移完整且重复执行不覆盖，新路径优先', (root, p) => {
  fs.writeFileSync(p.legacyCookieFile, 'session=legacy');
  fs.mkdirSync(path.join(p.legacyProfileDir, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(p.legacyProfileDir, 'Default/Preferences'), 'profile');
  assert.deepEqual(migrateLocalData(root).map(item => item.status), ['moved', 'moved']);
  assert.equal(fs.readFileSync(p.cookieFile, 'utf8'), 'session=legacy');
  assert.equal(fs.readFileSync(path.join(p.profileDir, 'Default/Preferences'), 'utf8'), 'profile');
  assert.equal(fs.existsSync(p.legacyCookieFile), false);
  assert.equal(fs.existsSync(p.legacyProfileDir), false);
  assert.deepEqual(migrateLocalData(root).map(item => item.status), ['absent', 'absent']);
  fs.writeFileSync(p.legacyCookieFile, 'session=stale');
  fs.mkdirSync(p.legacyProfileDir);
  assert.deepEqual(migrateLocalData(root).map(item => item.status), ['existing', 'existing']);
  assert.equal(fs.readFileSync(p.cookieFile, 'utf8'), 'session=legacy');
  assert.equal(resolveCookieFile(root), p.cookieFile);
  assert.equal(resolveProfileDir(root), p.profileDir);
});

scenario('旧 Cookie 参数在迁移后兼容新路径，自定义文件不被改写', (root, p) => {
  fs.mkdirSync(p.localDir);
  fs.writeFileSync(p.cookieFile, 'session=new');
  assert.equal(resolveCookieFile(root, 'cookie.txt', root), p.cookieFile);
  assert.equal(resolveCookieFile(root, p.legacyCookieFile, root), p.cookieFile);
  const working = path.join(root, '另一个 目录');
  fs.mkdirSync(working);
  assert.equal(resolveCookieFile(working, p.legacyCookieFile, root), p.cookieFile);
  assert.equal(resolveCookieFile(root, '自定义/cookie.txt', root), path.join(root, '自定义/cookie.txt'));
  fs.writeFileSync(p.legacyCookieFile, 'session=explicit');
  assert.equal(resolveCookieFile(root, 'cookie.txt', root), p.legacyCookieFile, '显式存在文件保持精确语义');
});

scenario('浏览器配置锁存在时不移动，Cookie 可独立迁移', (root, p) => {
  fs.writeFileSync(p.legacyCookieFile, 'session=legacy');
  fs.mkdirSync(p.legacyProfileDir);
  fs.writeFileSync(path.join(p.legacyProfileDir, 'SingletonLock'), 'busy');
  const result = migrateLocalData(root);
  assert.equal(result[0].status, 'moved');
  assert.equal(result[1].status, 'fallback');
  assert.equal(resolveProfileDir(root), p.legacyProfileDir);
  assert.equal(fs.existsSync(p.profileDir), false);
});

scenario('迁移重命名失败保留完整旧文件并回退，不删除或覆盖', (root, p) => {
  fs.writeFileSync(p.legacyCookieFile, 'session=legacy');
  const source = fs.readFileSync(path.join(__dirname, '../lib/runtime-paths.js'), 'utf8');
  const context = vm.createContext({ __dirname: path.resolve(__dirname, '../lib'), module: { exports: {} }, require(name) {
    return name === 'fs' ? { ...fs, renameSync() { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); } } : require(name);
  } });
  vm.runInContext(source, context);
  const api = context.module.exports;
  assert.equal(api.migrateLocalData(root, { includeProfile: false })[0].status, 'fallback');
  assert.equal(fs.readFileSync(p.legacyCookieFile, 'utf8'), 'session=legacy');
  assert.equal(api.resolveCookieFile(root), p.legacyCookieFile);
  assert.equal(fs.existsSync(p.cookieFile), false);
});

scenario('登录保存新凭据并使用迁移后的浏览器配置', async (root, p) => {
  fs.mkdirSync(p.legacyProfileDir);
  fs.writeFileSync(path.join(p.legacyProfileDir, 'marker'), 'preserve');
  const browser = new EventEmitter();
  browser.newPage = async () => ({ goto: async () => {} });
  browser.cookies = async () => [{ name: 'session', value: 'TEST' }, { name: '_csrf_token', value: 'CSRF' }];
  browser.close = async () => browser.emit('close');
  let launchPath;
  const flow = createLoginFlow({ rootDir: root, chromiumApi: { launchPersistentContext: async value => { launchPath = value; return browser; } },
    verifyImpl: async () => true, setInterval: () => 1, clearInterval() {} });
  await flow.start('https://example.feishu.cn/wiki/root');
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(launchPath, p.profileDir);
  assert.equal(fs.readFileSync(path.join(p.profileDir, 'marker'), 'utf8'), 'preserve');
  assert.equal(fs.readFileSync(p.cookieFile, 'utf8'), 'session=TEST; _csrf_token=CSRF\n');
  assert.equal(fs.existsSync(p.legacyCookieFile), false);
  assert.equal(flow.snapshot().status, 'authenticated');
  await flow.close();
});
