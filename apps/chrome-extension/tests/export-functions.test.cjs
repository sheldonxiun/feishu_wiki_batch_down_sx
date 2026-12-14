const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { pathToFileURL } = require('node:url');

const entry = path.join(__dirname, '../app.js');
const source = fs.readFileSync(entry, 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/^syncCurrentPage\(false\);\r?\n/m, '');
const url = 'https://example.feishu.cn/wiki/root';
const session = { host: 'example.feishu.cn', token: 'root', referer: url, loggedIn: true, authStatus: 'authenticated' };
const item = (title, depth = 0, hasKids = false) => ({ node: { title, wiki_token: title, obj_token: title }, depth, hasKids, base: 'old-' + title });
const load = file => import(pathToFileURL(path.join(__dirname, '../lib', file)).href);

async function harness(formats = ['md']) {
  const elements = new Map(), written = [], calls = [], pdfCalls = [];
  const element = () => ({ value: '', textContent: '', style: {}, dataset: {}, children: [], handlers: {},
    addEventListener(name, fn) { this.handlers[name] = fn; }, appendChild(child) { this.children.push(child); }, querySelector() { return null; } });
  const el = id => { if (!elements.has(id)) elements.set(id, element()); return elements.get(id); };
  const naming = await load('naming.js'), images = await load('md-images.js'), attachments = await load('attachments.js');
  const assembleSource = fs.readFileSync(path.join(__dirname, '../lib/assemble.js'), 'utf8').replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  const markdownit = require('../../local-tool/node_modules/markdown-it');
  const assembly = { ...images, window: { markdownit } };
  vm.createContext(assembly);
  vm.runInContext(assembleSource + '\nglobalThis.api = {buildBundle,renderPage};', assembly);
  const writer = { name: '测试目录', async write(file, data) { written.push({ file, data }); } };
  const event = { addListener() {}, removeListener() {} };
  const sandbox = {
    ...naming, ...images, ...attachments, ...assembly.api,
    document: { getElementById: el, createElement: element, addEventListener() {}, querySelectorAll: () => formats.map(value => ({ value })) },
    window: { addEventListener() {} }, chrome: { cookies: { onChanged: event }, tabs: { onActivated: event, onUpdated: event },
      declarativeNetRequest: { updateSessionRules: async () => {} } },
    createLoginWindow: () => ({ dispose() {}, authenticated() {}, pending: false }),
    parseWikiUrl: value => value === url ? session : null, defaultSessionTarget: () => session,
    detectSession: async () => session, markSessionInvalid() {}, isSessionExpired: error => !!(error && (error.status === 401 || error.authExpired)),
    loadTree: async () => ({ entries: [item('甲'), item('乙')], space: { name: '知识库' } }),
    supportsDirectoryPicker: () => true, pickDirectory: async () => writer,
    exportOne: async (target, node, format) => { calls.push({ node: node.title, format }); return new Blob([format === 'pdf' ? '%PDF-native' : '# ' + node.title + '\n\n正文']); },
    renderPdf: async (...args) => { pdfCalls.push(args); return new Blob(['%PDF-generated']); },
    fetchBinary: async () => new Blob(['image'], { type: 'image/png' }),
    blobToDataURL: async blob => 'data:' + blob.type + ';base64,aW1hZ2U=',
    fetch: async () => ({ ok: true, text: async () => '' }),
    extractDocContent: async () => ({ md: '# 内容接口\n\n正文', images: [], files: [] }),
    URL, Blob, Buffer, Date, Map, Set, setTimeout: () => 0, clearTimeout() {}
  };
  vm.createContext(sandbox);
  vm.runInContext(source + '\nglobalThis.api={state,onToggle,chooseDirSafe,handleEntry,localize,localizeAttachments,extractFromApi,validatePdf};', sandbox);
  el('url').value = url; el('concurrency').value = '1';
  return { sandbox, api: sandbox.api, el, written, calls, pdfCalls, writer,
    run: () => el('start').handlers.click(), click: id => el(id).handlers.click() };
}

