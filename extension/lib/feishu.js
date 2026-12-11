// 飞书接口：目录树、导出任务、文件下载。全部请求带浏览器 cookie（扩展 host 权限）
import { buildTree, flattenTree } from './naming.js';

const TREE_QS = '&with_space=true&with_perm=true&expand_shortcut=true&need_shared=true&exclude_fields=5&with_deleted=true';
const STREAM = 'https://internal-api-drive-stream.feishu.cn/space/api/box/stream/download/all/';
const sleep = ms => new Promise(r => setTimeout(r, ms));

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

export async function detectSession(parsed) {
  const [csrf, session, sessionList] = await Promise.all([
    cookieValue(parsed.host, '_csrf_token'),
    cookieValue(parsed.host, 'session'),
    new Promise(resolve => chrome.cookies.getAll({ url: 'https://' + parsed.host + '/' }, list => resolve(list || [])))
  ]);
  return {
    host: parsed.host,
    token: parsed.token,
    referer: parsed.referer,
    csrf,
    loggedIn: !!session || sessionList.some(c => c.name === 'session')
  };
}

async function treePage(session, wikiToken) {
  const url = 'https://' + session.host + '/space/api/wiki/v2/tree/get_info/?wiki_token=' + wikiToken + TREE_QS;
  const r = await fetch(url, { credentials: 'include', headers: { referer: session.referer } });
  if (!r.ok) throw new Error('目录请求 HTTP ' + r.status);
  const j = await r.json();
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

export async function createExport(session, node, ext) {
  const body = {
    type: 'docx', token: node.obj_token, file_extension: ext, event_source: 1,
    need_comment: false, need_wiki: true, wiki_token: node.wiki_token
  };
  for (let attempt = 0; attempt < 3; attempt++) {
    let j = null;
    try {
      const r = await fetch('https://' + session.host + '/space/api/export/create/', {
        method: 'POST', credentials: 'include', headers: apiHeaders(session, true), body: JSON.stringify(body)
      });
      const txt = await r.text();
      j = txt && txt.trim() ? JSON.parse(txt) : null;
    } catch (e) { j = null; }
    if (j && j.code === 0 && j.data && j.data.ticket) return j.data.ticket;
    if (j && j.code === 1002) throw new Error('无导出权限');
    if (attempt === 2) throw new Error('创建导出任务失败: ' + (j ? (j.msg || 'code ' + j.code) : '响应为空'));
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
      const txt = await r.text();
      if (!txt || !txt.trim()) { await sleep(2000); continue; }
      j = JSON.parse(txt);
    } catch (e) { await sleep(2000); continue; }
    const res = j.data && j.data.result;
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
  if (!r.ok) throw new Error('下载 HTTP ' + r.status);
  return r.blob();
}

export async function exportOne(session, node, ext) {
  const ticket = await createExport(session, node, ext);
  const fileToken = await waitExport(session, node, ticket, ext);
  return downloadExport(session, node, fileToken);
}
