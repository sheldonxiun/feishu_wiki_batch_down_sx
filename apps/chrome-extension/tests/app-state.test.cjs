const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert/strict');
const test = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8')
  .replace(/^import .*;\r?\n/gm, '')
  .replace(/^syncCurrentPage\(false\);\r?\n/m, '');
const wiki = name => 'https://' + name + '.feishu.cn/wiki/root';
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const parseWikiUrl = input => {
  try {
    const u = new URL(input), token = u.pathname.match(/^\/wiki\/([a-z0-9]+)/i);
    return token ? { host: u.hostname, token: token[1], referer: u.href } : null;
  } catch (_) { return null; }
};
const authenticated = target => ({ ...target, loggedIn: true, authStatus: 'authenticated' });
const tree = title => ({ entries: [{ depth: 0, node: { title, wiki_token: title } }], space: { name: title } });

function harness() {
  const elements = new Map(), listeners = {}, timers = new Map(), opened = [];
  let timerId = 0, onAuthenticated;
  const element = () => ({ value: '', textContent: '', innerHTML: '', style: {}, dataset: {},
    handlers: {}, addEventListener(name, fn) { this.handlers[name] = fn; }, appendChild() {} });
  const el = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const event = name => ({ addListener(fn) { listeners[name] = fn; }, removeListener() {} });
  const sandbox = {
    document: { getElementById: el, createElement: element, addEventListener() {}, hidden: false },
    window: { addEventListener() {} },
    chrome: { cookies: { onChanged: event('cookie') },
      tabs: { onActivated: event('activated'), onUpdated: event('updated') },
      declarativeNetRequest: { updateSessionRules: async () => {} } },
    createLoginWindow(options) { onAuthenticated = options.onAuthenticated;
      return { open: async (target, manual) => { opened.push({ target, manual }); }, authenticated() {}, dispose() {}, pending: false }; },
    defaultSessionTarget: () => ({ host: 'docs.feishu.cn', token: '', referer: 'https://docs.feishu.cn/drive/' }),
    parseWikiUrl, detectSession: async target => authenticated(target),
    loadTree: async () => tree('default'), markSessionInvalid() {},
    isSessionExpired: error => !!(error && (error.authExpired || error.status === 401)),
    findCurrentWikiUrl: async () => '', URL, Date, Map, Set,
    setTimeout(fn, ms) { timers.set(++timerId, { fn, ms }); return timerId; },
    clearTimeout(id) { timers.delete(id); }
  };
  vm.createContext(sandbox);
  vm.runInContext(source + '\nglobalThis.api = {state, refreshSession, loadTreeForUrl, syncCurrentPage, handleSessionError, getQueued: () => loginRefreshUrl};', sandbox);
  return { sandbox, el, listeners, opened, api: sandbox.api,
    authenticated: (...args) => onAuthenticated(...args),
    async tick(ms) {
      for (const [id, timer] of [...timers]) if (timer.ms === ms) { timers.delete(id); timer.fn(); }
      for (let i = 0; i < 12; i++) await Promise.resolve();
    }
  };
}

