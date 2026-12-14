import { parseWikiUrl, defaultSessionTarget, detectSession, markSessionInvalid, isSessionExpired, loadTree, exportOne, fetchBinary } from './lib/feishu.js';
import { mapImageLinks, assetUrl } from './lib/md-images.js';
import { buildBundle, renderPage, blobToDataURL } from './lib/assemble.js';
import { pickDirectory, supportsDirectoryPicker } from './lib/writer.js';
import { safeName, renumber } from './lib/naming.js';
import { extractFiles, replacePlaceholders } from './lib/attachments.js';
import { findCurrentWikiUrl } from './lib/current-tab.js';
import { extractDocContent } from './lib/extract-docx.js';
import { renderPdf } from './lib/pdf.js';
import { createLoginWindow } from './lib/login-window.js';

const $ = id => document.getElementById(id);
const state = { running: false, stop: false, writer: null, files: 0, images: 0, fails: 0, done: 0, failed: [], entries: null, picked: new Set(), treeForUrl: '', space: null };

const pad = n => String(n).padStart(2, '0');
// 仅在本地 PDF 已成功写入后计数，不能把跳过格式当成成功。
let generatedPdf = 0;
function stamp() {
  const d = new Date();
  return '' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
}

function log(msg) {
  const line = '[' + new Date().toLocaleTimeString('zh-CN', { hour12: false }) + '] ' + msg;
  const box = $('log');
  box.textContent += (box.textContent ? '\n' : '') + line;
  const lines = box.textContent.split('\n');
  if (lines.length > 1500) box.textContent = lines.slice(-1200).join('\n');
  box.scrollTop = box.scrollHeight;
}

let sessionHost = '';
let loginRefreshUrl = '';
const loginFlow = createLoginWindow({
  detectSession,
  onLog: log,
  async onAuthenticated(session, url) {
    // 登录等待期间目标可能已改变（包括清空输入），始终重验当前目标。
    await refreshSession(true);
  }
});
window.addEventListener('pagehide', () => loginFlow.dispose(), { once: true });

function renderSession(session) {
  const tag = $('loginTag');
  const status = session && (session.authStatus || (session.loggedIn ? 'authenticated' : 'unauthenticated'));
  sessionHost = session && session.host || sessionHost;
  tag.textContent = status === 'authenticated' ? '已登录' : status === 'unknown' ? '暂无法验证' : '未登录/已失效';
  tag.className = 'login ' + (status === 'authenticated' ? 'ok' : status === 'unknown' ? '' : 'bad');
  tag.title = sessionHost + (status === 'unknown' ? '：暂无法验证登录态，请检查网络后重试' : status === 'authenticated' ? '：身份接口已验证' : '：请在当前 Chrome 登录飞书');
  $('openLogin').hidden = false;
  $('openLogin').disabled = status === 'authenticated';
  if (status === 'authenticated') loginFlow.authenticated(sessionHost);
  else if (status === 'unauthenticated') {
    loginRefreshUrl = '';
    if (!state.running) clearTree();
  }
}

$('openLogin').addEventListener('click', () => {
  if ($('openLogin').disabled) return;
  const parsed = parseWikiUrl($('url').value) || defaultSessionTarget();
  void loginFlow.open(parsed, true);
});

let sessionRevision = 0;
let treeRevision = 0;
let pageRevision = 0;
function clearTree() {
  state.entries = null;
  state.space = null;
  state.treeForUrl = '';
  state.picked = new Set();
  renderTree();
  updateTreeStat();
  $('pickAll').disabled = true;
  $('pickNone').disabled = true;
  $('loadTree').disabled = state.running;
}

function invalidateTarget() {
  sessionRevision++;
  treeRevision++;
  pageRevision++;
  loginRefreshUrl = '';
  clearTree();
  renderSession({ host: (parseWikiUrl($('url').value) || defaultSessionTarget()).host, authStatus: 'unknown' });
}

