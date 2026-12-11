#!/usr/bin/env node
/**
 * ui-server.js —— feishu-wiki-dl 的本地可视化界面。
 * 在 127.0.0.1 启动小服务，网页中配置参数后点击运行，命令行由服务拼接。
 * 用法: node ui-server.js [--port 7788] [--no-open]
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

const TOOL = __dirname;
const ROOT = path.resolve(TOOL, '..');
const UI_DIR = path.join(TOOL, 'ui');
const DEFAULT_COOKIE = 'cookie.txt';
const DEFAULT_OUT = 'out/wiki';
const HOST = '127.0.0.1';

const argv = process.argv.slice(2);
function argVal(name, def) {
  const i = argv.indexOf('--' + name);
  if (i === -1) return def;
  const v = argv[i + 1];
  return v && v.charAt(0) !== '-' ? v : true;
}
const PORT = Number(argVal('port', 7788)) || 7788;
const AUTO_OPEN = !argVal('no-open', false);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8'
};

/* ---------- 任务 ---------- */
let job = null;
let seq = 0;

const running = () => !!(job && job.status === 'running');

function addLine(stream, text) {
  if (!job) return;
  const id = job.lineCount++;
  job.lines.push({ i: id, t: text, s: stream });
  if (job.lines.length > 4000) job.lines.splice(0, job.lines.length - 4000);
  if (stream === 'out') {
    const m = /^\[(\d+)\/(\d+)\]\s*(.*)$/.exec(text);
    if (m) {
      job.progress.done = Number(m[1]);
      job.progress.total = Number(m[2]);
      job.progress.label = m[3];
    } else if (/^输出目录\s+/.test(text)) {
      job.outDir = text.replace(/^输出目录\s+/, '').replace(/（未获取到 wiki 名称）$/, '').trim();
      job.progress.label = text;
    } else if (/^完成 /.test(text)) {
      job.progress.label = text;
    }
  }
}

function jobBrief() {
  if (!job) return { status: 'idle' };
  return {
    id: job.id,
    serial: job.serial,
    outDir: job.outDir,
    kind: job.kind,
    status: job.status,
    progress: job.progress,
    startedAt: job.startedAt,
    endedAt: job.endedAt,
    exitCode: job.exitCode
  };
}

function startJob(kind, script, cliArgs, serial) {
  if (running()) return { error: '已有任务在运行，请先等待完成或点击停止' };
  const file = path.join(TOOL, script);
  if (!fs.existsSync(file)) return { error: '脚本不存在: ' + script };

  job = {
    id: ++seq,
    serial: serial || stamp(),
    outDir: null,
    kind: kind,
    status: 'running',
    stopped: false,
    lines: [],
    lineCount: 0,
    progress: { done: 0, total: 0, label: '' },
    startedAt: Date.now(),
    endedAt: null,
    exitCode: null
  };

  let child;
  try {
    child = spawn(process.execPath, [file].concat(cliArgs), { cwd: ROOT, windowsHide: true });
  } catch (e) {
    job.status = 'error';
    job.endedAt = Date.now();
    addLine('err', '启动失败: ' + e.message);
    return { error: '启动失败: ' + e.message };
  }
  job.child = child;
  addLine('sys', 'Wiki 流水号 ' + job.serial + ' · ' + new Date(job.startedAt).toLocaleString('zh-CN', { hour12: false }));

  const buf = { out: '', err: '' };
  function feed(stream, chunk) {
    buf[stream] += chunk.toString('utf8');
    let i;
    while ((i = buf[stream].indexOf('\n')) >= 0) {
      addLine(stream, buf[stream].slice(0, i).replace(/\r$/, ''));
      buf[stream] = buf[stream].slice(i + 1);
    }
  }
  child.stdout.on('data', function (c) { feed('out', c); });
  child.stderr.on('data', function (c) { feed('err', c); });
  child.on('error', function (e) { addLine('err', '进程错误: ' + e.message); });
  child.on('close', function (code) {
    if (!job) return;
    ['out', 'err'].forEach(function (s) {
      if (buf[s].trim()) { addLine(s, buf[s].trim()); buf[s] = ''; }
    });
    job.exitCode = code;
    job.status = job.stopped ? 'stopped' : (code === 0 ? 'done' : 'error');
    job.endedAt = Date.now();
    job.child = null;
    addLine('sys', code === 0 ? '—— 任务完成 ——' : '—— 任务结束，退出码 ' + code + ' ——');
  });

  return { ok: true, id: job.id };
}

