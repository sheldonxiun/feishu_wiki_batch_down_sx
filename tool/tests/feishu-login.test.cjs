const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createLoginFlow, parseWikiTarget, cookieHeader, hasUserIdentity, verifySession } = require('../lib/feishu-login');

function fakeContext(cookieList) {
  const context = new EventEmitter();
  context.cookies = async () => cookieList;
  context.newPage = async () => ({ goto: async () => {} });
  context.close = async () => context.emit('close');
  return context;
}

test('accepts only valid Wiki targets and recognizes non-anonymous identities', () => {
  assert.equal(parseWikiTarget('http://tenant.feishu.cn/wiki/ABC'), null);
  assert.equal(parseWikiTarget('https://tenant.example/wiki/ABC'), null);
  assert.equal(parseWikiTarget('https://tenant.feishu.cn/wiki/ABC').host, 'tenant.feishu.cn');
  assert.equal(hasUserIdentity({ is_Anonymous: true, user_id: '123' }), false);
  assert.equal(hasUserIdentity({ user_id: '123' }), true);
  assert.equal(cookieHeader([{ name: 'session', value: 'safe' }]), 'session=safe');
});

test('verifies current user identity before accepting a Cookie header', async () => {
  let request;
  const target = parseWikiTarget('https://tenant.feishu.cn/wiki/ABC');
  const result = await verifySession(target, 'session=opaque; _csrf_token=csrf-value', async (url, options) => {
    request = { url, options };
    return { ok: true, status: 200, redirected: false, json: async () => ({ code: 0, data: { user_id: '123' } }) };
  });
  assert.equal(result, true);
  assert.match(request.url, /space\/api\/user/);
  assert.equal(request.options.headers.cookie, 'session=opaque; _csrf_token=csrf-value');
  assert.equal(request.options.headers['x-csrftoken'], 'csrf-value');
});

test('persists cookies only after verified login and closes the login context', async () => {
  const context = fakeContext([
    { name: 'session', value: 'opaque' },
    { name: '_csrf_token', value: 'csrf-value' }
  ]);
  let verifyCount = 0;
  let intervalCallback;
  let written = '';
  let closed = false;
  context.close = async () => { closed = true; context.emit('close'); };
  const flow = createLoginFlow({
    rootDir: 'unused',
    chromiumApi: { launchPersistentContext: async () => context },
    verifyImpl: async () => ++verifyCount > 1,
    writeCookie: value => { written = value; },
    setInterval: callback => { intervalCallback = callback; return 1; },
    clearInterval: () => {},
    interval: 1
  });
  await flow.start('https://tenant.feishu.cn/wiki/ABC');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(written, '');
  intervalCallback();
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(written, 'session=opaque; _csrf_token=csrf-value');
  assert.equal(flow.snapshot().status, 'authenticated');
  assert.equal(closed, true);
});

test('cancels a pending login and ends attempts at the ten-minute limit', async () => {
  let intervalCallback;
  let now = 0;
  let closeCount = 0;
  const context = fakeContext([]);
  context.close = async () => { closeCount++; context.emit('close'); };
  const flow = createLoginFlow({
    rootDir: 'unused',
    chromiumApi: { launchPersistentContext: async () => context },
    verifyImpl: async () => false,
    writeCookie: () => assert.fail('unverified cookies must not be saved'),
    now: () => now,
    setInterval: callback => { intervalCallback = callback; return 1; },
    clearInterval: () => {}
  });
  await flow.start('https://tenant.feishu.cn/wiki/ABC');
  await flow.cancel();
  assert.equal(flow.snapshot().status, 'cancelled');
  assert.equal(closeCount, 1);

  await flow.start('https://tenant.feishu.cn/wiki/ABC');
  now = 10 * 60 * 1000;
  intervalCallback();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(flow.snapshot().status, 'timeout');
  assert.equal(closeCount, 2);
});


test('refreshes saved session after logout, throttles requests and ignores transient network failures', async () => {
  let now = 0, calls = 0, result = true;
  const flow = createLoginFlow({
    readCookie: () => 'session=opaque; _csrf_token=csrf-value',
    verifyImpl: async () => { calls++; return result; },
    now: () => now
  });
  const url = 'https://tenant.feishu.cn/wiki/ABC';
  assert.equal((await flow.refreshSession(url)).status, 'authenticated');
  result = false;
  await flow.refreshSession(url);
  assert.equal(calls, 1);
  now = 10000;
  assert.equal((await flow.refreshSession(url)).status, 'expired');
  result = true;
  now = 20000;
  assert.equal((await flow.refreshSession(url)).status, 'authenticated');
  result = null;
  now = 30000;
  assert.equal((await flow.refreshSession(url)).status, 'authenticated');
});

test('does not let an older session check overwrite a new login', async () => {
  let resolveCheck;
  const flow = createLoginFlow({
    readCookie: () => 'session=opaque; _csrf_token=csrf-value',
    verifyImpl: () => new Promise(resolve => { resolveCheck = resolve; }),
    chromiumApi: { launchPersistentContext: async () => fakeContext([]) },
    setInterval: () => 1, clearInterval: () => {}
  });
  const pending = flow.refreshSession('https://tenant.feishu.cn/wiki/ABC');
  await flow.start('https://tenant.feishu.cn/wiki/ABC');
  resolveCheck(false);
  await pending;
  assert.equal(flow.snapshot().status, 'waiting');
  await flow.cancel();
});

test('separates expired authentication from temporary identity endpoint failures', async () => {
  const target = parseWikiTarget('https://tenant.feishu.cn/wiki/ABC');
  const cookie = '_csrf_token=csrf-value';
  assert.equal(await verifySession(target, cookie, async () => { throw new Error('offline'); }), null);
  assert.equal(await verifySession(target, cookie, async () => ({ ok: false, status: 503 })), null);
  assert.equal(await verifySession(target, cookie, async () => ({ ok: false, status: 401 })), false);
  assert.equal(await verifySession(target, cookie, async () => ({ ok: true, status: 200, json: async () => ({ code: 5 }) })), false);
});