async function refreshSession(refreshTree = false) {
  const url = $('url').value.trim();
  const parsed = parseWikiUrl(url) || defaultSessionTarget();
  const revision = ++sessionRevision;
  try {
    const session = await detectSession(parsed, { force: true });
    if (revision !== sessionRevision || url !== $('url').value.trim()) return;
    if (!session.loggedIn) treeRevision++;
    renderSession(session);
    if (refreshTree && session.loggedIn && parseWikiUrl(url)) {
      if (state.running) loginRefreshUrl = url;
      else await loadTreeForUrl(url, true);
    }
  } catch (error) {
    if (revision === sessionRevision && url === $('url').value.trim()) {
      renderSession({ host: parsed.host, loggedIn: false, authStatus: 'unknown' });
    }
  }
}

// 登录可能在其他窗口完成；Cookie 只是触发重验，身份接口仍决定是否已登录。
let sessionTimer = 0;
function onSessionCookieChanged({ cookie }) {
  if (!cookie || !/(^|\.)feishu\.cn$/i.test(cookie.domain) ||
      !/^(session|session_list|_csrf_token)$/.test(cookie.name)) return;
  markSessionInvalid((parseWikiUrl($('url').value) || defaultSessionTarget()).host);
  sessionRevision++;
  treeRevision++;
  clearTimeout(sessionTimer);
  sessionTimer = setTimeout(() => { void refreshSession(true); }, 700);
}
chrome.cookies.onChanged.addListener(onSessionCookieChanged);
window.addEventListener('pagehide', () => {
  clearTimeout(sessionTimer);
  sessionRevision++;
  treeRevision++;
  pageRevision++;
  chrome.cookies.onChanged.removeListener(onSessionCookieChanged);
}, { once: true });

function handleSessionError(error) {
  if (!isSessionExpired(error)) return;
  sessionRevision++;
  treeRevision++;
  markSessionInvalid(sessionHost);
  renderSession({ host: sessionHost, authStatus: 'unauthenticated', loggedIn: false });
}

function requireSession(session) {
  renderSession(session);
  if (session.loggedIn) return;
  throw new Error(session.authStatus === 'unknown'
    ? '暂无法验证飞书登录态，请检查网络后重试'
    : '未登录或登录已失效，请点「登录飞书」登录');
}

function setBusy(busy) {
  $('start').disabled = busy;
  $('stop').disabled = !busy;
  $('pick').disabled = busy;
  $('url').disabled = busy;
  $('loadTree').disabled = busy;
  $('useCurrent').disabled = busy;
  $('pickAll').disabled = busy || !state.entries;
  $('pickNone').disabled = busy || !state.entries;
}

function progress(done, total) {
  const pct = total ? Math.min(100, Math.round(done / total * 100)) : 0;
  $('bar').style.width = pct + '%';
  $('stat').textContent = state.running ? '下载中' : '未下载';
  $('bar').title = done + ' / ' + total + '（' + pct + '%）';
}

function updateStats() {
  $('sDocs').textContent = state.done;
  $('sFiles').textContent = state.files;
  $('sImages').textContent = state.images;
  $('sFail').textContent = state.fails;
}

