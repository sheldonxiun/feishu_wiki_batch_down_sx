const path = require('path');
const { chromium } = require('playwright');
const { runtimePaths, resolveCookieFile, resolveProfileDir, migrateLocalData } = require('./runtime-paths');

const LOGIN_TIMEOUT = 10 * 60 * 1000;
const CHECK_INTERVAL = 2500;

function parseWikiTarget(input) {
  try {
    const url = new URL(String(input || '').trim());
    const match = url.pathname.match(/^\/wiki\/([A-Za-z0-9]+)\/?$/);
    if (url.protocol !== 'https:' || !/(^|\.)feishu\.cn$/i.test(url.hostname) || !match) return null;
    return {
      host: url.hostname,
      token: match[1],
      referer: 'https://' + url.hostname + '/wiki/' + match[1]
    };
  } catch (_) {
    return null;
  }
}

function cookieHeader(cookies) {
  return (cookies || []).filter(c => c && c.name && typeof c.value === 'string')
    .map(c => c.name + '=' + c.value).join('; ');
}

function loginRequired(data) {
  return !!data && (data.code === 5 || /login required|please log in again|not logged in|未登录|登录已失效/i
    .test(String(data.msg || data.message || '')));
}

function hasUserIdentity(data) {
  const candidates = [data, data && data.user, data && data.user_info, data && data.userInfo];
  return !candidates.some(user => user && user.is_Anonymous === true) && candidates.some(user => {
    if (!user) return false;
    const keys = ['user_id', 'userId', 'open_id', 'openId', 'uid'];
    if (user.is_Anonymous === false) keys.push('id', 'suid');
    return keys.some(key => {
      const value = user[key];
      return (typeof value === 'string' && value.trim() !== '' && value !== '0') ||
        (typeof value === 'number' && value > 0);
    });
  });
}

