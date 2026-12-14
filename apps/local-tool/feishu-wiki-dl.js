#!/usr/bin/env node
/**
 * feishu-wiki-dl.js
 * 按飞书 Wiki 的目录结构批量下载全部文档，导出 pdf / markdown / html。
 * 产物按格式分目录：html/、md/、pdf/；文件按 wiki 树先序加全局编号（01-、02-…）
 * 后平铺在各自目录，不再建子目录；图片按文档存到 md/assets/<编号-标题>/。
 * markdown 的图片下载到 md/assets/ 并用相对路径引用；html 内联图片为单文件。
 *
 * 用法:
 *   node feishu-wiki-dl.js --url <wiki链接> --cookie <cookie文件> --out <输出目录> [--formats pdf,md,html] [--concurrency 3] [--force] [--post]
 */
const { chromium, request } = require('playwright');
const fs = require('fs');
const path = require('path');
const MarkdownIt = require('markdown-it');
const { extractDoc } = require('./lib/extract-dom');
const { mapImageLinks, assetUrl, rebaseAssets } = require('./lib/md-images');
const { redact } = require('./lib/redact');
const { resolveCookieFile } = require('./lib/runtime-paths');

const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf('--' + name);
  if (i === -1) return def;
  const v = args[i + 1];
  return v && !v.startsWith('--') ? v : true;
};
const URL_ARG = opt('url');
const COOKIE_ARG = resolveCookieFile(process.cwd(), opt('cookie'));
const OUT_BASE = String(opt('out', 'out/wiki'));
let RUN_DIR = null;
const dirOf = fmt => path.join(RUN_DIR, fmt);
const FORMATS = String(opt('formats', 'md')).split(',').map(s => s.trim()).filter(Boolean);
const CONCURRENCY = Math.max(1, Math.min(3, Number(opt('concurrency', 2)) || 2));
const FORCE = !!opt('force', false);
const POST_ONLY = !!opt('post', false);
const LIST_ONLY = !!opt('list', false);
const ONLY_ARG = opt('only', '');
const ONLY = typeof ONLY_ARG === 'string' ? ONLY_ARG.split(',').map(s => s.trim()).filter(Boolean) : [];

const stamp = () => {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
};
const SERIAL_ARG = opt('serial', '');
const SERIAL = typeof SERIAL_ARG === 'string' && SERIAL_ARG ? SERIAL_ARG : stamp();

if (typeof URL_ARG !== 'string' || !URL_ARG.trim()) {
  console.error('请提供 --url 飞书 Wiki 链接（--post 同样需要链接和有效 Cookie）');
  console.error('用法: node feishu-wiki-dl.js --url <wiki链接> --cookie cookie.txt --out out/wiki --formats pdf,md,html');
  console.error('    --out 为根目录，自动创建 wiki-<流水号>-<名称> 子目录；--post 时填已有 wiki 目录');
  console.error('    只处理已有 md（下载图片、重建 html）: 加 --post');
  process.exit(1);
}