function extOf(type) {
  const t = String(type || '').split(';')[0];
  return { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp' }[t] || 'png';
}

function updateTreeStat() {
  const total = state.entries ? state.entries.length : 0;
  if (!total) { $('treeStat').textContent = '[未读取目录]'; return; }
  $('treeStat').textContent = '[已选 ' + state.picked.size + ' / ' + total + ' 篇]';
}

function renderTree() {
  const box = $('treeBox');
  if (!state.entries) {
    box.className = 'tree empty';
    box.textContent = '打开 Wiki 页面或粘贴链接，自动读取目录';
    return;
  }
  box.className = 'tree';
  box.innerHTML = '';
  state.entries.forEach((e, i) => {
    const label = document.createElement('label');
    label.className = 'tree-node' + (e.hasKids ? ' dir' : '');
    label.dataset.i = String(i);
    label.style.paddingLeft = 'min(' + (e.depth * 18 + 6) + 'px, 20%)';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.picked.has(e.node.wiki_token);
    cb.addEventListener('change', () => onToggle(i, cb.checked));
    const span = document.createElement('span');
    span.className = 'tname';
    span.textContent = e.node.title;
    label.appendChild(cb);
    label.appendChild(span);
    box.appendChild(label);
  });
  updateTreeStat();
}

function onToggle(i, on) {
  const e = state.entries[i];
  const targets = [i];
  if (e.hasKids) {
    for (let j = i + 1; j < state.entries.length && state.entries[j].depth > e.depth; j++) targets.push(j);
  }
  targets.forEach(k => {
    const it = state.entries[k];
    if (on) state.picked.add(it.node.wiki_token); else state.picked.delete(it.node.wiki_token);
    const el = $('treeBox').querySelector('.tree-node[data-i="' + k + '"] input');
    if (el) el.checked = on;
  });
  updateTreeStat();
}

// fetch 无法设置 referer（forbidden header），飞书导出接口会校验，改用 DNR 注入
async function installRefererRule(session) {
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [9001],
      addRules: [{
        id: 9001,
        priority: 1,
        action: {
          type: 'modifyHeaders',
          requestHeaders: [
            { header: 'referer', operation: 'set', value: session.referer },
            { header: 'origin', operation: 'set', value: 'https://' + session.host }
          ]
        },
        condition: { requestDomains: [session.host], resourceTypes: ['xmlhttprequest'] }
      }]
    });
  } catch (e) {
    log('设置 Referer 规则失败：' + (e && e.message ? e.message : e));
  }
}

async function ensureTree(session, url, selectAll, force, isCurrent = () => true) {
  await installRefererRule(session);
  if (!isCurrent()) return;
  if (!force && state.entries && state.treeForUrl === url) return state.entries;
  log('读取目录树…');
  const { entries, space } = await loadTree(session, m => { if (m.indexOf('展开「') === 0) log(m); });
  if (!isCurrent()) return entries;
  if (!entries.length) throw new Error('目录树为空，请确认链接指向知识库');
  state.entries = entries;
  state.space = space;
  state.treeForUrl = url;
  state.picked = selectAll ? new Set(entries.map(e => e.node.wiki_token)) : new Set();
  renderTree();
  log('共 ' + entries.length + ' 篇文档');
  return entries;
}

async function chooseDir() {
  if (!supportsDirectoryPicker()) throw new Error('当前浏览器不支持目录写入，请使用 Chrome 100+ 桌面版');
  const w = await pickDirectory();
  state.writer = w;
  $('dirName').textContent = w.name;
  log('保存目录：' + w.name);
}

async function chooseDirSafe() {
  try {
    await chooseDir();
    return true;
  } catch (e) {
    if (e && e.name === 'AbortError') return false;
    log('选择目录失败：' + (e && e.message ? e.message : e));
    return false;
  }
}

function collectFormats() {
  const out = [];
  document.querySelectorAll('#formats input:checked').forEach(c => out.push(c.value));
  return out;
}

$('pick').addEventListener('click', chooseDirSafe);

// 读取并展示目录树：识别到 wiki 链接后自动执行，「刷新目录」可手动重读
async function loadTreeForUrl(url, force) {
  const parsed = parseWikiUrl(url);
  if (!parsed) { log('请输入有效的 Wiki 链接：https://xxx.feishu.cn/wiki/xxxxxxxx'); return false; }
  const btn = $('loadTree');
  const revision = ++treeRevision;
  const identityRevision = ++sessionRevision;
  const isCurrent = () => revision === treeRevision && url === $('url').value.trim() && !state.running;
  btn.disabled = true;
  try {
    const session = await detectSession(parsed, { force: !!force });
    if (!isCurrent()) return false;
    if (identityRevision === sessionRevision) requireSession(session);
    else if (!session.loggedIn) return false;
    await ensureTree(session, url, false, force, isCurrent);
    return isCurrent();
  } catch (e) {
    if (!isCurrent()) return false;
    handleSessionError(e);
    log('读取目录失败：' + (e && e.message ? e.message : e));
    return false;
  } finally {
    if (revision === treeRevision) {
      btn.disabled = state.running;
      $('pickAll').disabled = state.running || !state.entries;
      $('pickNone').disabled = state.running || !state.entries;
    }
  }
}

