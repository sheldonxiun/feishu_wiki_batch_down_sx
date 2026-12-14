const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');

const entry = path.resolve(__dirname, '../ui-server.js');
const originalRequire = createRequire(entry);
function harness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-service-'));
  const tool = path.join(root, 'apps/local-tool');
  fs.mkdirSync(tool, { recursive: true });
  for (const script of ['feishu-wiki-dl.js', 'build-bundle.js']) fs.writeFileSync(path.join(tool, script), '// fixture');
  const calls = [], execCalls = [];
  const server = new EventEmitter();
  server.listen = () => {};
  let requestHandler;
  const context = vm.createContext({
    require: name => {
      if (name === 'http') return { createServer: handler => { requestHandler = handler; return server; } };
      if (name === './lib/feishu-login') return { createLoginFlow: () => ({ refreshSession: async () => {}, snapshot: () => ({}), close: async () => {}, start: async () => ({ ok: true }), cancel: async () => ({ ok: true }) }) };
      if (name === 'child_process') return {
        spawn(command, args, options) {
          const child = new EventEmitter();
          child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 42;
          child.kill = signal => { child.signal = signal; };
          calls.push({ command, args: Array.from(args), options, child });
          return child;
        },
        execFile(command, args, options, callback) { execCalls.push({ command, args: Array.from(args), options, callback }); }
      };
      return originalRequire(name);
    },
    __dirname: tool,
    process: { argv: ['node', entry, '--no-open'], execPath: process.execPath, platform: 'linux', on() {} },
    console: { log() {}, error() {} }, URL, Buffer, setTimeout
  });
  vm.runInContext(fs.readFileSync(entry, 'utf8') + '\nglobalThis.api = {handleRun,handleTree,handleBundle,handleOpen,startJob,stopJob,jobBrief,getJob:()=>job};', context);
  return { root, calls, execCalls, api: context.api, requestHandler, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}
function scenario(name, callback) {
  test(name, async () => { const h = harness(); try { await callback(h); } finally { h.cleanup(); } });
}
const valid = { url: 'https://example.feishu.cn/wiki/root', formats: ['pdf'] };

scenario('服务拒绝缺链接、格式、错误链接及未登录，且不启动任务', h => {
  assert.match(h.api.handleRun({}).error, /Wiki/);
  assert.match(h.api.handleRun({ url: valid.url }).error, /格式/);
  assert.match(h.api.handleRun({ ...valid, url: 'invalid' }).error, /链接格式/);
  assert.match(h.api.handleRun(valid).error, /登录/);
  assert.equal(h.calls.length, 0);
  assert.match(h.api.stopJob().error, /没有运行/);
  assert.match(h.api.handleBundle({}).error, /没有可合并/);
  assert.match(h.api.handleOpen({ path: '../outside' }).error, /仓库内/);
});

scenario('服务运行补齐md、限制并发、保留选择，拒绝重复任务', h => {
  fs.writeFileSync(path.join(h.root, 'cookie.txt'), 'session=test; _csrf_token=test');
  assert.equal(h.api.handleRun({ ...valid, concurrency: 99, only: ['second', 3] }).ok, true);
  const args = h.calls[0].args;
  assert.equal(args[args.indexOf('--formats') + 1], 'pdf,md');
  assert.equal(args[args.indexOf('--concurrency') + 1], '3');
  assert.equal(args[args.indexOf('--only') + 1], 'second');
  assert.match(h.api.handleRun(valid).error, /已有任务/);
  assert.equal(h.calls.length, 1);
});

scenario('服务优先使用 .local 凭据，根目录旧凭据仍可并存', h => {
  fs.mkdirSync(path.join(h.root, '.local'));
  fs.writeFileSync(path.join(h.root, '.local/cookie.txt'), 'session=new; _csrf_token=new');
  fs.writeFileSync(path.join(h.root, 'cookie.txt'), 'legacy-invalid');
  assert.equal(h.api.handleRun(valid).ok, true);
  const args = h.calls[0].args;
  assert.equal(path.resolve(h.root, args[args.indexOf('--cookie') + 1]), path.join(h.root, '.local/cookie.txt'));
});