test('登录状态、旧目录与延后刷新互不干扰', async () => {
  let h = harness();
  h.el('url').value = wiki('a');
  h.sandbox.detectSession = async target => ({ ...target, loggedIn: false, authStatus: 'unauthenticated' });
  await h.api.refreshSession();
  assert.equal(h.el('loginTag').textContent, '未登录/已失效');
  assert.equal(h.opened.length, 0, '首次发现未登录不应自动弹窗');
  await h.api.loadTreeForUrl(wiki('a'), true);
  assert.equal(h.opened.length, 0, '未登录时刷新目录不应自动弹窗');
  assert.match(h.el('log').textContent, /请点「登录飞书」登录/);
  h.api.handleSessionError({ status: 401 });
  assert.equal(h.opened.length, 0, '接口401不应自动弹窗');
  h.listeners.cookie({ cookie: { domain: '.feishu.cn', name: 'session' }, removed: true });
  await h.tick(700);
  assert.equal(h.opened.length, 0, 'Cookie退出同步不应自动弹窗');
  h.el('openLogin').handlers.click();
  assert.equal(h.opened.length, 1, '仅手动点击打开登录窗口');
  assert.equal(h.opened[0].target.referer, wiki('a'));
  assert.equal(h.opened[0].manual, true);
  h.el('url').value = '';
  h.el('openLogin').handlers.click();
  assert.equal(h.opened.length, 2);
  assert.equal(h.opened[1].target.host, 'docs.feishu.cn', '无Wiki也保留手动登录入口');
  assert.equal(h.opened[1].manual, true);

  h = harness();
  await h.authenticated(authenticated(parseWikiUrl(wiki('old'))), wiki('old'));
  assert.equal(h.el('loginTag').textContent, '已登录');
  assert(h.el('loginTag').title.startsWith('docs.feishu.cn'), '清空 Wiki 后不能沿用旧租户身份');
  assert.equal(h.el('openLogin').disabled, true, '已登录时禁用登录按钮');
  h.el('openLogin').handlers.click();
  assert.equal(h.opened.length, 0, '已登录时程序调用点击处理也不应打开窗口');
  h.sandbox.detectSession = async target => ({ ...target, loggedIn: false, authStatus: 'unauthenticated' });
  await h.api.refreshSession();
  assert.equal(h.el('openLogin').disabled, false, '退出后恢复手动登录按钮');
  h.el('openLogin').handlers.click();
  assert.equal(h.opened.length, 1, '退出后可再次手动登录');
  h.sandbox.detectSession = async target => ({ ...target, loggedIn: false, authStatus: 'unknown' });
  await h.api.refreshSession();
  assert.equal(h.el('openLogin').disabled, false, '无法验证时保留手动登录入口');

  h = harness();
  h.el('url').value = wiki('a');
  const a = deferred(), b = deferred();
  h.sandbox.loadTree = session => session.host.startsWith('a.') ? a.promise : b.promise;
  const first = h.api.loadTreeForUrl(wiki('a'), true);
  await h.tick(0);
  h.el('url').value = wiki('b');
  h.el('url').handlers.input();
  const second = h.api.loadTreeForUrl(wiki('b'), true);
  await h.tick(0);
  b.resolve(tree('new'));
  await second;
  a.resolve(tree('old'));
  await first;
  assert.equal(h.api.state.entries[0].node.title, 'new', '旧租户目录完成不能覆盖新输入');
  assert.equal(h.api.state.treeForUrl, wiki('b'));

  // 同一 URL 的重试也必须按请求顺序隔离，失败响应不能把后来的成功变成退出。
  h = harness(); h.el('url').value = wiki('a');
  const older = deferred(); let call = 0;
  h.sandbox.loadTree = () => ++call === 1 ? older.promise : Promise.resolve(tree('latest'));
  const oldRequest = h.api.loadTreeForUrl(wiki('a'), true);
  await h.tick(0);
  await h.api.loadTreeForUrl(wiki('a'), true);
  older.reject(Object.assign(new Error('expired'), { status: 401 }));
  await oldRequest;
  assert.equal(h.el('loginTag').textContent, '已登录');
  assert.equal(h.api.state.entries[0].node.title, 'latest');

  h.el('url').value = '';
  h.el('url').handlers.input();
  assert.equal(h.api.state.entries, null, '清空输入应立即移除旧目录及选择');
  assert.equal(h.el('pickAll').disabled, true);
  await h.tick(600);
  assert(h.el('loginTag').title.startsWith('docs.feishu.cn'));

  h = harness(); h.el('url').value = wiki('a');
  const page = deferred();
  h.sandbox.findCurrentWikiUrl = () => page.promise;
  const follow = h.api.syncCurrentPage(false);
  h.el('url').value = wiki('manual'); h.el('url').handlers.input();
  page.resolve(wiki('a'));
  await follow;
  assert.equal(h.el('url').value, wiki('manual'), '迟到的当前页探测不能覆盖手工输入');

  h = harness(); h.el('url').value = wiki('a');
  const oldIdentity = deferred(); let probes = 0;
  h.sandbox.detectSession = target => ++probes === 1 ? oldIdentity.promise
    : Promise.resolve({ ...target, loggedIn: false, authStatus: 'unauthenticated' });
  const identityRequest = h.api.refreshSession();
  await h.api.refreshSession();
  oldIdentity.resolve(authenticated(parseWikiUrl(wiki('a'))));
  await identityRequest;
  assert.equal(h.el('loginTag').textContent, '未登录/已失效', '同目标旧身份响应不能覆盖退出');

  h = harness(); h.el('url').value = wiki('a');
  const beforeExpiry = deferred();
  h.sandbox.detectSession = () => beforeExpiry.promise;
  const beforeExpiryRequest = h.api.refreshSession();
  h.api.handleSessionError({ status: 401 });
  beforeExpiry.resolve(authenticated(parseWikiUrl(wiki('a'))));
  await beforeExpiryRequest;
  assert.equal(h.el('loginTag').textContent, '未登录/已失效', '已确认401后旧身份响应不可恢复登录');

  h = harness(); h.el('url').value = wiki('a');
  await h.api.loadTreeForUrl(wiki('a'), true);
  h.sandbox.findCurrentWikiUrl = async () => wiki('a');
  h.sandbox.detectSession = async target => ({ ...target, loggedIn: false, authStatus: 'unauthenticated' });
  await h.api.syncCurrentPage(true);
  assert.equal(h.api.state.entries, null, '手动识别同页时退出应清理目录且正常返回');

  h = harness(); h.el('url').value = wiki('a'); h.api.state.running = true;
  h.listeners.cookie({ cookie: { domain: '.feishu.cn', name: 'session' } });
  await h.tick(700);
  assert.equal(h.el('loginTag').textContent, '已登录');
  assert.equal(h.api.getQueued(), wiki('a'), '导出期间登录应延后目录刷新');
  h.sandbox.detectSession = async target => ({ ...target, loggedIn: false, authStatus: 'unauthenticated' });
  h.listeners.cookie({ cookie: { domain: '.feishu.cn', name: 'session' }, removed: true });
  await h.tick(700);
  assert.equal(h.el('loginTag').textContent, '未登录/已失效');
  assert.equal(h.api.getQueued(), '', '退出应取消已排队的登录目录刷新');
  assert.equal(h.opened.length, 0, '导出期间退出也不应自动弹窗');
});