// 侧边栏常驻：识别当前标签页的 wiki 链接，链接变化时自动刷新目录树
async function syncCurrentPage(manual, recheckSession = false) {
  if (state.running || (!manual && loginFlow.pending)) return;
  const revision = ++pageRevision;
  const originalUrl = $('url').value.trim();
  let url = '';
  try {
    url = await findCurrentWikiUrl();
  } catch (e) {
    if (manual) log('读取当前标签页失败：' + (e && e.message ? e.message : e));
    return;
  }
  if (revision !== pageRevision || originalUrl !== $('url').value.trim() || state.running) return;
  if (!url) {
    if (manual) log('当前页不是 Wiki 文档，请打开知识库或粘贴链接');
    await refreshSession(recheckSession);
    return;
  }
  const changed = url !== $('url').value.trim();
  $('url').value = url;
  if (changed) invalidateTarget();
  if (!changed && state.entries && state.treeForUrl === url) {
    if (manual || recheckSession) {
      await refreshSession();
    }
    if (manual && state.entries && state.treeForUrl === url) log('目录已是最新：' + state.entries.length + ' 篇');
    return;
  }
  log((manual ? '识别当前页：' : '检测到 Wiki 页面：') + url);
  await loadTreeForUrl(url, true);
}

$('useCurrent').addEventListener('click', () => syncCurrentPage(true));
$('loadTree').addEventListener('click', () => loadTreeForUrl($('url').value.trim(), true));
let inputTimer = 0;
$('url').addEventListener('input', () => {
  clearTimeout(inputTimer);
  invalidateTarget();
  $('loadTree').disabled = state.running;
  const url = $('url').value.trim();
  inputTimer = setTimeout(() => {
    if (state.running || url !== $('url').value.trim()) return;
    if (parseWikiUrl(url)) void loadTreeForUrl(url, true);
    else void refreshSession();
  }, 600);
});
$('url').addEventListener('change', () => {
  clearTimeout(inputTimer);
  const url = $('url').value.trim();
  if (!state.running && parseWikiUrl(url)) void loadTreeForUrl(url, true);
  else if (!state.running) void refreshSession();
});

// 切换标签或地址变化时跟随刷新，防抖避免一次导航触发多次
let followTimer = 0;
function scheduleFollow() {
  clearTimeout(followTimer);
  followTimer = setTimeout(() => { if (!state.running) syncCurrentPage(false, true); }, 600);
}
chrome.tabs.onActivated.addListener(scheduleFollow);
chrome.tabs.onUpdated.addListener((id, info) => { if (info.url || info.status === 'complete') scheduleFollow(); });
window.addEventListener('focus', scheduleFollow);
window.addEventListener('pageshow', scheduleFollow);
document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleFollow(); });
syncCurrentPage(false);

$('pickAll').addEventListener('click', () => {
  if (!state.entries) return;
  state.picked = new Set(state.entries.map(e => e.node.wiki_token));
  renderTree();
});

$('pickNone').addEventListener('click', () => {
  if (!state.entries) return;
  state.picked = new Set();
  renderTree();
});
$('clear').addEventListener('click', () => { $('log').textContent = ''; });