scenario('停止任务终止子进程，不执行自动合并，保留已写产物', h => {
  const output = path.join(h.root, 'out/wiki/run/md');
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, '_tree.json'), '[]');
  fs.writeFileSync(path.join(output, '01-正文.md'), '# 保留');
  h.api.startJob('download', 'feishu-wiki-dl.js', [], 'test', { autoBundle: true, outDir: 'out/wiki/run' });
  assert.equal(h.api.stopJob().ok, true);
  assert.equal(h.calls[0].child.signal, 'SIGTERM');
  h.calls[0].child.emit('close', 0);
  assert.equal(h.api.jobBrief().status, 'stopped');
  assert.equal(h.calls.length, 1);
  assert.equal(fs.readFileSync(path.join(output, '01-正文.md'), 'utf8'), '# 保留');
});

scenario('任务非零、进程错误及缺清单均结束为error，旧子进程事件不污染新任务', h => {
  const md = path.join(h.root, 'out/wiki/run/md');
  fs.mkdirSync(md, { recursive: true });
  fs.writeFileSync(path.join(md, '_tree.json'), '[]');
  h.api.startJob('download', 'feishu-wiki-dl.js', [], 'first', { autoBundle: true, outDir: 'out/wiki/run' });
  h.calls[0].child.stderr.emit('data', Buffer.from('cookie: session=SECRET\n'));
  h.calls[0].child.emit('close', 2);
  assert.equal(h.calls.length, 1, '已写清单但分篇失败，不自动合并');
  assert.equal(h.api.jobBrief().status, 'error');
  assert(!JSON.stringify(h.api.getJob().lines).includes('SECRET'));
  h.api.startJob('download', 'feishu-wiki-dl.js', [], 'second', { autoBundle: true });
  h.calls[0].child.stdout.emit('data', Buffer.from('[8/8] stale\n'));
  assert.equal(h.api.jobBrief().progress.done, 0);
  h.calls[1].child.emit('close', 0);
  assert.equal(h.api.jobBrief().status, 'error');
  assert(JSON.stringify(h.api.getJob().lines).includes('缺少 md/_tree.json'));
  h.api.startJob('download', 'feishu-wiki-dl.js', [], 'third');
  h.calls[2].child.emit('error', new Error('spawn failure'));
  h.calls[2].child.emit('close', 0);
  assert.equal(h.api.jobBrief().status, 'error');
});

scenario('目录 API 使用list并解析成功、超时、无效JSON和脱敏错误', async h => {
  assert.match((await h.api.handleTree({})).error, /Wiki/);
  fs.writeFileSync(path.join(h.root, 'cookie.txt'), 'session=test; _csrf_token=test');
  let pending = h.api.handleTree({ url: valid.url });
  assert(h.execCalls[0].args.includes('--list'));
  h.execCalls[0].callback(null, JSON.stringify({ entries: [{ wiki: 'root' }] }), '');
  assert.equal((await pending).data.entries[0].wiki, 'root');
  pending = h.api.handleTree({ url: valid.url });
  h.execCalls[1].callback({ code: 'ETIMEDOUT' }, '', '');
  assert.match((await pending).error, /超时/);
  pending = h.api.handleTree({ url: valid.url });
  h.execCalls[2].callback(null, 'not-json', '');
  assert.match((await pending).error, /解析失败/);
  pending = h.api.handleTree({ url: valid.url });
  h.execCalls[3].callback(new Error('failed'), '', 'ERROR: failed session=SECRET');
  assert(!(await pending).error.includes('SECRET'));
});

scenario('HTTP 登录接口拒绝外站来源，未知路由和方法有明确状态', async h => {
  function request(method, url, origin, body = {}) {
    return new Promise(resolve => {
      const req = new EventEmitter();
      Object.assign(req, { method, url, headers: { origin } });
      const res = { writeHead(status, headers) { this.status = status; this.headers = headers; }, end(value) { resolve({ status: this.status, value: String(value || '') }); } };
      h.requestHandler(req, res);
      req.emit('data', Buffer.from(JSON.stringify(body))); req.emit('end');
    });
  }
  assert.equal((await request('POST', '/api/login', 'https://outside.example')).status, 403);
  assert.equal((await request('POST', '/api/login', 'http://127.0.0.1:7788', { action: 'cancel' })).status, 200);
  assert.equal((await request('POST', '/unknown')).status, 404);
  assert.equal((await request('PUT', '/')).status, 405);
});
