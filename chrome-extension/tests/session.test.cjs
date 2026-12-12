const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

function loadModule(file, globals, names) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  const context = vm.createContext({ URL, URLSearchParams, AbortController, setTimeout, clearTimeout, ...globals });
  vm.runInContext(source + '\nglobalThis.api = {' + names.join(',') + '};', context);
  return context.api;
}

const target = { host: 'team.feishu.cn', token: 'root', referer: 'https://team.feishu.cn/wiki/root' };
const response = (code, data = {}, status = 200) => ({
  ok: status >= 200 && status < 300, status, redirected: false,
  json: async () => ({ code, data })
});

function sessionFixture() {
  const fixture = { cookie: '', calls: 0, reply: response(5) };
  fixture.api = loadModule('lib/feishu.js', {
    chrome: { cookies: {
      get: ({ name }, done) => done({ value: name === 'session' ? fixture.cookie : '' }),
      getAll: (_, done) => done(fixture.cookie ? [{ name: 'session', value: fixture.cookie }] : [])
    } },
    buildTree: () => [], flattenTree: () => [],
    fetch: async () => { fixture.calls++; return typeof fixture.reply === 'function' ? fixture.reply() : fixture.reply; }
  }, ['detectSession', 'markSessionInvalid', 'loadTree', 'isSessionExpired', 'defaultSessionTarget']);
  return fixture;
}

test('仅身份接口确认用户：空 Cookie 仍校验，残留 Cookie 不证明登录', async () => {
  const f = sessionFixture();
  assert.equal((await f.api.detectSession(target)).authStatus, 'unauthenticated');
  assert.equal(f.calls, 1);
  f.cookie = 'stale';
  assert.equal((await f.api.detectSession(target)).loggedIn, false);
  f.reply = response(0, { user_info: { open_id: 'verified-user' } });
  assert.equal((await f.api.detectSession(target, { force: true })).loggedIn, true);
  const calls = f.calls;
  await f.api.detectSession(target);
  assert.equal(f.calls, calls);
  f.api.markSessionInvalid(target.host);
  await f.api.detectSession(target);
  assert.equal(f.calls, calls + 1);
  assert.equal(f.api.defaultSessionTarget().referer, 'https://docs.feishu.cn/drive/');
});

test('权限、未知响应及网络失败不会冒充已登录', async () => {
  const f = sessionFixture();
  for (const reply of [response(0), response(0, {}, 403), response(0, {}, 429), () => { throw Error('offline'); }]) {
    f.reply = reply;
    const detected = await f.api.detectSession(target, { force: true });
    assert.equal(detected.authStatus, 'unknown');
    assert.equal(detected.loggedIn, false);
  }
  f.reply = response(0, {}, 401);
  assert.equal((await f.api.detectSession(target, { force: true })).authStatus, 'unauthenticated');
  assert.equal(f.api.isSessionExpired({ status: 403 }), false);
});

test('真实云文档 id/suid 响应识别登录，匿名身份和不完整身份不误报', async () => {
  const f = sessionFixture();
  for (const identity of [
    { id: 'verified-id', suid: 'verified-id', uid: '', is_Anonymous: false },
    { suid: 'verified-id', is_Anonymous: false },
    { user: { id: 'verified-id', is_Anonymous: false } }
  ]) {
    f.reply = response(0, identity);
    assert.equal((await f.api.detectSession(target, { force: true })).authStatus, 'authenticated');
  }
  for (const identity of [
    { id: 'anonymous-id', suid: 'anonymous-id', is_Anonymous: true },
    { user_id: 'anonymous-id', is_Anonymous: true },
    { is_Anonymous: true, user_info: { open_id: 'anonymous-id' } }
  ]) {
    f.reply = response(0, identity);
    assert.equal((await f.api.detectSession(target, { force: true })).authStatus, 'unauthenticated');
  }
  for (const identity of [{ id: 'unconfirmed-id' }, { is_Anonymous: false }, { id: '0', suid: '', is_Anonymous: false }]) {
    f.reply = response(0, identity);
    assert.equal((await f.api.detectSession(target, { force: true })).authStatus, 'unknown');
  }
});