test('目录级联勾选只影响后代，全选与清空同步计数', async () => {
  const h = await harness();
  h.api.state.entries = [item('父', 0, true), item('子', 1, true), item('孙', 2), item('邻', 0)];
  h.api.onToggle(1, true);
  assert.deepEqual([...h.api.state.picked], ['子', '孙']);
  h.api.onToggle(0, true); assert.equal(h.api.state.picked.size, 3);
  h.api.onToggle(1, false); assert.deepEqual([...h.api.state.picked], ['父']);
  h.click('pickAll'); assert.equal(h.api.state.picked.size, 4);
  h.click('pickNone'); assert.equal(h.api.state.picked.size, 0);
  assert.equal(h.el('treeStat').textContent, '[已选 0 / 4 篇]');
});

test('取消目录选择不导出，不支持目录写入显示错误，成功选择保留目录', async () => {
  const h = await harness();
  h.sandbox.pickDirectory = async () => { throw Object.assign(new Error('cancel'), { name: 'AbortError' }); };
  await h.run(); assert.equal(h.calls.length, 0); assert.equal(h.api.state.running, false);
  h.sandbox.supportsDirectoryPicker = () => false;
  assert.equal(await h.api.chooseDirSafe(), false); assert.match(h.el('log').textContent, /不支持目录写入/);
  h.sandbox.supportsDirectoryPicker = () => true; h.sandbox.pickDirectory = async () => h.writer;
  assert.equal(await h.api.chooseDirSafe(), true); assert.equal(h.el('dirName').textContent, '测试目录');
});

for (const formats of [['md'], ['html'], ['pdf'], ['md', 'html', 'pdf']]) {
  test('导出 ' + formats.join('+') + '：格式、连续编号、成功文档合并与最终状态', async () => {
    const h = await harness(formats);
    await h.run();
    assert.equal(h.api.state.done, 2); assert.equal(h.api.state.fails, 0); assert.equal(h.api.state.running, false);
    assert.equal(h.el('stat').textContent, '已完成'); assert.equal(h.el('stop').disabled, true);
    const files = h.written.map(row => row.file);
    for (const format of formats) {
      assert(files.some(file => file.endsWith('/' + format + '/01-甲.' + format)));
      assert(files.some(file => file.endsWith('/' + format + '/02-乙.' + format)));
    }
    assert.equal(files.filter(file => file.endsWith('/md/全部文档.md')).length, 1);
    assert.equal(files.filter(file => file.endsWith('/html/index.html')).length, 1);
    assert.equal(files.some(file => file.endsWith('/pdf/全部文档.pdf')), formats.includes('pdf'));
    assert.equal(h.pdfCalls.length, formats.includes('pdf') ? 1 : 0);
    assert(!files.some(file => /_tree|_failed/.test(file)));
  });
}

test('已选子集按树顺序连续编号，未选文档不会导出', async () => {
  const h = await harness();
  h.api.state.entries = [item('甲'), item('乙'), item('丙')]; h.api.state.treeForUrl = url;
  h.api.state.picked.add('丙'); h.api.state.picked.add('甲');
  await h.run();
  assert.deepEqual(h.calls.map(call => call.node), ['甲', '丙']);
  assert(h.written.some(row => row.file.endsWith('/md/02-丙.md')));
});

test('单篇失败继续后续文档，合并排除失败文档；全部失败不合并', async () => {
  for (const all of [false, true]) {
    const h = await harness();
    const original = h.sandbox.exportOne;
    h.sandbox.exportOne = async (...args) => { if (all || args[1].title === '甲') throw new Error('网络失败'); return original(...args); };
    await h.run(); assert.equal(h.api.state.fails, all ? 2 : 1);
    assert.equal(h.api.state.done, all ? 0 : 1); assert.equal(h.el('stat').textContent, '已结束（有失败）');
    const merged = h.written.find(row => row.file.endsWith('/md/全部文档.md'));
    if (all) assert.equal(merged, undefined); else { assert.match(merged.data, /乙/); assert(!merged.data.includes('甲')); }
  }
});

test('停止等待中的导出，不再写分篇及合并', async () => {
  const h = await harness();
  let release, started;
  const ready = new Promise(resolve => { started = resolve; });
  h.sandbox.exportOne = async () => { started(); return new Promise(resolve => { release = resolve; }); };
  const running = h.run(); await ready; h.click('stop'); release(new Blob(['正文'])); await running;
  assert.equal(h.api.state.stop, true); assert.equal(h.el('stat').textContent, '已停止');
  assert.equal(h.written.length, 0); assert.equal(h.api.state.running, false);
});

