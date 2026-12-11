import { parseWikiUrl, detectSession, loadTree, exportOne, fetchBinary } from './lib/feishu.js';
import { mapImageLinks } from './lib/md-images.js';
import { buildBundle, renderPage, blobToDataURL } from './lib/assemble.js';
import { pickDirectory, supportsDirectoryPicker } from './lib/writer.js';
import { safeName, renumber } from './lib/naming.js';
import { extractFiles, replacePlaceholders } from './lib/attachments.js';

const $ = id => document.getElementById(id);
const state = { running: false, stop: false, writer: null, files: 0, images: 0, fails: 0, done: 0, failed: [], entries: null, picked: new Set(), treeForUrl: '', space: null };

const pad = n => String(n).padStart(2, '0');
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

function setBusy(busy) {
  $('start').disabled = busy;
  $('stop').disabled = !busy;
  $('pick').disabled = busy;
  $('url').disabled = busy;
  $('loadTree').disabled = busy;
  $('pickAll').disabled = busy || !state.entries;
  $('pickNone').disabled = busy || !state.entries;
}

function progress(done, total) {
  const pct = total ? Math.min(100, Math.round(done / total * 100)) : 0;
  $('bar').style.width = pct + '%';
  $('stat').textContent = total ? done + ' / ' + total + '（' + pct + '%）' : '待开始';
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
  if (!total) { $('treeStat').textContent = '未读取 · 默认全部'; return; }
  $('treeStat').textContent = '已选 ' + state.picked.size + ' / ' + total + ' 篇' + (state.picked.size === total ? '（全部）' : '');
}