$('start').addEventListener('click', async () => {
  if (state.running) return;
  const parsed = parseWikiUrl($('url').value);
  if (!parsed) { log('请输入有效的 Wiki 链接：https://xxx.feishu.cn/wiki/xxxxxxxx'); return; }
  const formats = collectFormats();
  if (!formats.length) { log('请至少选择一种导出格式'); return; }
  if (!state.writer) {
    const ok = await chooseDirSafe();
    if (!ok) return;
  }

  state.running = true;
  treeRevision++;
  sessionRevision++;
  pageRevision++;
  state.stop = false;
  state.files = 0;
  state.images = 0;
  state.fails = 0;
  state.done = 0;
  state.failed = [];
  generatedPdf = 0;
  updateStats();
  setBusy(true);
  $('bar').style.width = '0%';
  $('bar').title = '0%';
  $('stat').textContent = '下载中';
  $('current').textContent = '—';

  try {
    const session = await detectSession(parsed, { force: true });
    checkStopped();
    requireSession(session);

    const entriesAll = await ensureTree(session, $('url').value.trim(), true, false, () => !state.stop);
    checkStopped();
    let chosen = entriesAll.filter(e => state.picked.has(e.node.wiki_token));
    if (!chosen.length && state.picked.size === 0) {
      chosen = entriesAll.slice();
      log('未勾选文档，按全部 ' + entriesAll.length + ' 篇导出');
    }
    if (!chosen.length) throw new Error('未找到选中文档，请重新选择或点「全选」');
    const selected = renumber(chosen);
    if (selected.length < entriesAll.length) log('按勾选导出 ' + selected.length + ' / ' + entriesAll.length + ' 篇');

    const wikiName = (state.space && (state.space.space_name || state.space.name)) || parsed.token;
    const dir = 'wiki-' + stamp() + '-' + safeName(wikiName);
    log('输出目录：' + dir);

    const total = selected.length;
    const concurrency = Math.max(1, Math.min(3, Number($('concurrency').value) || 2));
    const docs = new Map();
    const activeDownloads = new Map();
    const renderDownloads = () => { $('current').textContent = [...activeDownloads.values()].join('\n') || '—'; };
    const queue = selected.slice();
    let started = 0;

    const worker = async () => {
      while (queue.length && !state.stop) {
        const e = queue.shift();
        const idx = ++started;
        activeDownloads.set(e.base, '[' + idx + '/' + total + '] ' + formats.map(format => e.base + '.' + format).join('、'));
        renderDownloads();
        try {
          const doc = await handleEntry(session, e, dir, formats);
          checkStopped();
          docs.set(e.base, doc);
          state.done++;
          log('✓ ' + e.node.title);
        } catch (err) {
          handleSessionError(err);
          if (state.stop) break;
          state.fails++;
          state.failed.push(e.node.title + '：' + (err && err.message ? err.message : err));
          log('✗ ' + e.node.title + '：' + (err && err.message ? err.message : err));
        } finally {
          activeDownloads.delete(e.base);
          renderDownloads();
        }
        progress(state.done + state.fails, total);
        updateStats();
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));

    if (!state.stop && docs.size) {
      try {
        const completed = selected.filter(e => docs.has(e.base));
        log('自动合并文档（本次成功 ' + completed.length + ' / ' + selected.length + ' 篇）…');
        $('current').textContent = 'md/全部文档.md、html/index.html';
        const built = buildBundle(completed, docs, wikiName);
        checkStopped();
        await state.writer.write(dir + '/md/全部文档.md', built.md);
        state.files++;
        checkStopped();
        await state.writer.write(dir + '/html/index.html', built.html);
        state.files++;
        if (formats.includes('pdf')) {
          log('生成合并 PDF（正文与图片重新排版）…');
          $('current').textContent = 'pdf/全部文档.pdf';
          // 完整图片路径包含分篇 base，避免不同篇的 image-01.png 相互覆盖。
          const bundleImages = new Map();
          for (const e of completed) {
            for (const [key, value] of docs.get(e.base).dataMap) {
              bundleImages.set('assets/' + key, value);
            }
          }
          checkStopped();
          const pdf = await renderPdf(wikiName, built.md, '', bundleImages, { shouldStop: () => state.stop });
          checkStopped();
          await validatePdf(pdf);
          checkStopped();
          await state.writer.write(dir + '/pdf/全部文档.pdf', pdf);
          state.files++;
        }
        checkStopped();
        updateStats();
        log('合并完成：md/全部文档.md、html/index.html' + (formats.includes('pdf') ? '、pdf/全部文档.pdf' : ''));
      } catch (err) {
        if (state.stop) throw err;
        state.fails++;
        state.failed.push('合并文档：' + (err && err.message ? err.message : err));
        log('✗ 合并文档：' + (err && err.message ? err.message : err));
        updateStats();
      }
    } else if (!state.stop) {
      log('本次没有成功导出的正文，未生成合并文档');
    }

    $('stat').textContent = state.stop ? '已停止' : (state.fails ? '已结束（有失败）' : '已完成');
    log((state.stop ? '已停止' : (state.fails ? '已结束（有失败）' : '完成')) + '：文档 ' + state.done + '，文件 ' + state.files + '，图片 ' + state.images + '，失败 ' + state.fails);
    if (generatedPdf) log('本次由正文和图片生成 PDF ' + generatedPdf + ' 篇（图像 PDF，文字不可搜索，排版可能与飞书原生不同）');
    if (state.failed.length) {
      log('失败明细：');
      state.failed.slice(0, 10).forEach(f => log('  - ' + f));
    }
  } catch (e) {
    handleSessionError(e);
    $('stat').textContent = state.stop ? '已停止' : '失败';
    log((state.stop ? '已停止：' : '失败：') + (e && e.message ? e.message : e));
  } finally {
    updateStats();
    state.running = false;
    setBusy(false);
    $('current').textContent = '—';
    if (loginRefreshUrl) {
      const url = loginRefreshUrl;
      loginRefreshUrl = '';
      if ($('url').value.trim() === url) void loadTreeForUrl(url, true);
    }
  }
});