function stopJob() {
  if (!running() || !job.child) return { error: '当前没有运行中的任务' };
  job.stopped = true;
  const pid = job.child.pid;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    } else {
      job.child.kill('SIGTERM');
    }
  } catch (e) {
    return { error: '停止失败: ' + e.message };
  }
  return { ok: true };
}

/* ---------- cookie ---------- */
function cookieFile(rel) {
  return path.resolve(ROOT, rel || DEFAULT_COOKIE);
}

function cookieInfo(rel) {
  const file = cookieFile(rel);
  const info = {
    file: path.relative(ROOT, file).split(path.sep).join('/') || DEFAULT_COOKIE,
    exists: false,
    count: 0,
    hasCsrf: false,
    mtime: null
  };
  if (!fs.existsSync(file)) return info;
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const names = raw.split(';').map(function (s) { return s.trim(); }).filter(Boolean).map(function (kv) {
      const i = kv.indexOf('=');
      return i > 0 ? kv.slice(0, i) : '';
    });
    info.exists = true;
    info.count = names.length;
    info.hasCsrf = names.indexOf('_csrf_token') >= 0;
    info.mtime = fs.statSync(file).mtimeMs;
  } catch (e) { /* 读取失败按未保存处理 */ }
  return info;
}

function saveCookie(rel, raw) {
  let v = String(raw || '').trim();
  if (!v) return { error: 'cookie 为空' };
  v = v.replace(/^cookie\s*:\s*/i, '').replace(/[\r\n]+/g, '; ').replace(/;\s*;/g, ';').trim();
  if (v.indexOf('=') === -1) return { error: '格式不对，应为 name=value; name2=value2' };
  const file = cookieFile(rel);
  fs.writeFileSync(file, v + '\n', 'utf8');
  try { fs.chmodSync(file, 0o600); } catch (e) { /* Windows 忽略 */ }
  return { ok: true, info: cookieInfo(rel) };
}

/* ---------- 产物统计 ---------- */
function countFiles(dir, max) {
  let n = 0;
  const limit = max || 20000;
  (function walk(d, depth) {
    if (depth > 10 || n >= limit) return;
    let items;
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const it of items) {
      if (n >= limit) return;
      const p = path.join(d, it.name);
      if (it.isDirectory()) walk(p, depth + 1);
      else n++;
    }
  })(dir, 0);
  return n;
}

function scanOut(rel) {
  const dir = path.resolve(ROOT, rel || DEFAULT_OUT);
  const info = {
    dir: path.relative(ROOT, dir).split(path.sep).join('/') || '.',
    exists: fs.existsSync(dir),
    docs: 0,
    md: 0,
    html: 0,
    pdf: 0,
    assets: 0,
    bundle: []
  };
  if (!info.exists) return info;

  const treeFile = [path.join(dir, 'md', '_tree.json'), path.join(dir, '_tree.json')].filter(function (p) {
    return fs.existsSync(p);
  })[0];
  if (treeFile) {
    try {
      const t = JSON.parse(fs.readFileSync(treeFile, 'utf8'));
      info.docs = Array.isArray(t) ? t.length : Object.keys(t).length;
    } catch (e) { /* 忽略 */ }
  }

  let visited = 0;
  (function walk(d, depth) {
    if (depth > 8 || visited > 5000) return;
    let items;
    try { items = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const it of items) {
      const p = path.join(d, it.name);
      if (it.isDirectory()) {
        if (it.name === 'assets') info.assets += countFiles(p);
        else if (it.name !== 'node_modules') walk(p, depth + 1);
      } else {
        visited++;
        const ext = path.extname(it.name).toLowerCase();
        if (ext === '.md') info.md++;
        else if (ext === '.html') info.html++;
        else if (ext === '.pdf') info.pdf++;
      }
    }
  })(dir, 0);

  ['md/全部文档.md', 'html/index.html', 'pdf/全部文档.pdf'].forEach(function (name) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) {
      const st = fs.statSync(p);
      info.bundle.push({ name: name, size: st.size, mtime: st.mtimeMs });
    }
  });
  return info;
}