function taskHarness() {
  const h = harness();
  h.el('url').value = wiki('a');
  h.el('concurrency').value = '1';
  h.sandbox.document.querySelectorAll = () => [{ value: 'md' }];
  Object.assign(h.sandbox, {
    loadTree: async () => ({ entries: ['甲', '乙', '丙'].map(title => tree(title).entries[0]) }),
    renumber: entries => entries.map(e => ({ ...e, base: e.node.title })),
    safeName: value => value, mapImageLinks: text => text,
    exportOne: async () => ({ text: async () => '正文' }),
    buildBundle: entries => ({ md: entries.map(e => e.base).join(','), html: '合并' })
  });
  h.api.state.writer = { write: async () => {} };
  return { ...h, start: h.el('start').handlers.click, stop: h.el('stop').handlers.click };
}

test('单篇写入 AbortError 计失败，继续队列且只合并成功文档', async () => {
  const h = taskHarness();
  let merged;
  h.api.state.writer.write = async (file, text) => {
    if (file.endsWith('/甲.md')) throw Object.assign(new Error('写入中断'), { name: 'AbortError' });
    if (file.endsWith('/全部文档.md')) merged = text;
  };
  await h.start();
  assert.equal(h.el('stat').textContent, '已结束（有失败）');
  assert.equal(h.api.state.fails, 1);
  assert.equal(h.api.state.done, 2);
  assert.equal(merged, '乙,丙');
  assert.equal(h.el('bar').style.width, '100%');
});

test('并发停止后不再启动兜底和排队文档，等待在途结束后可重试', async () => {
  const h = taskHarness(), pending = deferred(), both = deferred();
  h.el('concurrency').value = '2';
  const original = h.sandbox.exportOne;
  let calls = 0, fallback = 0;
  h.sandbox.exportOne = () => { if (++calls === 2) both.resolve(); return pending.promise; };
  h.sandbox.extractDocContent = async () => { fallback++; return { md: '正文' }; };
  const running = h.start();
  await both.promise;
  h.stop();
  assert.equal(h.el('stop').disabled, true);
  assert.equal(h.el('start').disabled, true);
  await h.start();
  pending.reject(Object.assign(new Error('不可用'), { unavailable: true }));
  await running;
  assert.equal(fallback, 0);
  assert.equal(calls, 2);
  assert.equal(h.el('stat').textContent, '已停止');
  assert.equal(h.api.state.fails, 0);
  assert.equal(h.api.state.files, 0);
  h.sandbox.exportOne = original;
  await h.start();
  assert.equal(h.api.state.done, 3);
  assert.equal(h.el('stat').textContent, '已完成');
});

test('写入中停止，已写文件数与界面一致，不再合并', async () => {
  const h = taskHarness(), writing = deferred(), finish = deferred();
  const files = [];
  h.api.state.writer.write = async file => { files.push(file); writing.resolve(); await finish.promise; };
  const running = h.start();
  await writing.promise;
  h.stop();
  finish.resolve();
  await running;
  assert.equal(files.length, 1);
  assert.equal(Number(h.el('sFiles').textContent), 1);
  assert.equal(h.el('stat').textContent, '已停止');
  assert.equal(h.el('start').disabled, false);
});