$('stop').addEventListener('click', () => {
  if (!state.running || state.stop) return;
  state.stop = true;
  $('stop').disabled = true;
  log('正在停止导出…');
  $('stat').textContent = '停止中';
});

// 无导出权限兜底：接口取块转 md，图片与附件按 token 下载并改写占位符
async function extractFromApi(session, e, dir, dataMap) {
  let got;
  try {
    got = await extractDocContent(session, e.node, { onLog: () => {} });
  } catch (err) {
    handleSessionError(err);
    if (isSessionExpired(err)) throw err;
    throw new Error('导出接口不可用，且内容接口读取失败：' + (err && err.message ? err.message : err));
  }
  checkStopped();
  let md = got.md || '';
  let imgIndex = 0;
  for (const img of got.images || []) {
    checkStopped();
    try {
      // 无权限文档的图片只有 cover v2 能下（download/all 返回 403），且 mount_node_token 要用块 id
      const mount = encodeURIComponent(img.blockId || e.node.obj_token);
      const urls = [
        'https://' + session.host + '/space/api/box/stream/download/v2/cover/' + img.token +
          '/?fallback_source=1&height=1280&mount_node_token=' + mount + '&mount_point=docx_image&policy=equal',
        'https://' + session.host + '/space/api/box/stream/download/all/' + img.token +
          '/?mount_node_token=' + encodeURIComponent(e.node.obj_token) + '&mount_point=docx_image'
      ];
      let blob = null;
      for (const url of urls) {
        checkStopped();
        try { blob = await fetchBinary(url, session.referer); break; } catch (e) { handleSessionError(e); /* 换下一个地址 */ }
      }
      if (!blob) throw new Error('图片下载失败');
      const name = 'image-' + String(++imgIndex).padStart(2, '0') + '.' + extOf(blob.type);
      checkStopped();
      await state.writer.write(dir + '/md/assets/' + e.base + '/' + name, blob);
      state.images++;
      dataMap.set(e.base + '/' + name, await blobToDataURL(blob));
      md = md.split(img.placeholder).join(assetUrl('assets/' + e.base + '/' + name));
    } catch (err) {
      checkStopped();
      handleSessionError(err);
      log('图片失败（' + e.base + '）：' + (err && err.message ? err.message : err));
      md = md.split(img.placeholder).join('');
    }
    updateStats();
  }
  const used = new Set();
  for (const f of got.files || []) {
    checkStopped();
    try {
      const url = 'https://' + session.host + '/space/api/box/stream/download/all/' + f.token +
        '/?mount_node_token=' + encodeURIComponent(e.node.obj_token) + '&mount_point=docx_file';
      const blob = await fetchBinary(url, session.referer);
      const safe = safeName(f.name || '附件');
      let name = safe;
      let k = 2;
      while (used.has(name)) name = safe + '-' + k++;
      used.add(name);
      checkStopped();
      await state.writer.write(dir + '/md/assets/' + e.base + '/files/' + name, blob);
      state.files++;
      md = md.split(f.placeholder).join(assetUrl('assets/' + e.base + '/files/' + name));
    } catch (err) {
      checkStopped();
      handleSessionError(err);
      log('附件失败（' + (f.name || '') + '）：' + (err && err.message ? err.message : err));
      md = md.split(f.placeholder).join('');
    }
    updateStats();
  }
  // 下载失败的图片/附件会留下空链接，整段去掉
  md = md.replace(/!\[[^\]]*\]\(\s*\)/g, '').replace(/\[([^\]]*)\]\(\s*\)/g, '$1');
  return md;
}