if (!FORMATS.length || FORMATS.some(fmt => !['md', 'html', 'pdf'].includes(fmt))) {
  console.error('--formats 仅支持 md、html、pdf，多个格式用逗号分隔');
  process.exit(1);
}
if (args.includes('--only') && !ONLY.length) {
  console.error('--only 需要至少一个文档标识，导出全部时请省略该参数');
  process.exit(1);
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const safeName = s => String(s).replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'untitled';

function loadCookies(file) {
  const raw = fs.readFileSync(file, 'utf8').trim();
  return raw.split(';').map(s => s.trim()).filter(Boolean).map(kv => {
    const i = kv.indexOf('=');
    return { name: kv.slice(0, i), value: kv.slice(i + 1) };
  }).filter(c => c.name);
}

const md = new MarkdownIt({ html: true, linkify: true, breaks: false });

const HTML_STYLE = [
  ':root{color-scheme:light}',
  '*{box-sizing:border-box}',
  'body{margin:0;background:#fff;color:#1f2329;font:16px/1.8 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",Helvetica,Arial,sans-serif}',
  'article{max-width:820px;margin:0 auto;padding:48px 32px 96px}',
  'h1{font-size:34px;line-height:1.35;margin:0 0 28px;font-weight:600}',
  'h2{font-size:26px;margin:40px 0 14px;font-weight:600}',
  'h3{font-size:21px;margin:32px 0 10px;font-weight:600}',
  'h4,h5,h6{font-size:17px;margin:24px 0 8px;font-weight:600}',
  'p{margin:12px 0}',
  'a{color:#3370ff;text-decoration:none}',
  'a:hover{text-decoration:underline}',
  'img{max-width:100%;height:auto;display:block;margin:12px 0;border-radius:4px}',
  'code{background:#f2f3f5;border-radius:4px;padding:2px 5px;font:14px/1.5 "SFMono-Regular",Consolas,Menlo,monospace;color:#d83931}',
  'pre{background:#f7f8fa;border:1px solid #e5e6eb;border-radius:8px;padding:14px 16px;overflow:auto;margin:14px 0}',
  'pre code{background:none;color:#1f2329;padding:0;font-size:13px;line-height:1.7}',
  'blockquote{margin:14px 0;padding:2px 14px;border-left:3px solid #dee0e3;color:#646a73}',
  'ul,ol{padding-left:26px;margin:10px 0}',
  'li{margin:4px 0}',
  'table{border-collapse:collapse;margin:14px 0;width:100%;font-size:15px}',
  'th,td{border:1px solid #dee0e3;padding:8px 12px;text-align:left}',
  'th{background:#f5f6f7;font-weight:600}',
  'hr{border:none;border-top:1px solid #dee0e3;margin:28px 0}',
  '@media print{article{max-width:none;padding:0}}'
].join('\n');

function mdToHtml(title, markdown) {
  const body = md.render(markdown);
  const t = String(title).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
  return '<!DOCTYPE html>\n<html lang="zh-CN"><head><meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">\n' +
    '<title>' + t + '</title>\n<style>' + HTML_STYLE + '</style>\n</head><body><article>\n' +
    body + '\n</article></body></html>';
}

async function fetchFullTree(ctx, host, spaceId, anchor, referer) {
  const mk = tok => host + '/space/api/wiki/v2/tree/get_info/?' + (spaceId ? 'space_id=' + encodeURIComponent(spaceId) + '&' : '') +
    'with_space=true&with_perm=true&expand_shortcut=true&need_shared=true&exclude_fields=5&with_deleted=true' +
    (tok ? '&wiki_token=' + encodeURIComponent(tok) : '');
  const readPage = async tok => {
    let response;
    try {
      response = await ctx.request.get(mk(tok), { headers: { referer }, timeout: 30000 });
    } catch (error) {
      // Playwright 有时只在首行保留系统错误码，后续请求日志不参与判断。
      if (error.code === 'EACCES' || /^[^\r\n]*\bconnect EACCES\b/.test(error.message)) {
        throw new Error('本地进程连接飞书被拒绝（EACCES），请检查 Node.js 的联网权限，在允许联网的终端重新启动后重试');
      }
      throw error;
    }
    if (!response.ok()) throw new Error('目录请求 HTTP ' + response.status() + '，请确认链接可访问、Cookie 有效');
    let data;
    try { data = await response.json(); }
    catch (e) { throw new Error('目录接口未返回 JSON，请重新登录并更新 Cookie'); }
    if (data.code === 5) {
      throw new Error('飞书登录已失效，请点击「登录飞书」完成重新登录后，再读取目录树');
    }
    if (data.code !== 0 || !data.data || !data.data.tree) {
      throw new Error('获取目录失败: ' + (data.msg || data.message || '返回数据缺少目录') +
        '（code ' + data.code + '），请确认账号有权访问并更新 Cookie');
    }
    return data;
  };
  const nodes = {};
  const childMap = {};
  let rootList = [];
  const merge = t => {
    if (!t) return;
    Object.assign(nodes, t.nodes || {});
    for (const k of Object.keys(t.child_map || {})) {
      childMap[k] = [...new Set([...(childMap[k] || []), ...(t.child_map[k] || [])])];
    }
    if ((t.root_list || []).length && !rootList.length) rootList = t.root_list;
  };
  const first = await readPage(anchor);
  merge(first.data.tree);
  const queried = new Set();
  for (let round = 0; round < 100; round++) {
    const pending = Object.values(nodes).filter(n => n.has_child && !queried.has(n.wiki_token));
    if (!pending.length) break;
    for (const n of pending) {
      queried.add(n.wiki_token);
      try {
        const j = await readPage(n.wiki_token);
        if (j.data && j.data.tree) merge(j.data.tree);
      } catch (e) { /* 忽略单个节点失败 */ }
    }
  }
  return { nodes, childMap, rootList, meta: first.data.space || first.data.tree.space || {} };
}

function buildTree(nodes, childMap, rootList) {
  const byParent = {};
  for (const n of Object.values(nodes)) {
    (byParent[n.parent_wiki_token] = byParent[n.parent_wiki_token] || []).push(n);
  }
  const seen = new Set();
  const build = n => {
    if (!n || seen.has(n.wiki_token)) return null;
    seen.add(n.wiki_token);
    const kids = (childMap[n.wiki_token] || []).map(t => nodes[t]).filter(Boolean);
    const extra = (byParent[n.wiki_token] || []).filter(k => !(childMap[n.wiki_token] || []).includes(k.wiki_token));
    const all = kids.concat(extra).sort((a, b) => (a.sort_id || 0) - (b.sort_id || 0));
    return { node: n, children: all.map(build).filter(Boolean) };
  };
  const roots = (rootList.length ? rootList.map(t => nodes[t]) : Object.values(nodes).filter(n => !nodes[n.parent_wiki_token])).filter(Boolean);
  return roots.map(build).filter(Boolean);
}

function flattenTree(tree) {
  const out = [];
  let seq = 0;
  const num = () => String(++seq).padStart(2, '0');
  const walk = (item, depth) => {
    const base = num() + '-' + safeName(item.node.title);
    out.push({ node: item.node, base, hasKids: item.children.length > 0, depth });
    for (const c of item.children) walk(c, depth + 1);
  };
  for (const r of tree) walk(r, 0);
  return out;
}

async function main() {
  if (LIST_ONLY) console.log = (...a) => console.error(...a); // 保证 stdout 只有 JSON
  console.log('并发 ' + CONCURRENCY + ' 篇（上限 3）');
  const cookies = loadCookies(COOKIE_ARG);
  if (!cookies.length) throw new Error('cookie 文件为空: ' + COOKIE_ARG);
  console.log('Wiki 流水号 ' + SERIAL + ' · ' + new Date().toLocaleString('zh-CN', { hour12: false }));

  const u = new URL(URL_ARG);
  const tokenMatch = u.pathname.match(/^\/wiki\/([A-Za-z0-9]+)\/?$/);
  if (u.protocol !== 'https:' || !/(^|\.)feishu\.cn$/i.test(u.hostname) || !tokenMatch) {
    throw new Error('请填写有效的飞书 Wiki 链接（https://租户.feishu.cn/wiki/文档标识）');
  }
  const anchor = tokenMatch[1];
  const host = u.origin;
  const csrf = cookies.find(c => c.name === '_csrf_token');
  if (!csrf) throw new Error('cookie 中缺少 _csrf_token，请从浏览器重新复制');
  const referer = URL_ARG;
  const storageState = { cookies: cookies.map(c => ({ name: c.name, value: c.value, domain: '.feishu.cn', path: '/', secure: true, httpOnly: false, sameSite: 'Lax', expires: -1 })), origins: [] };
  const browser = LIST_ONLY ? null : await chromium.launch({ channel: 'chrome', headless: true });
  let ctx;
  try {
  ctx = LIST_ONLY
    ? { request: await request.newContext({ storageState, timeout: 30000 }) }
    : await browser.newContext({ locale: 'zh-CN', acceptDownloads: true, storageState });

  const { nodes, childMap, rootList, meta } = await fetchFullTree(ctx, host, null, anchor, referer);
  const spaceId = meta.space_id || '';
  const entries = flattenTree(buildTree(nodes, childMap, rootList));

  // --list：只输出目录清单供界面勾选，不创建目录、不导出
  if (LIST_ONLY) {
    const out = {
      space: String(meta.space_name || meta.name || meta.title || '').trim(),
      entries: entries.map(e => ({ title: e.node.title, base: e.base, depth: e.depth, hasKids: e.hasKids, wiki: e.node.wiki_token }))
    };
    process.stdout.write(JSON.stringify(out));
    return;
  }

  if (!entries.length) throw new Error('目录为空，无法导出文档');

  // --only：按勾选的 wiki_token（或旧 base）过滤，并对选中项重新连续编号
  if (ONLY.length) {
    const set = new Set(ONLY);
    const picked = entries.filter(e => set.has(e.node.wiki_token) || set.has(e.base));
    if (!picked.length) throw new Error('--only 未匹配到文档，请检查选中的文档');
    entries.length = 0;
    picked.forEach((e, i) => {
      e.base = String(i + 1).padStart(2, '0') + '-' + safeName(e.node.title);
      entries.push(e);
    });
    console.log('按勾选导出 ' + entries.length + ' 篇');
  }

  if (POST_ONLY) {
    RUN_DIR = path.resolve(process.cwd(), OUT_BASE);
    if (!fs.existsSync(RUN_DIR)) throw new Error('目录不存在: ' + OUT_BASE);
    if (!fs.existsSync(path.join(RUN_DIR, 'md'))) throw new Error('缺少 md 目录，请选择导出生成的 wiki 目录');
  } else {
    const rawName = String(meta.space_name || meta.name || meta.title || '').trim();
    const namePart = rawName.replace(/[\\/:*?"<>|\r\n\t]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
    const folder = 'wiki-' + SERIAL + (namePart ? '-' + namePart : '');
    const base = path.resolve(process.cwd(), OUT_BASE);
    let runDir = path.join(base, folder);
    for (let i = 2; fs.existsSync(runDir); i++) runDir = path.join(base, folder + '-' + i);
    RUN_DIR = runDir;
    for (const f of FORMATS) fs.mkdirSync(dirOf(f), { recursive: true });
    console.log('输出目录 ' + path.relative(process.cwd(), runDir).split(path.sep).join('/') + (namePart ? '' : '（未获取到 wiki 名称）'));
  }

  const treePath = path.join(dirOf('md'), '_tree.json');
  fs.mkdirSync(path.dirname(treePath), { recursive: true });
  const newTree = JSON.stringify(entries.map(e => ({ title: e.node.title, base: e.base, depth: e.depth, hasKids: e.hasKids, obj: e.node.obj_token, wiki: e.node.wiki_token })), null, 1);
  const tokens = list => { try { return JSON.parse(list).map(e => e.wiki).join(','); } catch (err) { return ''; } };
  if (fs.existsSync(treePath) && tokens(fs.readFileSync(treePath, 'utf8')) !== entries.map(e => e.node.wiki_token).join(',')) {
    const bak = treePath + '.' + SERIAL + '.bak';
    fs.copyFileSync(treePath, bak);
    console.log('目录已变化，原清单备份为 ' + path.basename(bak));
  }
  fs.writeFileSync(treePath, newTree);
  console.log('空间 ' + spaceId + ' 共 ' + entries.length + ' 个文档');

  const H = { 'x-csrftoken': csrf.value, 'content-type': 'application/json', referer, origin: host };
  const imgCache = new Map();

  async function exportFile(node, ext) {
    const body = { type: 'docx', token: node.obj_token, file_extension: ext, event_source: 1, need_comment: false, need_wiki: true, wiki_token: node.wiki_token };
    let ticket = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      let j = null;
      try {
        const c = await ctx.request.post(host + '/space/api/export/create/', { data: body, headers: H });
        const txt = await c.text();
        j = txt && txt.trim() ? JSON.parse(txt) : null;
      } catch (e) { j = null; }
      if (j && j.code === 0 && j.data && j.data.ticket) { ticket = j.data.ticket; break; }
      if (j && j.code === 1002) throw new Error('无导出权限');
      if (attempt === 2) throw new Error('创建导出任务失败: ' + (j ? (j.msg || JSON.stringify(j).slice(0, 120)) : '响应为空'));
      await sleep(3000);
    }
    for (let i = 0; i < 120; i++) {
      await sleep(1500);
      let j = null;
      try {
        const rr = await ctx.request.get(host + '/space/api/export/result/' + ticket + '?token=' + encodeURIComponent(node.obj_token) + '&type=' + ext, { headers: { referer }, timeout: 60000 });
        const txt = await rr.text();
        if (!txt || !txt.trim()) { await sleep(2000); continue; }
        j = JSON.parse(txt);
      } catch (e) { await sleep(2000); continue; }
      const r = j.data && j.data.result;
      if (r && r.file_token) {
        const url = 'https://internal-api-drive-stream.feishu.cn/space/api/box/stream/download/all/' + r.file_token + '/?mount_point=export&mount_node_token=' + encodeURIComponent(node.obj_token);
        const buffer = await downloadWithRetry(url, referer);
        if (!buffer.length || (ext === 'md' && !buffer.toString('utf8').trim())) throw new Error('导出文件为空');
        if (ext === 'pdf' && !buffer.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('导出文件缺少 PDF 文件头');
        return buffer;
      }
      if (r && r.job_status === 3) throw new Error('导出失败: ' + (r.job_error_msg || ''));
    }
    throw new Error('导出超时');
  }

  // 下载导出文件：网络类错误与 429 重试，其余 4xx 直接失败
  async function downloadWithRetry(url, referer) {
    let lastErr = null;
    for (let i = 0; i < 3; i++) {
      try {
        const dl = await ctx.request.get(url, { headers: { referer }, timeout: 120000 });
        if (dl.status() === 200) return Buffer.from(await dl.body());
        lastErr = new Error('下载失败 HTTP ' + dl.status());
        if (dl.status() >= 400 && dl.status() < 500 && dl.status() !== 429) break;
      } catch (e) {
        lastErr = e;
      }
      if (i < 2) await sleep(2000 * Math.pow(2, i));
    }
    throw lastErr || new Error('下载失败');
  }

  async function fetchBinary(url) {
    if (imgCache.has(url)) return imgCache.get(url);
    let lastErr = null;
    for (let i = 0; i < 3; i++) {
      try {
        const r = await ctx.request.get(url, { headers: { referer }, timeout: 60000 });
        if (r.status() !== 200) {
          lastErr = new Error('HTTP ' + r.status());
          if (r.status() >= 400 && r.status() < 500 && r.status() !== 429) break;
        } else {
          const buf = Buffer.from(await r.body());
          const ct = (r.headers()['content-type'] || 'image/png').split(';')[0];
          const out = { buf, ct };
          imgCache.set(url, out);
          return out;
        }
      } catch (e) {
        lastErr = e;
      }
      if (i < 2) await sleep(1000 * Math.pow(2, i));
    }
    throw lastErr || new Error('下载失败');
  }

  const extOf = ct => ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/bmp': 'bmp' }[ct] || 'png');

  async function localizeImages(markdown, base) {
    const remote = new Set();
    mapImageLinks(markdown, (alt, dest) => { if (/^https?:/.test(dest)) remote.add(dest); return dest; });
    if (!remote.size) return mapImageLinks(markdown, (alt, dest) => dest);
    const assetDir = path.join(dirOf('md'), 'assets', base);
    fs.mkdirSync(assetDir, { recursive: true });
    const map = new Map();
    let n = 0;
    for (const url of remote) {
      try {
        const { buf, ct } = await fetchBinary(url);
        const name = 'image-' + String(++n).padStart(2, '0') + '.' + extOf(ct);
        const target = path.join(assetDir, name);
        fs.writeFileSync(target, buf);
        map.set(url, assetUrl('assets/' + base + '/' + name));
      } catch (e) { /* 单张失败保留原链接 */ }
    }
    return mapImageLinks(markdown, (alt, dest) => map.has(dest) ? map.get(dest) : dest);
  }

  // 附件本地化：飞书 md 里附件只留 \[文件名\]，从文档页 SSR 数据取 token 后下载并补链接
  const BACKSLASH = String.fromCharCode(92);

  function unescapeMdText(s) {
    let out = '';
    for (let i = 0; i < s.length; i++) {
      if (s[i] === BACKSLASH && i + 1 < s.length) { out += s[i + 1]; i++; }
      else out += s[i];
    }
    return out;
  }

  function replaceAttachPlaceholders(md, links) {
    const open = BACKSLASH + '[';
    const close = BACKSLASH + ']';
    let out = '';
    let i = 0;
    while (true) {
      const s = md.indexOf(open, i);
      if (s === -1) { out += md.slice(i); break; }
      const e = md.indexOf(close, s + open.length);
      if (e === -1) { out += md.slice(i); break; }
      const inner = md.slice(s + open.length, e);
      const plain = unescapeMdText(inner);
      const hit = links.get(plain);
      out += md.slice(i, s) + (hit ? '[' + plain + '](' + hit + ')' : md.slice(s, e + close.length));
      i = e + close.length;
    }
    return out;
  }

  async function localizeAttachments(mdText, node, base) {
    if (!/\\\[/.test(mdText)) return mdText;
    let html = '';
    try {
      const r = await ctx.request.get(host + '/wiki/' + node.wiki_token, { headers: { referer }, timeout: 60000 });
      if (r.status() !== 200) return mdText;
      html = await r.text();
    } catch (e) {
      return mdText;
    }
    const re = /"file":\{"token":"([A-Za-z0-9_-]+)","mimeType":"([^"]*)","size":(\d+),"name":"((?:[^"\\]|\\.)*)"/g;
    const blocks = [];
    let m;
    while ((m = re.exec(html))) {
      if (/^image\//i.test(m[2])) continue;
      let name = m[4];
      try { name = JSON.parse('"' + m[4] + '"'); } catch (e) { /* 保留原样 */ }
      blocks.push({ token: m[1], size: Number(m[3]), name });
    }
    if (!blocks.length) return mdText;

    const dir = path.join(dirOf('md'), 'assets', base, 'files');
    fs.mkdirSync(dir, { recursive: true });
    const links = new Map();
    const used = new Set();
    for (const b of blocks) {
      if (!b.name) continue;
      const safe = safeName(b.name);
      let name = safe;
      let i = 2;
      while (used.has(name)) name = safe + '-' + i++;
      used.add(name);
      const target = path.join(dir, name);
      try {
        if (!fs.existsSync(target) || fs.statSync(target).size !== b.size) {
          const url = host + '/space/api/box/stream/download/all/' + b.token + '/?mount_node_token=' + encodeURIComponent(node.obj_token) + '&mount_point=docx_file';
          fs.writeFileSync(target, await downloadWithRetry(url, referer));
        }
        links.set(b.name, assetUrl('assets/' + base + '/files/' + name));
        console.log('    附件 ' + b.name + ' ' + (b.size / 1048576).toFixed(1) + 'MB');
      } catch (e) {
        console.log('    附件失败 ' + b.name + ': ' + redact(e.message));
      }
    }
    if (!links.size) return mdText;
    return replaceAttachPlaceholders(mdText, links);
  }

  async function embedImages(html, mdFile) {
    const re = /<img[^>]*?src="([^"]+)"/g;
    const urls = [...new Set([...html.matchAll(re)].map(m => m[1]))];
    for (const u of urls) {
      let dataUrl = null;
      try {
        if (/^https?:/.test(u)) {
          const { buf, ct } = await fetchBinary(u);
          dataUrl = 'data:' + ct + ';base64,' + buf.toString('base64');
        } else if (!/^data:/.test(u)) {
          const local = path.resolve(path.dirname(mdFile), decodeURIComponent(u));
          if (fs.existsSync(local)) {
            const buf = fs.readFileSync(local);
            const ext = path.extname(local).slice(1).toLowerCase();
            const ct = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' }[ext] || 'image/png';
            dataUrl = 'data:' + ct + ';base64,' + buf.toString('base64');
          }
        }
      } catch (e) { /* 忽略 */ }
      if (dataUrl) html = html.split('"' + u + '"').join('"' + dataUrl + '"');
    }
    return html;
  }

  async function htmlToPdf(html, pdfFile) {
    const p = await ctx.newPage();
    await p.setViewportSize({ width: 1282, height: 1813 });
    await p.setContent(html, { waitUntil: 'load', timeout: 120000 });
    await p.waitForTimeout(1500);
    await p.pdf({ path: pdfFile, width: '1282px', height: '1813px', printBackground: true, margin: { top: '0', bottom: '0', left: '0', right: '0' } });
    await p.close();
  }

  let done = 0;
  const failed = [];
  const tasks = entries.slice();
  const worker = async () => {
    while (tasks.length) {
      const entry = tasks.shift();
      const node = entry.node;
      const base = entry.base;
      const mdFile = path.join(dirOf('md'), base + '.md');
      const label = entry.retried ? '重试 ' + node.title : '[' + (++done) + '/' + entries.length + '] ' + node.title;
      const errs = [];
      let mdRaw = null;
      if (POST_ONLY) {
        try {
          const text = fs.readFileSync(mdFile, 'utf8');
          if (!text.trim()) throw new Error('Markdown 文件为空');
          mdRaw = text;
        } catch (e) {
          const err = e.code === 'ENOENT' ? '缺少 Markdown 文件' : e.message;
          errs.push({ title: node.title, fmt: 'md', err });
          console.log(label + ' md 失败: ' + redact(err));
        }
      } else if (FORMATS.includes('md') || FORMATS.includes('html')) {
        try {
          mdRaw = (!FORCE && fs.existsSync(mdFile) && fs.statSync(mdFile).size > 0)
            ? fs.readFileSync(mdFile, 'utf8')
            : (await exportFile(node, 'md')).toString('utf8');
        } catch (e) {
          if (e.message !== '无导出权限') {
            errs.push({ title: node.title, fmt: 'md', err: e.message });
            console.log(label + ' md 失败: ' + redact(e.message));
          } else {
            try {
              const r = await extractDoc(ctx, { url: host + '/wiki/' + node.wiki_token });
              mdRaw = r.data.md;
              if (r.data.images && Object.keys(r.data.images).length) {
                const assetDir = path.join(dirOf('md'), 'assets', base);
                fs.mkdirSync(assetDir, { recursive: true });
                let n = 0;
                for (const src of Object.keys(r.data.images)) {
                  const m = String(r.data.images[src]).match(/^data:(image\/[a-z0-9+.-]+);base64,(.*)$/i);
                  if (!m) continue;
                  const ext = ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' }[m[1].toLowerCase()] || 'png');
                  const name = 'image-' + String(++n).padStart(2, '0') + '.' + ext;
                  const target = path.join(assetDir, name);
                  fs.writeFileSync(target, Buffer.from(m[2], 'base64'));
                  mdRaw = mdRaw.split('__IMG__' + src + '__').join(assetUrl('assets/' + base + '/' + name));
                }
              }
              mdRaw = mdRaw.replace(/__IMG__[^_]+?__/g, '');
              if (!/^#\s+/.test(mdRaw.trim())) mdRaw = '# ' + node.title + '\n\n' + mdRaw;
              await r.page.close();
              console.log(label + ' 导出被禁止，已用页面提取（' + (r.data.blocks || 0) + ' 块）');
            } catch (e2) {
              errs.push({ title: node.title, fmt: 'md', err: '无导出权限且提取失败: ' + e2.message });
              console.log(label + ' 提取失败: ' + redact(e2.message));
            }
          }
        }
      }

      const order = POST_ONLY ? ['md', 'html'] : ['md', 'html', 'pdf'].filter(f => FORMATS.includes(f));
      for (const fmt of order) {
        const file = path.join(dirOf(fmt), base + '.' + fmt);
        try {
          if (fmt === 'md') {
            if (mdRaw === null) continue;
            const localized = await localizeImages(mdRaw, base);
            const withFiles = await localizeAttachments(localized, node, base);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            if (POST_ONLY || FORCE || !fs.existsSync(file) || withFiles !== mdRaw) fs.writeFileSync(file, withFiles);
            mdRaw = withFiles;
            console.log(label + ' md ok');
          } else if (fmt === 'html') {
            if (mdRaw === null) continue;
            if (!FORCE && !POST_ONLY && fs.existsSync(file) && fs.statSync(file).size > 0) continue;
            const htmlMd = rebaseAssets(mdRaw, '../md/assets');
            const html = await embedImages(mdToHtml(node.title, htmlMd), mdFile);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, html);
            console.log(label + ' html ok');
          } else {
            if (!FORCE && fs.existsSync(file) && fs.statSync(file).size > 0) continue;
            fs.mkdirSync(path.dirname(file), { recursive: true });
            try {
              const buf = await exportFile(node, fmt);
              fs.writeFileSync(file, buf);
            } catch (e) {
              if (e.message !== '无导出权限') throw e;
              if (!fs.existsSync(mdFile)) throw e;
              await htmlToPdf(await embedImages(mdToHtml(node.title, fs.readFileSync(mdFile, 'utf8')), mdFile), file);
            }
            console.log(label + ' ' + fmt + ' ok');
          }
        } catch (e) {
          errs.push({ title: node.title, fmt, err: e.message });
          console.log(label + ' ' + fmt + ' 失败: ' + redact(e.message));
        }
      }

      if (errs.length) {
        if (!entry.retried) {
          entry.retried = true;
          console.log(label + ' 有 ' + errs.length + ' 项失败，2 秒后重试一次');
          await sleep(2000);
          tasks.push(entry);
        } else {
          failed.push(...errs);
        }
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, CONCURRENCY) }, worker));

  console.log('\n完成 ' + entries.length + ' 个文档，失败 ' + failed.length + ' 项');
  const failedPath = path.join(RUN_DIR, '_failed.json');
  const report = failed.map(f => ({ title: f.title, fmt: f.fmt, err: redact(f.err) }));
  for (const f of report) console.log(' - ' + f.title + ' [' + f.fmt + '] ' + f.err);
  if (failed.length) process.exitCode = 1;
  // 补资源只重跑本次选中的 MD、HTML，保留未处理的失败项。
  if (POST_ONLY && fs.existsSync(failedPath)) {
    const titles = new Set(entries.map(e => e.node.title));
    const previous = JSON.parse(fs.readFileSync(failedPath, 'utf8'));
    for (const f of previous) {
      if (!titles.has(f.title) || !['md', 'html'].includes(f.fmt)) {
        report.push({ title: f.title, fmt: f.fmt, err: redact(f.err) });
      }
    }
    if (!report.length) fs.unlinkSync(failedPath);
  }
  if (report.length) fs.writeFileSync(failedPath, JSON.stringify(report, null, 2));
  } finally {
    if (browser) await browser.close();
    else if (ctx) await ctx.request.dispose();
  }
}

main().catch(e => { console.error('ERROR:', redact(e.message)); process.exit(1); });