function renderTree() {
  const box = $('treeBox');
  if (!state.entries) {
    box.className = 'tree empty';
    box.textContent = '点「读取目录树」后可勾选要导出的文档；不读取则导出全部';
    return;
  }
  box.className = 'tree';
  box.innerHTML = '';
  state.entries.forEach((e, i) => {
    const label = document.createElement('label');
    label.className = 'tree-node' + (e.hasKids ? ' dir' : '');
    label.dataset.i = String(i);
    label.style.paddingLeft = (e.depth * 18 + 6) + 'px';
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

async function ensureTree(session, url, selectAll, force) {
  if (!force && state.entries && state.treeForUrl === url) return state.entries;
  log('读取目录树…');
  const { entries, space } = await loadTree(session, m => { if (m.indexOf('展开「') === 0) log(m); });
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

$('loadTree').addEventListener('click', async () => {
  const url = $('url').value.trim();
  const parsed = parseWikiUrl(url);
  if (!parsed) { log('链接格式不对，应为 https://xxx.feishu.cn/wiki/xxxxxxxx'); return; }
  const btn = $('loadTree');
  btn.disabled = true;
  try {
    const session = await detectSession(parsed);
    $('loginTag').textContent = session.loggedIn ? '已登录 ' + session.host : '未登录飞书';
    $('loginTag').className = 'login ' + (session.loggedIn ? 'ok' : 'bad');
    if (!session.loggedIn) throw new Error('未检测到飞书登录态，请先登录 ' + parsed.host);
    await ensureTree(session, url, false, true);
  } catch (e) {
    log('读取目录失败：' + (e && e.message ? e.message : e));
  } finally {
    btn.disabled = false;
    $('pickAll').disabled = !state.entries;
    $('pickNone').disabled = !state.entries;
  }
});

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
  if (!parsed) { log('链接格式不对，应为 https://xxx.feishu.cn/wiki/xxxxxxxx'); return; }
  const formats = collectFormats();
  if (!formats.length) { log('至少选择一种导出格式'); return; }
  if (!state.writer) {
    const ok = await chooseDirSafe();
    if (!ok) return;
  }

  state.running = true;
  state.stop = false;
  state.files = 0;
  state.images = 0;
  state.fails = 0;
  state.done = 0;
  state.failed = [];
  updateStats();
  setBusy(true);
  $('bar').style.width = '0%';

  try {
    const session = await detectSession(parsed);
    $('loginTag').textContent = session.loggedIn ? '已登录 ' + session.host : '未登录飞书';
    $('loginTag').className = 'login ' + (session.loggedIn ? 'ok' : 'bad');
    if (!session.loggedIn) throw new Error('未检测到飞书登录态，请在同一浏览器登录 ' + parsed.host + ' 后重试');

    const entriesAll = await ensureTree(session, $('url').value.trim(), true);
    const chosen = entriesAll.filter(e => state.picked.has(e.node.wiki_token));
    if (!chosen.length) throw new Error('没有勾选任何文档，请先勾选或点「全选」');
    const selected = renumber(chosen);
    if (selected.length < entriesAll.length) log('按勾选导出 ' + selected.length + ' / ' + entriesAll.length + ' 篇');

    const wikiName = (state.space && (state.space.space_name || state.space.name)) || parsed.token;
    const dir = 'wiki-' + stamp() + '-' + safeName(wikiName);
    log('输出目录：' + dir);

    const total = selected.length;
    const concurrency = Math.max(1, Math.min(3, Number($('concurrency').value) || 2));
    const docs = new Map();
    const queue = selected.slice();
    let started = 0;

    const worker = async () => {
      while (queue.length && !state.stop) {
        const e = queue.shift();
        const idx = ++started;
        $('current').textContent = '[' + idx + '/' + total + '] ' + e.node.title;
        try {
          const text = await handleEntry(session, e, dir, formats, docs);
          if (text) docs.set(e.base, { text });
          state.done++;
          log('✓ ' + e.node.title);
        } catch (err) {
          state.fails++;
          state.failed.push(e.node.title + '：' + (err && err.message ? err.message : err));
          log('✗ ' + e.node.title + '：' + (err && err.message ? err.message : err));
        }
        progress(state.done + state.fails, total);
        updateStats();
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));

    if (!state.stop && $('merge').checked && docs.size) {
      log('合并文档…');
      const built = buildBundle(selected, docs, wikiName);
      await state.writer.write(dir + '/md/全部文档.md', built.md);
      await state.writer.write(dir + '/html/index.html', built.html);
      state.files += 2;
      updateStats();
      log('合并完成：md/全部文档.md、html/index.html');
    }

    $('stat').textContent = state.stop ? '已停止' : '已完成';
    log((state.stop ? '已停止' : '完成') + '：文档 ' + state.done + '，文件 ' + state.files + '，图片 ' + state.images + '，失败 ' + state.fails);
    if (state.failed.length) {
      log('失败明细：');
      state.failed.slice(0, 10).forEach(f => log('  - ' + f));
    }
  } catch (e) {
    $('stat').textContent = '失败';
    log('失败：' + (e && e.message ? e.message : e));
  } finally {
    state.running = false;
    setBusy(false);
    $('current').textContent = '—';
  }
});

$('stop').addEventListener('click', () => {
  if (!state.running) return;
  state.stop = true;
  log('收到停止指令，当前文档完成后停止…');
  $('stat').textContent = '停止中';
});

async function handleEntry(session, e, dir, formats, docs) {
  const needMd = formats.includes('md') || formats.includes('html') || $('merge').checked;
  let mdText = null;
  if (needMd) {
    const blob = await exportOne(session, e.node, 'md');
    mdText = await blob.text();
  }

  let text = mdText || '';
  if (mdText !== null) {
    const res = await localize(session, mdText, e.base, dir, formats.includes('html'));
    text = res.text;
    const att = await localizeAttachments(session, text, e, dir);
    text = att.text;
    if (formats.includes('md')) {
      await state.writer.write(dir + '/md/' + e.base + '.md', text);
      state.files++;
    }
    if (formats.includes('html')) {
      await state.writer.write(dir + '/html/' + e.base + '.html', renderPage(e.node.title, text, e.base, res.dataMap));
      state.files++;
    }
  }

  if (formats.includes('pdf')) {
    const pdf = await exportOne(session, e.node, 'pdf');
    await state.writer.write(dir + '/pdf/' + e.base + '.pdf', pdf);
    state.files++;
  }

  return text;
}

async function localizeAttachments(session, mdText, e, dir) {
  const bs = String.fromCharCode(92);
  if (mdText.indexOf(bs + '[') === -1) return { text: mdText };
  let html = '';
  try {
    const r = await fetch('https://' + session.host + '/wiki/' + e.node.wiki_token, { credentials: 'include' });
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
    const safe = safeName(b.name);
    let name = safe;
    let k = 2;
    while (used.has(name)) name = safe + '-' + k++;
    used.add(name);
    try {
      const blob = await fetchBinary('https://' + session.host + '/space/api/box/stream/download/all/' + b.token +
        '/?mount_node_token=' + encodeURIComponent(e.node.obj_token) + '&mount_point=docx_file', session.referer);
      await state.writer.write(dir + '/md/assets/' + e.base + '/files/' + name, blob);
      links.set(b.name, 'assets/' + e.base + '/files/' + name);
      state.files++;
      log('附件 ' + b.name + ' ' + (b.size / 1048576).toFixed(1) + 'MB');
    } catch (err) {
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
    try {
      const blob = await fetchBinary(url, session.referer);
      const name = 'image-' + String(++n).padStart(2, '0') + '.' + extOf(blob.type);
      await state.writer.write(dir + '/md/assets/' + base + '/' + name, blob);
      state.images++;
      map.set(url, 'assets/' + base + '/' + name);
      if (needData) dataMap.set(base + '/' + name, await blobToDataURL(blob));
    } catch (err) {
      log('图片失败（' + base + '）：' + (err && err.message ? err.message : err));
    }
    updateStats();
  }
  return { text: mapImageLinks(mdText, (alt, dest) => map.get(dest) || dest), dataMap };
}