function checkStopped() {
  if (!state.stop) return;
  const err = new Error('任务已停止');
  err.name = 'AbortError';
  throw err;
}

async function validatePdf(blob) {
  if (!blob || typeof blob.slice !== 'function' || await blob.slice(0, 5).text() !== '%PDF-') {
    throw new Error('PDF 响应不是有效的 PDF 文件');
  }
}

async function handleEntry(session, e, dir, formats) {
  let mdText = null;
  let text = '';
  let prepared = false;
  // 供 HTML 和 PDF 内嵌，key 为 base/文件名。
  const extraDataMap = new Map();
  let dataMap = new Map();
  async function prepareContent() {
    if (prepared) return;
    checkStopped();
    try {
      const blob = await exportOne(session, e.node, 'md');
      mdText = await blob.text();
    } catch (err) {
      if (!isExportUnavailable(err)) throw err;
      checkStopped();
      // 文档禁止导出或导出接口返回空响应：改用块接口取正文，不打开页面
      log('⚠ ' + e.node.title + (err.denied ? ' 无导出权限' : ' 导出接口不可用') + '，改用内容接口提取');
      mdText = await extractFromApi(session, e, dir, extraDataMap);
    }
    checkStopped();
    const res = await localize(session, mdText, e.base, dir, formats.includes('html') || formats.includes('pdf'));
    checkStopped();
    text = res.text;
    const att = await localizeAttachments(session, text, e, dir);
    text = att.text;
    if (!text.trim()) throw new Error('正文为空，无法生成合并文档');
    dataMap = new Map([...extraDataMap, ...res.dataMap]);
    prepared = true;
    checkStopped();
    if (formats.includes('md')) {
      await state.writer.write(dir + '/md/' + e.base + '.md', text);
      state.files++;
    }
    checkStopped();
    if (formats.includes('html')) {
      // 接口兜底的图片也内嵌进 html，保证单篇 html 自带图片
      await state.writer.write(dir + '/html/' + e.base + '.html', renderPage(e.node.title, text, e.base, dataMap));
      state.files++;
    }
  }
  // 每次开始导出都会自动合并，因此所有格式都需要保留本次正文。
  await prepareContent();

  if (formats.includes('pdf')) {
    checkStopped();
    let pdf;
    let generated = false;
    try {
      pdf = await exportOne(session, e.node, 'pdf');
    } catch (err) {
      if (!isExportUnavailable(err)) throw err;
      checkStopped();
      log('⚠ ' + e.node.title + (err.denied ? ' 无原生 PDF 导出权限' : ' 原生 PDF 导出接口不可用') + '，由正文和图片生成 PDF…');
      await prepareContent();
      if (!text.trim()) throw new Error('正文为空，无法生成 PDF');
      pdf = await renderPdf(e.node.title, text, e.base, dataMap, { shouldStop: () => state.stop });
      generated = true;
    }
    checkStopped();
    await validatePdf(pdf);
    checkStopped();
    // 写入失败必须计为失败，不再被误判为导出接口不可用。
    await state.writer.write(dir + '/pdf/' + e.base + '.pdf', pdf);
    state.files++;
    if (generated) generatedPdf++;
  }

  checkStopped();
  return { text, dataMap };
}