test('退出事件及更新请求使旧身份响应失效且不能污染缓存', async () => {
  const f = sessionFixture();
  let finish, started;
  const ready = new Promise(resolve => { started = resolve; });
  f.reply = () => { started(); return new Promise(resolve => { finish = resolve; }); };
  const old = f.api.detectSession(target, { force: true });
  await ready;
  f.api.markSessionInvalid(target.host);
  f.reply = response(5);
  assert.equal((await f.api.detectSession(target, { force: true })).authStatus, 'unauthenticated');
  finish(response(0, { user_id: 'old-user' }));
  assert.equal((await old).authStatus, 'unknown');
  assert.equal((await f.api.detectSession(target)).authStatus, 'unauthenticated');
});

test('展开子目录时登录失效必须向上传播', async () => {
  const f = sessionFixture();
  let count = 0;
  f.reply = () => count++ === 0 ? response(0, { tree: {
    nodes: { child: { wiki_token: 'child', title: '子目录', has_child: true } }, root_list: ['child']
  } }) : response(5);
  await assert.rejects(f.api.loadTree(target), error => f.api.isSessionExpired(error));
});

test('云文档登录窗口复用、跨租户重建及身份确认回调', async () => {
  const events = {};
  const event = name => ({ addListener: fn => { events[name] = fn; }, removeListener: () => { delete events[name]; } });
  const windows = [], focused = [], authenticated = [];
  let loggedIn = false;
  const { createLoginWindow } = loadModule('lib/login-window.js', {}, ['createLoginWindow']);
  const login = createLoginWindow({
    detectSession: async parsed => ({ ...parsed, loggedIn }),
    onAuthenticated: async (session, url) => authenticated.push({ session, url }),
    onLog: () => {},
    chromeApi: {
      tabs: { onUpdated: event('updated') },
      windows: {
        onRemoved: event('removed'),
        create: async options => { windows.push(options); return { id: windows.length }; },
        update: async id => { focused.push(id); }
      }
    }
  });
  // 测试在回调确认后 dispose，清理短期轮询定时器。
  try {
    await login.open(target, true);
    const url = new URL(windows[0].url);
    assert.equal(url.searchParams.get('app_id'), '2');
    assert.equal(url.searchParams.get('query_scope'), 'all');
    assert.equal(url.searchParams.get('redirect_uri'), target.referer);
    await login.open(target, true);
    assert.deepEqual(focused, [1]);
    const other = { host: 'other.feishu.cn', token: 'next', referer: 'https://other.feishu.cn/wiki/next' };
    await login.open(other, true);
    assert.equal(windows.length, 2);
    assert.equal(new URL(windows[1].url).searchParams.get('redirect_uri'), other.referer);
    events.updated(1, { status: 'complete' }, { windowId: 1 });
    assert.equal(authenticated.length, 0);
    loggedIn = true;
    events.updated(2, { status: 'complete' }, { windowId: 2 });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(authenticated.length, 1);
    assert.equal(authenticated[0].url, other.referer);
  } finally {
    login.dispose();
  }
});