test('未登录与格式/链接预检阻止请求，过期响应更新登录状态', async () => {
  let h = await harness([]); await h.run(); assert.match(h.el('log').textContent, /至少选择一种/);
  h = await harness(); h.el('url').value = 'invalid'; await h.run(); assert.match(h.el('log').textContent, /有效的 Wiki/);
  h = await harness(); h.sandbox.detectSession = async () => ({ ...session, loggedIn: false }); await h.run();
  assert.equal(h.calls.length, 0); assert.equal(h.el('stat').textContent, '失败');
  h = await harness(); h.sandbox.exportOne = async () => { throw Object.assign(new Error('expired'), { status: 401 }); };
  await h.run(); assert.equal(h.el('loginTag').textContent, '未登录/已失效'); assert.equal(h.api.state.done, 0);
});

test('原生 PDF 不可用走正文渲染；无效 PDF 与写入失败不误报成功', async () => {
  for (const mode of ['fallback', 'invalid', 'disk']) {
    const h = await harness(['pdf']); const original = h.sandbox.exportOne;
    h.sandbox.exportOne = async (...args) => {
      if (args[2] !== 'pdf') return original(...args);
      if (mode === 'fallback') throw Object.assign(new Error('denied'), { denied: true });
      return new Blob([mode === 'invalid' ? 'not pdf' : '%PDF-native']);
    };
    if (mode === 'disk') h.writer.write = async () => { throw new Error('disk full'); };
    await h.run();
    if (mode === 'fallback') { assert.equal(h.api.state.done, 2); assert.equal(h.pdfCalls.length, 3); }
    else { assert.equal(h.api.state.done, 0); assert.equal(h.api.state.fails, 2); assert.equal(h.pdfCalls.length, 0); }
  }
});

test('无导出权限从内容接口提取正文，资源落盘并替换链接', async () => {
  const h = await harness(['md', 'html']);
  h.sandbox.exportOne = async () => { throw Object.assign(new Error('denied'), { denied: true }); };
  h.sandbox.extractDocContent = async () => ({ md: '# 兜底\n![图](IMAGE)\n[附件](FILE)',
    images: [{ token: 'img', blockId: 'block', placeholder: 'IMAGE' }], files: [{ token: 'file', name: '资料.txt', placeholder: 'FILE' }] });
  await h.run();
  assert.equal(h.api.state.done, 2); assert.equal(h.api.state.images, 2);
  const markdown = h.written.find(row => row.file.endsWith('/md/01-甲.md')).data;
  assert.match(markdown, /assets\/01-甲\/image-01.png/); assert.match(markdown, /assets\/01-甲\/files\/资料.txt/);
});

test('远程图片去重、本地路径保持、图片失败保留原链接及诊断日志', async () => {
  const h = await harness(); h.api.state.writer = h.writer;
  let downloads = 0; h.sandbox.fetchBinary = async () => { downloads++; return new Blob(['image'], { type: 'image/jpeg' }); };
  const result = await h.api.localize(session, '![一](https://img/a) ![二](https://img/a) ![三](assets/local.png)', '01-甲', 'wiki', true);
  assert.equal(downloads, 1); assert.equal(h.api.state.images, 1); assert.equal(result.dataMap.size, 1);
  assert.match(result.text, /assets\/01-甲\/image-01.jpg/); assert.match(result.text, /assets\/local.png/);
  h.sandbox.fetchBinary = async () => { throw new Error('network'); };
  const failed = await h.api.localize(session, '![一](https://img/fail)', '01-甲', 'wiki', false);
  assert.match(failed.text, /https:\/\/img\/fail/); assert.match(h.el('log').textContent, /图片失败/);
});