/* ---------- 运行目录 ---------- */
function stamp() {
  const d = new Date();
  const p = function (n) { return n < 10 ? '0' + n : String(n); };
  return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function listRuns(baseRel) {
  const base = path.resolve(ROOT, baseRel || DEFAULT_OUT);
  if (!fs.existsSync(base)) return [];
  let items = [];
  try { items = fs.readdirSync(base, { withFileTypes: true }); } catch (e) { return []; }
  const runs = [];
  for (const it of items) {
    if (!it.isDirectory() || it.name.indexOf('wiki-') !== 0) continue;
    const abs = path.join(base, it.name);
    const rel = path.relative(ROOT, abs).split(path.sep).join('/');
    const o = scanOut(rel);
    let stamp = 0;
    const tree = [path.join(abs, 'md', '_tree.json'), path.join(abs, '_tree.json')].filter(function (f) { return fs.existsSync(f); })[0];
    try { stamp = fs.statSync(tree || abs).mtimeMs; } catch (e) { /* 忽略 */ }
    runs.push({
      name: it.name,
      dir: o.dir,
      docs: o.docs,
      md: o.md,
      html: o.html,
      pdf: o.pdf,
      assets: o.assets,
      bundle: o.bundle,
      mtime: stamp
    });
  }
  runs.sort(function (a, b) { return b.mtime - a.mtime; });
  return runs;
}

/* ---------- 接口实现 ---------- */
function handleRun(b) {
  const url = String(b.url || '').trim();
  const post = !!b.post;
  const force = !!b.force;
  const formats = (Array.isArray(b.formats) ? b.formats : []).filter(function (f) {
    return f === 'pdf' || f === 'md' || f === 'html';
  });
  const concurrency = Math.min(3, Math.max(1, Number(b.concurrency) || 2));
  if (!url && !post) return { error: '请填写 Wiki 链接' };
  if (!post && !formats.length) return { error: '至少选择一种导出格式' };
  if (url) {
    try { new URL(url); } catch (e) { return { error: '链接格式不对' }; }
  }
  const out = String(b.out || DEFAULT_OUT).trim() || DEFAULT_OUT;
  const cookie = String(b.cookie || DEFAULT_COOKIE).trim() || DEFAULT_COOKIE;
  if (!cookieInfo(cookie).exists) return { error: '找不到 ' + cookie + '，请先在「登录凭据」里保存 cookie' };

  if (post) {
    const base = path.resolve(ROOT, out);
    if (!fs.existsSync(path.join(base, 'md', '_tree.json'))) {
      return { error: '仅补图片需要选择已导出的 wiki 目录（含 md/_tree.json）' };
    }
  }

  const only = (Array.isArray(b.only) ? b.only : []).filter(function (x) { return typeof x === 'string' && x; });

  const serial = stamp();
  const cli = [];
  if (url) cli.push('--url', url);
  cli.push('--cookie', cookie, '--out', out);
  if (!post) cli.push('--formats', formats.join(','));
  cli.push('--concurrency', String(concurrency));
  if (force) cli.push('--force');
  if (post) cli.push('--post');
  if (only.length) cli.push('--only', only.join(','));
  cli.push('--serial', serial);
  return startJob('download', 'feishu-wiki-dl.js', cli, serial);
}

function handleTree(b) {
  const url = String(b.url || '').trim();
  const cookie = String(b.cookie || DEFAULT_COOKIE).trim() || DEFAULT_COOKIE;
  if (!url) return Promise.resolve({ error: '请填写 Wiki 链接' });
  try { new URL(url); } catch (e) { return Promise.resolve({ error: '链接格式不对' }); }
  if (!cookieInfo(cookie).exists) return Promise.resolve({ error: '找不到 ' + cookie + '，请先保存 cookie' });
  return new Promise(function (resolve) {
    execFile(process.execPath, [path.join(TOOL, 'feishu-wiki-dl.js'), '--list', '--url', url, '--cookie', cookie], {
      cwd: ROOT, timeout: 180000, maxBuffer: 30 * 1024 * 1024, windowsHide: true
    }, function (err, stdout, stderr) {
      if (err) {
        const tail = String(stderr || '').trim().split(/\r?\n/).filter(Boolean).slice(-2).join(' ');
        resolve({ error: '读取目录失败: ' + (tail || err.message) });
        return;
      }
      try { resolve({ ok: true, data: JSON.parse(stdout) }); }
      catch (e) { resolve({ error: '目录数据解析失败' }); }
    });
  });
}

function handleBundle(b) {
  const runs = listRuns(DEFAULT_OUT);
  const latest = runs.length ? runs[0] : null;
  const src = String(b.src || (latest ? latest.dir + '/md' : '')).trim();
  const out = String(b.out || (latest ? latest.dir : '')).trim();
  if (!src) return { error: '没有可合并的 wiki 目录，请先执行导出' };
  if (!fs.existsSync(path.resolve(ROOT, src, '_tree.json'))) {
    return { error: 'Markdown 目录缺少 _tree.json，请先执行导出' };
  }
  return startJob('bundle', 'build-bundle.js', ['--src', src, '--out', out || path.dirname(src)]);
}

function handleOpen(b) {
  const target = String(b.path || '').trim();
  if (!target) return { error: '缺少路径' };
  const abs = path.resolve(ROOT, target);
  if (abs !== ROOT && abs.indexOf(ROOT + path.sep) !== 0) return { error: '只能打开仓库内的路径' };
  if (!fs.existsSync(abs)) return { error: '路径不存在: ' + target };
  if (process.platform === 'win32') execFile('explorer.exe', [abs], function () {});
  else if (process.platform === 'darwin') execFile('open', [abs], function () {});
  else execFile('xdg-open', [abs], function () {});
  return { ok: true };
}

/* ---------- HTTP ---------- */
function sendJson(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function sendText(res, code, body, type) {
  res.writeHead(code, { 'content-type': type || 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function serveStatic(res, rel) {
  const abs = path.resolve(ROOT, rel);
  if (abs !== ROOT && abs.indexOf(ROOT + path.sep) !== 0) return sendText(res, 403, 'forbidden');
  const relToRoot = path.relative(ROOT, abs);
  if (relToRoot.split(path.sep)[0] === '.git') return sendText(res, 404, 'not found');
  if (path.basename(abs).toLowerCase() === 'cookie.txt') return sendText(res, 404, 'not found');
  let st;
  try { st = fs.statSync(abs); } catch (e) { return sendText(res, 404, 'not found'); }
  if (!st.isFile()) return sendText(res, 404, 'not found');
  res.writeHead(200, {
    'content-type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
    'content-length': st.size,
    'cache-control': 'no-store'
  });
  fs.createReadStream(abs).pipe(res);
}

function readBody(req, cb) {
  let size = 0;
  const chunks = [];
  req.on('data', function (c) {
    size += c.length;
    if (size > 5 * 1024 * 1024) { req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', function () {
    if (!chunks.length) return cb({});
    try { cb(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch (e) { cb({}); }
  });
}

const server = http.createServer(function (req, res) {
  const u = new URL(req.url, 'http://' + HOST + ':' + PORT);
  const p = u.pathname;

  if (req.method === 'GET') {
    if (p === '/' || p === '/index.html') {
      return sendText(res, 200, fs.readFileSync(path.join(UI_DIR, 'index.html')), 'text/html; charset=utf-8');
    }
    if (p.indexOf('/files/') === 0) {
      return serveStatic(res, decodeURIComponent(p.slice('/files/'.length)));
    }
    if (p === '/api/state') {
      const runs = listRuns(DEFAULT_OUT);
      const dir = u.searchParams.get('dir') || (runs[0] ? runs[0].dir : DEFAULT_OUT);
      return sendJson(res, 200, {
        root: ROOT,
        base: DEFAULT_OUT,
        defaults: { out: DEFAULT_OUT, cookie: DEFAULT_COOKIE },
        cookie: cookieInfo(u.searchParams.get('cookie') || DEFAULT_COOKIE),
        out: scanOut(dir),
        runs: runs,
        job: jobBrief()
      });
    }
    if (p === '/api/cookie') {
      return sendJson(res, 200, cookieInfo(u.searchParams.get('file') || DEFAULT_COOKIE));
    }
    if (p === '/api/log') {
      const wantJob = u.searchParams.get('job');
      let since = Number(u.searchParams.get('since')) || 0;
      if (!job || (wantJob && wantJob !== String(job.id))) since = 0;
      const lines = job ? job.lines.filter(function (l) { return l.i >= since; }) : [];
      return sendJson(res, 200, { job: jobBrief(), lines: lines, total: job ? job.lineCount : 0 });
    }
    return sendText(res, 404, 'not found');
  }

  if (req.method === 'POST') {
    return readBody(req, function (b) {
      if (p === '/api/run') {
        const r = handleRun(b);
        return sendJson(res, r.error ? 400 : 200, r);
      }
      if (p === '/api/tree') {
        handleTree(b).then(function (r) { sendJson(res, r.error ? 400 : 200, r); });
        return;
      }
      if (p === '/api/bundle') {
        const r = handleBundle(b);
        return sendJson(res, r.error ? 400 : 200, r);
      }
      if (p === '/api/stop') return sendJson(res, 200, stopJob());
      if (p === '/api/cookie') {
        const r = saveCookie(b.file || DEFAULT_COOKIE, b.cookie);
        return sendJson(res, r.error ? 400 : 200, r);
      }
      if (p === '/api/open') {
        const r = handleOpen(b);
        return sendJson(res, r.error ? 400 : 200, r);
      }
      return sendText(res, 404, 'not found');
    });
  }

  sendText(res, 405, 'method not allowed');
});

server.on('error', function (e) {
  if (e.code === 'EADDRINUSE') console.error('端口 ' + PORT + ' 已被占用，可换端口: node ui-server.js --port 7789');
  else console.error('服务启动失败: ' + e.message);
  process.exit(1);
});

server.listen(PORT, HOST, function () {
  const url = 'http://' + HOST + ':' + PORT + '/';
  console.log('可视化界面: ' + url);
  console.log('工作目录  : ' + ROOT);
  if (AUTO_OPEN) {
    try {
      if (process.platform === 'win32') execFile('cmd.exe', ['/c', 'start', '', url], function () {});
      else if (process.platform === 'darwin') execFile('open', [url], function () {});
      else execFile('xdg-open', [url], function () {});
    } catch (e) { /* 打不开浏览器时手动访问 */ }
  }
});

process.on('SIGINT', function () {
  if (running()) stopJob();
  server.close(function () { process.exit(0); });
  setTimeout(function () { process.exit(0); }, 800);
});