function loginFixture() {
  const events = {};
  const event = name => ({ addListener: fn => { events[name] = fn; }, removeListener: () => { delete events[name]; } });
  const f = { events, reloaded: [], removed: [], created: [], authenticated: [], order: [],
    tab: { id: 41, windowId: 9, active: true, url: target.referer }, activeTabs: null };
  const { createLoginWindow } = loadModule('lib/login-window.js', {}, ['createLoginWindow']);
  f.login = createLoginWindow({
    detectSession: async parsed => f.detect ? f.detect(parsed) : ({ ...parsed, loggedIn: true }),
    onAuthenticated: async (session, url) => { f.order.push('callback'); f.authenticated.push(url); },
    onLog: () => {},
    chromeApi: {
      tabs: {
        onUpdated: event('updated'),
        query: async options => options.active ? (f.activeTabs || (f.tab ? [f.tab] : [])) : (f.tab ? [f.tab] : []),
        get: async id => { if (!f.tab || f.tab.id !== id) throw Error('closed'); return f.tab; },
        reload: async id => { f.reloaded.push(id); f.order.push('reload'); if (f.reloadError) throw Error('reload failed'); }
      },
      windows: {
        onRemoved: event('removed'),
        create: async options => { f.created.push(options); return { id: 91 }; },
        update: async () => {},
        remove: async id => { f.removed.push(id); f.order.push('close'); events.removed(id); if (f.closeError) throw Error('close failed'); }
      }
    }
  });
  f.succeed = async () => {
    events.updated(5, { status: 'complete' }, { windowId: 91 });
    await new Promise(resolve => setImmediate(resolve));
  };
  return f;
}

test('登录后刷新捕获的原标签并关闭本次弹窗，多次事件只完成一次', async () => {
  const f = loginFixture();
  try {
    await f.login.open(target, true);
    f.tab = { ...f.tab, url: target.referer + '?from=login#section' };
    await f.succeed();
    await f.succeed();
    assert.deepEqual(f.reloaded, [41]);
    assert.deepEqual(f.removed, [91]);
    assert.deepEqual(f.authenticated, [target.referer]);
    assert.deepEqual(f.order, ['reload', 'close', 'callback']);
    assert.equal(f.created.length, 1);
  } finally { f.login.dispose(); }
});

test('原标签关闭、导航变化、待跳转或不存在时不刷新其他页且不创建结果页', async () => {
  for (const change of ['closed', 'navigated', 'pending', 'absent', 'fallback']) {
    const f = loginFixture();
    try {
      if (change === 'absent') f.tab = null;
      if (change === 'fallback') f.activeTabs = [{ id: 99, url: 'https://example.com/' }];
      await f.login.open(target, true);
      if (change === 'closed') f.tab = null;
      if (change === 'navigated') f.tab.url = target.referer + 'other';
      if (change === 'pending') f.tab.pendingUrl = 'https://example.com/';
      await f.succeed();
      assert.deepEqual(f.reloaded, change === 'fallback' ? [41] : []);
      assert.deepEqual(f.removed, [91]);
      assert.equal(f.authenticated.length, 1);
      assert.equal(f.created.length, 1);
    } finally { f.login.dispose(); }
  }
});

test('刷新或关窗失败不阻断面板回调，无 Wiki 时只关闭登录窗口', async () => {
  for (const scenario of ['reloadError', 'closeError', 'noWiki']) {
    const f = loginFixture();
    try {
      f[scenario] = true;
      await f.login.open(scenario === 'noWiki' ? { host: 'docs.feishu.cn', referer: 'https://docs.feishu.cn/drive/' } : target, true);
      await f.succeed();
      assert.deepEqual(f.reloaded, scenario === 'noWiki' ? [] : [41]);
      assert.deepEqual(f.removed, [91]);
      assert.equal(f.authenticated.length, 1);
    } finally { f.login.dispose(); }
  }
});

test('身份校验过程中用户已关闭弹窗，成功后仍刷新原页且不重复关窗', async () => {
  const f = loginFixture();
  let resolveIdentity;
  f.detect = () => new Promise(resolve => { resolveIdentity = resolve; });
  try {
    await f.login.open(target, true);
    f.events.updated(5, { status: 'complete' }, { windowId: 91 });
    f.events.removed(91);
    resolveIdentity({ ...target, loggedIn: true });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(f.reloaded, [41]);
    assert.deepEqual(f.removed, []);
    assert.equal(f.authenticated.length, 1);
  } finally { f.login.dispose(); }
});