test('附件解析过滤图片，重复文件落盘保持替换链接', async () => {
  const { extractFiles, replacePlaceholders } = await load('attachments.js');
  const blocks = extractFiles('"file":{"token":"file1","name":"a.txt","mimeType":"text/plain","size":12} "file":{"token":"image","name":"x.png","mimeType":"image/png"}');
  assert.equal(blocks.length, 1); assert.equal(blocks[0].token, 'file1');
  assert.equal(replacePlaceholders('\\[a.txt\\] \\[missing\\]', new Map([['a.txt', 'assets/files/a.txt']])), '[a.txt](assets/files/a.txt) \\[missing\\]');
  const h = await harness(); h.api.state.writer = h.writer;
  h.sandbox.fetch = async () => ({ ok: true, text: async () => '"file":{"token":"one","name":"a.txt","mimeType":"text/plain"} "file":{"token":"two","name":"a.txt","mimeType":"text/plain"}' });
  const result = await h.api.localizeAttachments(session, '\\[a.txt\\]', { ...item('甲'), base: '01-甲' }, 'wiki');
  assert(h.written.some(row => row.file.endsWith('/files/a.txt'))); assert(h.written.some(row => row.file.endsWith('/files/a.txt-2')));
  assert.match(result.text, /a.txt-2/);
});

test('目录写入失败仍关闭流，并复用已经创建的目录句柄', async () => {
  const { DirWriter } = await load('writer.js');
  let closed = 0, directories = 0;
  const handle = { name: 'root', async getDirectoryHandle() { directories++; return handle; },
    async getFileHandle() { return { createWritable: async () => ({ write: async () => { throw new Error('disk'); }, close: async () => { closed++; } }) }; } };
  const writer = new DirWriter(handle);
  await assert.rejects(writer.write('md/assets/a.txt', 'a'), /disk/); assert.equal(closed, 1);
  await assert.rejects(writer.write('md/assets/b.txt', 'b'), /disk/); assert.equal(directories, 2); assert.equal(closed, 2);
});

test('树排序、环防护与超过99篇编号保持确定性', async () => {
  const { buildTree, flattenTree, renumber, safeName } = await load('naming.js');
  const nodes = { root: { wiki_token: 'root', title: '根' }, second: { wiki_token: 'second', parent_wiki_token: 'root', title: '次', sort_id: 2 }, first: { wiki_token: 'first', parent_wiki_token: 'root', title: '首', sort_id: 1 } };
  const entries = flattenTree(buildTree(nodes, { root: ['second', 'first'], first: ['root'] }, ['root']));
  assert.deepEqual(entries.map(e => e.node.title), ['根', '首', '次']);
  const many = renumber(Array.from({ length: 101 }, () => item('标题')));
  assert.equal(many[100].base, '101-标题'); assert.equal(new Set(many.map(e => e.base)).size, 101);
  assert.equal(safeName('a/b:*?'), 'a_b___');
});

test('停止后保留此前成功分篇，放弃等待中的文档和自动合并', async () => {
  const h = await harness(); const original = h.sandbox.exportOne;
  let release, waiting;
  const ready = new Promise(resolve => { waiting = resolve; });
  h.sandbox.exportOne = async (...args) => {
    if (args[1].title === '甲') return original(...args);
    waiting(); return new Promise(resolve => { release = resolve; });
  };
  const running = h.run(); await ready;
  assert.equal(h.written.length, 1); h.click('stop'); release(new Blob(['乙正文'])); await running;
  assert.equal(h.api.state.done, 1); assert.equal(h.written.length, 1);
  assert(h.written[0].file.endsWith('/md/01-甲.md')); assert.equal(h.el('stat').textContent, '已停止');
});

test('并发参数上限为3，默认2且每篇仅调度一次', async () => {
  for (const [value, limit] of [['99', 3], ['', 2]]) {
    const h = await harness(); h.el('concurrency').value = value;
    h.sandbox.loadTree = async () => ({ entries: Array.from({ length: 7 }, (_, i) => item('文档' + i)), space: {} });
    const waiting = [];
    let active = 0, max = 0, total = 0;
    h.sandbox.exportOne = async () => {
      total++; active++; max = Math.max(max, active);
      await new Promise(resolve => waiting.push(resolve)); active--; return new Blob(['正文']);
    };
    const running = h.run();
    await new Promise(resolve => setImmediate(resolve));
    for (let i = 0; i < 100 && h.api.state.running; i++) {
      await new Promise(resolve => setImmediate(resolve));
      waiting.splice(0).forEach(resolve => resolve());
    }
    await running; assert.equal(max, limit); assert.equal(total, 7); assert.equal(h.api.state.done, 7);
  }
});