function isExportUnavailable(err) {
  return !!(err && (err.denied || err.unavailable));
}

async function localizeAttachments(session, mdText, e, dir) {
  const bs = String.fromCharCode(92);
  if (mdText.indexOf(bs + '[') === -1) return { text: mdText };
  let html = '';
  try {
    const r = await fetch('https://' + session.host + '/wiki/' + e.node.wiki_token, { credentials: 'include' });
    if (r.status === 401) handleSessionError({ status: 401 });
    if (!r.ok) return { text: mdText };
    html = await r.text();
  } catch (err) {
    return { text: mdText };
  }
  const blocks = extractFiles(html);
  if (!blocks.length) return { text: mdText };

  const links = new Map();
  const used = new Set();
  for (const b of blocks) {
    checkStopped();
    const safe = safeName(b.name);
    let name = safe;
    let k = 2;
    while (used.has(name)) name = safe + '-' + k++;
    used.add(name);
    try {
      const blob = await fetchBinary('https://' + session.host + '/space/api/box/stream/download/all/' + b.token +
        '/?mount_node_token=' + encodeURIComponent(e.node.obj_token) + '&mount_point=docx_file', session.referer);
      checkStopped();
      await state.writer.write(dir + '/md/assets/' + e.base + '/files/' + name, blob);
      links.set(b.name, assetUrl('assets/' + e.base + '/files/' + name));
      state.files++;
      log('附件 ' + b.name + ' ' + (b.size / 1048576).toFixed(1) + 'MB');
    } catch (err) {
      checkStopped();
      handleSessionError(err);
      log('附件失败 ' + b.name + '：' + (err && err.message ? err.message : err));
    }
  }
  updateStats();
  return { text: replacePlaceholders(mdText, links) };
}

async function localize(session, mdText, base, dir, needData) {
  const urls = new Set();
  mapImageLinks(mdText, (alt, dest) => { if (/^https?:/.test(dest)) urls.add(dest); return dest; });
  if (!urls.size) return { text: mdText, dataMap: new Map() };

  const map = new Map();
  const dataMap = new Map();
  let n = 0;
  for (const url of urls) {
    checkStopped();
    try {
      const blob = await fetchBinary(url, session.referer);
      const name = 'image-' + String(++n).padStart(2, '0') + '.' + extOf(blob.type);
      checkStopped();
      await state.writer.write(dir + '/md/assets/' + base + '/' + name, blob);
      state.images++;
      map.set(url, assetUrl('assets/' + base + '/' + name));
      if (needData) dataMap.set(base + '/' + name, await blobToDataURL(blob));
    } catch (err) {
      checkStopped();
      handleSessionError(err);
      log('图片失败（' + base + '）：' + (err && err.message ? err.message : err));
    }
    updateStats();
  }
  return { text: mapImageLinks(mdText, (alt, dest) => map.get(dest) || dest), dataMap };
}
