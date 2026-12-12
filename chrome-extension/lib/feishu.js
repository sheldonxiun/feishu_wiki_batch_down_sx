// 飞书接口：目录树、导出任务、文件下载。全部请求带浏览器 cookie（扩展 host 权限）
import { buildTree, flattenTree } from './naming.js';

const TREE_QS = '&with_space=true&with_perm=true&expand_shortcut=true&need_shared=true&exclude_fields=5&with_deleted=true';
const STREAM = 'https://internal-api-drive-stream.feishu.cn/space/api/box/stream/download/all/';
const sleep = ms => new Promise(r => setTimeout(r, ms));

// 官网登录只覆盖营销站，未指定 Wiki 时也应验证云文档应用的会话。
export function defaultSessionTarget() {
  return { host: 'docs.feishu.cn', token: '', referer: 'https://docs.feishu.cn/drive/' };
}

export function parseWikiUrl(input) {
  try {
    const u = new URL(String(input || '').trim());
    if (!/feishu\.cn$/i.test(u.hostname)) return null;
    const m = u.pathname.match(/\/wiki\/([A-Za-z0-9]+)/);
    if (!m) return null;
    return { host: u.hostname, token: m[1], referer: 'https://' + u.hostname + '/wiki/' + m[1] };
  } catch (e) {
    return null;
  }
}

function cookieValue(host, name) {
  return new Promise(resolve => {
    chrome.cookies.get({ url: 'https://' + host + '/', name }, c => resolve(c ? c.value : ''));
  });
}

const sessionCache = new Map();
const sessionVersions = new Map();
const SESSION_TTL = 15000;

export function markSessionInvalid(host) {
  sessionCache.delete(host);
  sessionVersions.set(host, (sessionVersions.get(host) || 0) + 1);
}

export function isSessionExpired(error) {
  return !!(error && (error.authExpired || error.status === 401));
}

function loginRequired(data) {
  // code 5 是已实测的登录态校验失败；文档权限 code 1002/HTTP 403 不在此列。
  return !!data && (data.code === 5 || /login required|please log in again|not logged in|未登录|登录已失效/i.test(String(data.msg || data.message || '')));
}

function identityCandidates(data) {
  return [data, data && data.user, data && data.user_info, data && data.userInfo];
}

function hasAnonymousIdentity(data) {
  return identityCandidates(data).some(user => user && user.is_Anonymous === true);
}

function hasUserIdentity(data) {
  if (hasAnonymousIdentity(data)) return false;
  return identityCandidates(data).some(user => user && ['user_id', 'userId', 'open_id', 'openId', 'uid',
    // 真实云文档响应使用 id/suid；这两种字段须同时明确为非匿名用户。
    ...(user.is_Anonymous === false ? ['id', 'suid'] : [])].some(key => {
    const value = user[key];
    return (typeof value === 'string' && value.trim() !== '' && value !== '0') || (typeof value === 'number' && value > 0);
  }));
}