async function verifySession(target, rawCookie, fetchImpl) {
  const csrf = rawCookie.split(';').map(part => part.trim()).find(part => part.startsWith('_csrf_token='));
  if (!csrf) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchImpl('https://' + target.host + '/space/api/user/', {
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        cookie: rawCookie,
        origin: 'https://' + target.host,
        referer: target.referer,
        'x-csrftoken': csrf.slice('_csrf_token='.length)
      }
    });
    if (response.status === 401 || (response.redirected && /accounts|passport|login/i.test(response.url))) return false;
    if (!response.ok) return null;
    const payload = await response.json();
    if (loginRequired(payload)) return false;
    return payload && payload.code === 0 ? hasUserIdentity(payload.data) : null;
  } catch (_) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function createLoginFlow(options) {
  options = options || {};
  const rootDir = options.rootDir || process.cwd();
  const chromiumApi = options.chromiumApi || chromium;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const verifyImpl = options.verifyImpl || ((target, cookie) => verifySession(target, cookie, fetchImpl));
  const readCookie = options.readCookie || (() => {
    try { return require('fs').readFileSync(resolveCookieFile(rootDir), 'utf8').trim(); }
    catch (_) { return ''; }
  });
  const writeCookie = options.writeCookie || (raw => {
    const fs = require('fs');
    const file = runtimePaths(rootDir).cookieFile;
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, raw + '\n', { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch (_) { /* Windows permissions are managed by the user profile. */ }
  });
  const interval = options.interval == null ? CHECK_INTERVAL : options.interval;
  const now = options.now || Date.now;
  const setIntervalImpl = options.setInterval || setInterval;
  const clearIntervalImpl = options.clearInterval || clearInterval;
  let attempt = null;
  let state = { status: 'idle', message: '' };
  let sessionCheck = null;
  let checkedTarget = '';
  let checkedAt = -Infinity;
  const sessionInterval = options.sessionInterval == null ? 10000 : options.sessionInterval;

  function snapshot() { return { ...state }; }

  async function refreshSession(wikiUrl) {
    const target = parseWikiTarget(wikiUrl);
    if (!target || attempt || sessionCheck) return snapshot();
    if (target.referer === checkedTarget && now() - checkedAt < sessionInterval) return snapshot();
    checkedTarget = target.referer;
    checkedAt = now();
    const observedState = state;
    sessionCheck = (async () => {
      try {
        const raw = readCookie();
        const valid = raw ? await verifyImpl(target, raw) : false;
        // A slow response must not overwrite a newer login attempt or its result.
        if (attempt || state !== observedState) return;
        if (valid === true) state = { status: 'authenticated', message: '飞书登录有效，已保存本机会话' };
        else if (valid === false) state = { status: 'expired', message: '飞书已退出或登录已失效，请点击「登录飞书」重新登录' };
      } catch (_) {
        // Network failures do not prove that the user has logged out.
      }
    })();
    try { await sessionCheck; } finally { sessionCheck = null; }
    return snapshot();
  }

  function stopPolling(active) {
    if (active.timer) clearIntervalImpl(active.timer);
    active.timer = null;
  }

  async function closeContext(active) {
    if (!active.context) return;
    active.closedByFlow = true;
    try { await active.context.close(); } catch (_) { /* The login window may already be closed. */ }
    active.context = null;
  }

  async function finish(active, status, message) {
    if (attempt !== active || active.finished) return;
    active.finished = true;
    stopPolling(active);
    state = { status, message };
    await closeContext(active);
    if (attempt === active) attempt = null;
  }

  async function check(active) {
    if (attempt !== active || active.finished || active.checking || !active.context) return;
    if (now() - active.startedAt >= LOGIN_TIMEOUT) {
      await finish(active, 'timeout', '登录等待超时，请重新发起登录');
      return;
    }
    active.checking = true;
    try {
      const cookies = await active.context.cookies(active.target.referer);
      const raw = cookieHeader(cookies);
      if (!raw.includes('_csrf_token=')) return;
      if (!await verifyImpl(active.target, raw)) return;
      if (attempt !== active || active.finished) return;
      writeCookie(raw);
      await finish(active, 'authenticated', '飞书登录成功，Cookie 已保存到本机');
    } catch (_) {
      // 网络抖动或 Cookie 尚未写入完整时继续轮询，不泄露登录凭据。
    } finally {
      active.checking = false;
    }
  }

  async function start(wikiUrl) {
    if (attempt) return { error: '登录流程正在进行中', login: snapshot() };
    const target = parseWikiTarget(wikiUrl);
    if (!target) return { error: '请先填写有效的飞书 Wiki 链接', login: snapshot() };
    const active = { target, startedAt: now(), context: null, timer: null, checking: false, finished: false, closedByFlow: false };
    attempt = active;
    state = { status: 'opening', message: '正在打开飞书登录窗口' };
    try {
      if (!options.profileDir) migrateLocalData(rootDir);
      const profileDir = options.profileDir || resolveProfileDir(rootDir);
      active.context = await chromiumApi.launchPersistentContext(profileDir, {
        channel: 'chrome',
        headless: false,
        viewport: null
      });
      active.context.on('close', () => {
        if (attempt === active && !active.finished && !active.closedByFlow) {
          void finish(active, 'cancelled', '登录窗口已关闭');
        }
      });
      const page = await active.context.newPage();
      const loginUrl = new URL('https://accounts.feishu.cn/accounts/page/login');
      loginUrl.search = new URLSearchParams({
        app_id: '2', query_scope: 'all', redirect_uri: target.referer
      }).toString();
      await page.goto(loginUrl.href, { waitUntil: 'domcontentloaded', timeout: 30000 });
      if (attempt !== active || active.finished) return { login: snapshot() };
      state = { status: 'waiting', message: '请在飞书窗口完成登录' };
      active.timer = setIntervalImpl(() => { void check(active); }, interval);
      void check(active);
      return { login: snapshot() };
    } catch (error) {
      await finish(active, 'error', '无法打开飞书登录窗口：' + String(error && error.message || error));
      return { error: state.message, login: snapshot() };
    }
  }

  async function cancel() {
    if (attempt) await finish(attempt, 'cancelled', '已取消登录');
    return snapshot();
  }

  async function close() {
    if (attempt) await finish(attempt, 'cancelled', '服务已关闭');
  }

  return { start, cancel, close, snapshot, refreshSession };
}

module.exports = { createLoginFlow, parseWikiTarget, cookieHeader, hasUserIdentity, verifySession };