test('附件下载失败保留原占位和错误日志，内容API资源失败移除空链接', async () => {
  const h = await harness(); h.api.state.writer = h.writer;
  h.sandbox.fetchBinary = async () => { throw new Error('resource failed'); };
  h.sandbox.fetch = async () => ({ ok: true, text: async () => '"file":{"token":"one","name":"a.txt","mimeType":"text/plain"}' });
  const result = await h.api.localizeAttachments(session, '\\[a.txt\\]', { ...item('甲'), base: '01-甲' }, 'wiki');
  assert.equal(result.text, '\\[a.txt\\]'); assert.match(h.el('log').textContent, /附件失败 a.txt/);
  h.sandbox.extractDocContent = async () => ({ md: '正文 ![图](IMAGE) [文件](FILE)',
    images: [{ token: 'img', placeholder: 'IMAGE' }], files: [{ token: 'file', name: 'a.txt', placeholder: 'FILE' }] });
  const markdown = await h.api.extractFromApi(session, { ...item('甲'), base: '01-甲' }, 'wiki', new Map());
  assert(!markdown.includes('IMAGE')); assert(!markdown.includes('FILE')); assert(!markdown.includes(']()'));
  assert.match(markdown, /正文/); assert.match(markdown, /文件/); assert.equal(h.written.length, 0);
});

test('合并HTML保留图片和附件相对路径，分篇HTML内嵌图片并转义标题', async () => {
  const h = await harness(); const selected = [{ ...item('<甲>'), base: '01-甲' }];
  const text = '# <甲>\n\n![图](assets/01-甲/image-01.png)\n\n[附件](assets/01-甲/files/a.txt)';
  const dataMap = new Map([['01-甲/image-01.png', 'data:image/png;base64,aW1hZ2U=']]);
  const page = h.sandbox.renderPage('<甲>', text, '01-甲', dataMap);
  assert.match(page, /<title>&lt;甲&gt;<\/title>/); assert.match(page, /data:image\/png;base64/);
  assert(page.includes(encodeURI('../md/assets/01-甲/files/a.txt')));
  const bundle = h.sandbox.buildBundle(selected, new Map([['01-甲', { text, dataMap }]]), '<知识库>');
  assert(bundle.md.includes('assets/01-甲/image-01.png'));
  assert(bundle.html.includes(encodeURI('../md/assets/01-甲/image-01.png')));
  assert(bundle.html.includes(encodeURI('../md/assets/01-甲/files/a.txt')));
});

test('扩展分篇和合并能打开含空格、括号、# 与百分号的附件', async () => {
  const h = await harness(); h.api.state.writer = h.writer;
  const base = '01-课程 (A)#1', file = '资料 (1) 50%20.txt';
  const entry = { ...item('课程 (A)#1'), base };
  h.sandbox.fetch = async () => ({ ok: true, text: async () => '"file":{"token":"file","name":"' + file + '","mimeType":"text/plain"}' });
  const { text } = await h.api.localizeAttachments(session, '\\[' + file + '\\]', entry, 'wiki');
  const bundle = h.sandbox.buildBundle([entry], new Map([[base, { text }]]), '课程');
  const page = h.sandbox.renderPage(entry.node.title, text, base, new Map());
  const md = require('../../local-tool/node_modules/markdown-it')();
  for (const [kind, html] of [['md', md.render(text)], ['md', md.render(bundle.md)], ['html', page], ['html', bundle.html]]) {
    const href = html.match(/<a href="([^"]+)">资料/);
    assert(href, html);
    const url = new URL(href[1], 'file:///wiki/' + kind + '/index');
    assert.equal(decodeURIComponent(url.pathname), '/' + h.written[0].file);
  }
});

test('合并不把远程、内联或其他目录的图片改写成不存在的本地文件', async () => {
  const h = await harness(); const entry = { ...item('甲'), base: '01-甲' };
  const urls = ['https://example.test/p.png?x=1', 'data:image/png;base64,AAAA', 'custom/path/p.png'];
  const text = urls.map(url => '![图](' + url + ')').join('\n');
  const bundle = h.sandbox.buildBundle([entry], new Map([[entry.base, { text }]]), '课程');
  for (const url of urls) {
    assert(bundle.md.includes(url), bundle.md);
    assert(bundle.html.includes('src="' + url + '"'));
  }
});