export async function detectSession(parsed, { force = false } = {}) {
  // Cookie 事件或更新的请求会使在途响应失效，旧身份不得重新填回缓存。
  const version = (sessionVersions.get(parsed.host) || 0) + 1;
  sessionVersions.set(parsed.host, version);
  const [csrf, session, sessionList] = await Promise.all([
    cookieValue(parsed.host, '_csrf_token'),
    cookieValue(parsed.host, 'session'),
    new Promise(resolve => chrome.cookies.getAll({ url: 'https://' + parsed.host + '/' }, list => resolve(list || [])))
  ]);
  const base = {
    host: parsed.host,
    token: parsed.token,
    referer: parsed.referer,
    csrf,
    loggedIn: false,
    authStatus: 'unauthenticated'
  };
  const activeCookies = sessionList.filter(c => c.name === 'session' || c.name === 'session_list');
  // 登录回跳可能先写入账号 Cookie，随后才建立租户 session。
  // 不以某两个 Cookie 名称缺失提前结束；只读身份接口才是最终依据。
  // 缓存只留当前 Cookie 快照用于比较，不输出、不落盘；Cookie 变化立即重验。
  const fingerprint = session + '\n' + activeCookies.map(c => c.name + '=' + c.value).sort().join(';');
  const cached = sessionCache.get(parsed.host);
  if (!force && cached && cached.fingerprint === fingerprint && Date.now() - cached.checkedAt < SESSION_TTL) {
    return { ...base, ...cached.result };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let result = { loggedIn: false, authStatus: 'unknown' };
  try {
    // 只读当前用户身份接口；公开目录和正文可匿名读取，不能证明已登录。
    const response = await fetch('https://' + parsed.host + '/space/api/user/', {
      credentials: 'include', cache: 'no-store', signal: controller.signal,
      headers: { referer: parsed.referer, ...(csrf ? { 'x-csrftoken': csrf } : {}) }
    });
    if (response.status === 401 || (response.redirected && /accounts|passport|login/i.test(response.url))) {
      result = { loggedIn: false, authStatus: 'unauthenticated' };
    } else if (response.ok) {
      const data = await response.json();
      if (loginRequired(data) || (data.code === 0 && hasAnonymousIdentity(data.data))) result = { loggedIn: false, authStatus: 'unauthenticated' };
      else if (data.code === 0 && hasUserIdentity(data.data)) result = { loggedIn: true, authStatus: 'authenticated' };
    }
  } catch (_) {
    // 断网、超时、非 JSON 均不能显示为已登录或擅自认定账号退出。
  } finally {
    clearTimeout(timer);
  }
  if (sessionVersions.get(parsed.host) !== version) {
    return { ...base, loggedIn: false, authStatus: 'unknown' };
  }
  sessionCache.set(parsed.host, { fingerprint, checkedAt: Date.now(), result });
  return { ...base, ...result };
}

async function treePage(session, wikiToken) {
  const url = 'https://' + session.host + '/space/api/wiki/v2/tree/get_info/?wiki_token=' + wikiToken + TREE_QS;
  const r = await fetch(url, { credentials: 'include', headers: { referer: session.referer } });
  if (!r.ok) throw httpError('目录请求', r.status);
  const j = await r.json();
  if (loginRequired(j)) {
    markSessionInvalid(session.host);
    const error = new Error('飞书登录已失效，请重新登录');
    error.authExpired = true;
    throw error;
  }
  if (j.code !== 0) throw new Error('目录请求失败: ' + (j.msg || 'code ' + j.code));
  return j.data || {};
}

export async function loadTree(session, onProgress) {
  const nodes = {};
  const childMap = {};
  let rootList = [];
  let space = {};
  const merge = d => {
    const t = (d && d.tree) || {};
    Object.assign(nodes, t.nodes || {});
    for (const k of Object.keys(t.child_map || {})) {
      childMap[k] = [...new Set([...(childMap[k] || []), ...(t.child_map[k] || [])])];
    }
    if ((t.root_list || []).length && !rootList.length) rootList = t.root_list;
    if (d && d.space) space = d.space;
  };
  merge(await treePage(session, session.token));
  const queried = new Set();
  for (let round = 0; round < 60; round++) {
    const pending = Object.values(nodes).filter(n => n.has_child && !queried.has(n.wiki_token));
    if (!pending.length) break;
    for (const n of pending) {
      queried.add(n.wiki_token);
      try {
        merge(await treePage(session, n.wiki_token));
      } catch (e) {
        if (isSessionExpired(e)) throw e;
        onProgress && onProgress('展开「' + n.title + '」失败: ' + e.message);
      }
      onProgress && onProgress('展开目录 ' + queried.size + ' 个节点');
    }
  }
  const tree = buildTree(nodes, childMap, rootList);
  const entries = flattenTree(tree);
  return { entries, tree, space };
}

function apiHeaders(session, json) {
  const h = { origin: 'https://' + session.host, referer: session.referer };
  if (session.csrf) h['x-csrftoken'] = session.csrf;
  if (json) h['content-type'] = 'application/json';
  return h;
}

function httpError(label, status) {
  const err = new Error(label + ' HTTP ' + status + (status === 401 ? '，请重新登录飞书' : status === 429 ? '，请求过于频繁，请稍后重试' : ''));
  err.status = status;
  if (status === 401) err.authExpired = true;
  return err;
}

export async function createExport(session, node, ext) {
  const body = {
    type: 'docx', token: node.obj_token, file_extension: ext, event_source: 1,
    need_comment: false, need_wiki: true, wiki_token: node.wiki_token
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    let j = null;
    let failure = null;
    try {
      const r = await fetch('https://' + session.host + '/space/api/export/create/', {
        method: 'POST', credentials: 'include', headers: apiHeaders(session, true), body: JSON.stringify(body)
      });
      if (!r.ok) throw httpError('创建导出任务失败:', r.status);
      const txt = await r.text();
      if (!txt || !txt.trim()) {
        failure = new Error('创建导出任务失败: 响应为空');
        failure.unavailable = true;
      } else {
        try { j = JSON.parse(txt); }
        catch (e) { failure = new Error('创建导出任务失败: 响应不是 JSON'); }
      }
    } catch (e) {
      // HTTP 鉴权/限流错误不能被吞成「响应为空」或无权限。
      if (e.status) throw e;
      failure = new Error('创建导出任务网络失败: ' + (e && e.message ? e.message : e));
    }
    if (j && j.code === 0 && j.data && j.data.ticket) return j.data.ticket;
    if (loginRequired(j)) {
      markSessionInvalid(session.host);
      const error = new Error('飞书登录已失效，请重新登录');
      error.authExpired = true;
      throw error;
    }
    if (j && j.code === 1002) {
      // 标记为「无导出权限」，上层可改用页面提取兜底
      const err = new Error('无导出权限');
      err.denied = true;
      throw err;
    }
    if (attempt === 2) throw failure || new Error('创建导出任务失败: ' + (j ? (j.msg || 'code ' + j.code) : '响应为空'));
    await sleep(3000);
  }
}

export async function waitExport(session, node, ticket, ext) {
  for (let i = 0; i < 120; i++) {
    await sleep(1500);
    let j = null;
    try {
      const r = await fetch('https://' + session.host + '/space/api/export/result/' + ticket +
        '?token=' + encodeURIComponent(node.obj_token) + '&type=' + ext, {
        credentials: 'include', headers: { referer: session.referer }
      });
      if (!r.ok) throw httpError('查询导出结果失败:', r.status);
      const txt = await r.text();
      if (!txt || !txt.trim()) { await sleep(2000); continue; }
      j = JSON.parse(txt);
    } catch (e) {
      if (e.status) throw e;
      await sleep(2000); continue;
    }
    const res = j && j.data && j.data.result;
    if (loginRequired(j)) {
      markSessionInvalid(session.host);
      const error = new Error('飞书登录已失效，请重新登录');
      error.authExpired = true;
      throw error;
    }
    if (res && res.file_token) return res.file_token;
    if (res && res.job_status === 3) throw new Error('导出失败: ' + (res.job_error_msg || ''));
  }
  throw new Error('导出超时');
}

export async function downloadExport(session, node, fileToken) {
  const url = STREAM + fileToken + '/?mount_point=export&mount_node_token=' + encodeURIComponent(node.obj_token);
  return fetchBinary(url, session.referer);
}

export async function fetchBinary(url, referer) {
  const r = await fetch(url, { credentials: 'include', headers: referer ? { referer } : {} });
  if (!r.ok) throw httpError('下载', r.status);
  return r.blob();
}

export async function exportOne(session, node, ext) {
  const ticket = await createExport(session, node, ext);
  const fileToken = await waitExport(session, node, ticket, ext);
  return downloadExport(session, node, fileToken);
}
