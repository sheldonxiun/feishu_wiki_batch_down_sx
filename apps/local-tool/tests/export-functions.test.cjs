const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const entry = path.resolve(__dirname, '../feishu-wiki-dl.js');
const entryRequire = createRequire(entry);
const source = fs.readFileSync(entry, 'utf8');
function workspace() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-functions-'));
  fs.writeFileSync(path.join(directory, 'cookie.txt'), 'session=SECRET; _csrf_token=CSRF');
  return directory;
}
function tree() {
  return { space: { space_id: 'space', name: '功能测试' }, tree: {
    root_list: ['root'], child_map: { root: ['second', 'first'] },
    nodes: {
      root: { wiki_token: 'root', obj_token: 'docroot', title: '父文档' },
      first: { wiki_token: 'first', obj_token: 'docfirst', title: '第一篇', parent_wiki_token: 'root', sort_id: 1 },
      second: { wiki_token: 'second', obj_token: 'docsecond', title: '第二篇', parent_wiki_token: 'root', sort_id: 2 }
    }
  } };
}
async function execute(directory, args = [], options = {}) {
  const logs = [], requests = [], exports = [];
  let launches = 0, closed = 0, disposed = 0, stdout = '';
  const json = data => ({ ok: () => true, status: () => 200, json: async () => data, text: async () => JSON.stringify(data) });
  const binary = (body, type = 'application/octet-stream', status = 200) => ({ status: () => status, headers: () => ({ 'content-type': type }), body: async () => Buffer.from(body) });
  const request = {
    post: async (url, configuration) => {
      exports.push(configuration.data.file_extension);
      requests.push(url);

      if (options.denied) return json({ code: 1002 });
      return json({ code: 0, data: { ticket: configuration.data.file_extension + '-' + configuration.data.wiki_token } });
    },
    get: async url => {
      requests.push(url);
      if (url.includes('/tree/get_info/')) {
        if (options.treeError) throw options.treeError;
        if (options.treeCode) return json({ code: options.treeCode });
        return json({ code: 0, data: options.tree || tree() });
      }
      if (url.includes('/export/result/')) return json({ data: { result: { file_token: new URL(url).searchParams.get('type') } } });
      if (url.includes('/stream/download/all/md/')) {
        if (options.failure) throw new Error('request failed\ncookie: session=SECRET; _csrf_token=CSRF\nauthorization: bearer TOKEN');
        if (options.rateLimited && requests.filter(item => item.includes('/stream/download/all/md/')).length === 1) return binary('', 'text/plain', 429);
        return binary(options.markdown || '# 正文\n\n测试内容');
      }
      if (url.includes('/stream/download/all/pdf/')) return binary('%PDF-1.4\nNATIVE');
      if (url === 'https://image.example/test.png') return binary('PNGDATA', 'image/png', options.imageFailure ? 404 : 200);
      if (url.includes('/wiki/')) return { status: () => 200, text: async () => '"file":{"token":"attachment","mimeType":"application/pdf","size":4,"name":"说明.pdf"' };
      if (url.includes('/stream/download/all/attachment/')) return binary('FILE');
      throw new Error('Unexpected request ' + url);
    },
    dispose: async () => { disposed++; }
  };
  const page = { setViewportSize: async () => {}, setContent: async () => {}, waitForTimeout: async () => {}, close: async () => {}, pdf: async options => fs.writeFileSync(options.path, '%PDF-1.4\nFALLBACK') };
  const chromium = { launch: async () => { launches++; return { newContext: async () => ({ request, newPage: async () => page }), close: async () => { closed++; } }; } };
  const sandbox = vm.createContext({
    require: name => name === 'playwright' ? { chromium, request: { newContext: async () => request } }
      : name === './lib/extract-dom' && options.denied ? { extractDoc: async () => ({ data: { md: '页面提取正文', images: {}, blocks: 1 }, page }) } : entryRequire(name),
    process: { argv: ['node', entry, ...args, '--url', 'https://example.feishu.cn/wiki/root', '--cookie', path.join(directory, 'cookie.txt'), '--out', path.join(directory, 'out'), '--serial', 'fixed'], cwd: () => directory, stdout: { write: value => { stdout += value; } }, exit: code => { throw new Error('CLI_EXIT_' + code); } },
    console: { log: (...values) => logs.push(values.join(' ')), error: (...values) => logs.push(values.join(' ')) },
    Buffer, URL, setTimeout: callback => { callback(); return 0; }
  });
  const result = new vm.Script(source, { filename: entry }).runInContext(sandbox);
  if (options.expectedExit) await assert.rejects(result, { message: 'CLI_EXIT_' + options.expectedExit });
  else await result;
  return { logs, requests, exports, launches, closed, disposed, stdout, output: path.join(directory, 'out/wiki-fixed-功能测试') };
}
function scenario(name, run) {
  test(name, async () => {
    const directory = workspace();
    try { await run(directory); } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
}

scenario('CLI list 仅输出树 JSON，保持排序与层级，不启动 Chrome 或写产物', async directory => {
  const run = await execute(directory, ['--list']);
  assert.equal(run.launches, 0);
  assert.equal(run.disposed, 1);
  assert.equal(fs.existsSync(path.join(directory, 'out')), false);
  assert.deepEqual(JSON.parse(run.stdout).entries.map(item => [item.wiki, item.depth]), [['root', 0], ['first', 1], ['second', 1]]);
  assert.equal(run.exports.length, 0);
});

scenario('CLI list 连接被拒绝时提示 EACCES 和联网检查，不误报登录失效或泄漏请求明细', async directory => {
  const treeError = new Error([
    'apiRequestContext.get: connect EACCES 127.0.0.1:443',
    'Call log:',
    '  - → GET https://example.feishu.cn/tree/get_info/',
    '    - cookie: session=SECRET; _csrf_token=CSRF'
  ].join('\n'));
  const run = await execute(directory, ['--list'], { treeError, expectedExit: 1 });
  assert.equal(run.disposed, 1);
  assert.equal(run.stdout, '');
  const message = run.logs.join('\n');
  assert.match(message, /EACCES/);
  assert.match(message, /联网/);
  assert.doesNotMatch(message, /登录.*失效|apiRequestContext\.get|127\.0\.0\.1|Call log|GET https?:|example\.feishu\.cn|cookie:|SECRET|CSRF/i);
});

scenario('CLI list 飞书返回 code 5 时仍提示登录已失效并释放请求上下文', async directory => {
  const run = await execute(directory, ['--list'], { treeCode: 5, expectedExit: 1 });
  assert.equal(run.disposed, 1);
  assert.equal(run.stdout, '');
  assert.match(run.logs.join('\n'), /登录已失效/);
});

for (const formats of ['md', 'md,html,pdf']) scenario('CLI 正文导出格式 ' + formats + '，保存产物及清单', async directory => {
  const run = await execute(directory, ['--formats', formats]);
  assert.equal(run.closed, 1);
  for (const format of formats.split(',')) {
    const file = path.join(run.output, format, '01-父文档.' + format);
    assert.match(fs.readFileSync(file, 'utf8'), format === 'pdf' ? /^%PDF/ : /测试内容/);
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(run.output, 'md/_tree.json'))).length, 3);
});

scenario('CLI only 按树序筛选并重新连续编号，不按参数顺序输出', async directory => {
  const run = await execute(directory, ['--only', 'second,first']);
  const manifest = JSON.parse(fs.readFileSync(path.join(run.output, 'md/_tree.json')));
  assert.deepEqual(manifest.map(item => [item.wiki, item.base]), [['first', '01-第一篇'], ['second', '02-第二篇']]);
  assert.equal(run.exports.length, 2);
  assert.equal(fs.existsSync(path.join(run.output, 'md/01-父文档.md')), false);
});

scenario('CLI 图片与附件本地化，HTML 内嵌图片且附件仍为相对链接', async directory => {
  const run = await execute(directory, ['--formats', 'md,html', '--concurrency', '1'], { markdown: '# 资源\n\n![图片](https://image.example/test.png)\n\n\\[说明.pdf\\]' });
  const md = fs.readFileSync(path.join(run.output, 'md/01-父文档.md'), 'utf8');
  assert(md.includes('assets/01-父文档/image-01.png'));
  assert(md.includes('[说明.pdf](assets/01-父文档/files/说明.pdf)'));
  assert.equal(fs.readFileSync(path.join(run.output, 'md/assets/01-父文档/image-01.png'), 'utf8'), 'PNGDATA');
  assert.equal(fs.readFileSync(path.join(run.output, 'md/assets/01-父文档/files/说明.pdf'), 'utf8'), 'FILE');
  const html = fs.readFileSync(path.join(run.output, 'html/01-父文档.html'), 'utf8');
  assert(html.includes('data:image/png;base64,UE5HREFUQQ=='));
  assert(html.includes(encodeURI('../md/assets/01-父文档/files/说明.pdf')));
  assert.equal(run.requests.filter(url => url === 'https://image.example/test.png').length, 1, '资源缓存跨文档复用');
});

scenario('CLI post 对已有目录补资源和 HTML，不重新导出正文并备份变化清单', async directory => {
  const output = path.join(directory, '已有目录');
  fs.mkdirSync(path.join(output, 'md'), { recursive: true });
  fs.writeFileSync(path.join(output, 'md/_tree.json'), JSON.stringify([{ wiki: 'old' }]));
  fs.writeFileSync(path.join(output, 'md/01-父文档.md'), '# 已有正文\n\n![图片](https://image.example/test.png)');
  const run = await execute(directory, ['--post', '--out', output]);
  assert.equal(run.exports.length, 0);
  assert(fs.readFileSync(path.join(output, 'md/01-父文档.md'), 'utf8').includes('assets/01-父文档/image-01.png'));
  assert(fs.readFileSync(path.join(output, 'html/01-父文档.html'), 'utf8').includes('已有正文'));
  assert.equal(JSON.parse(fs.readFileSync(path.join(output, 'md/_tree.json.fixed.bak')))[0].wiki, 'old');
});

scenario('CLI 无导出权限时提取页面正文并用该正文生成 PDF', async directory => {
  const run = await execute(directory, ['--formats', 'md,pdf', '--only', 'root'], { denied: true });
  assert(fs.readFileSync(path.join(run.output, 'md/01-父文档.md'), 'utf8').includes('页面提取正文'));
  assert.match(fs.readFileSync(path.join(run.output, 'pdf/01-父文档.pdf'), 'utf8'), /FALLBACK/);
  assert.equal(run.closed, 1);
});

scenario('CLI 下载遇429会重试；重复导出不会覆盖历史目录', async directory => {
  const previous = path.join(directory, 'out/wiki-fixed-功能测试/md');
  fs.mkdirSync(previous, { recursive: true });
  fs.writeFileSync(path.join(previous, '保留.md'), '# 历史产物');
  const run = await execute(directory, ['--only', 'root'], { rateLimited: true });
  assert.equal(run.requests.filter(url => url.includes('/stream/download/all/md/')).length, 2);
  assert(fs.readFileSync(path.join(directory, 'out/wiki-fixed-功能测试-2/md/01-父文档.md'), 'utf8').includes('测试内容'));
  assert.equal(fs.readFileSync(path.join(previous, '保留.md'), 'utf8'), '# 历史产物');
});

scenario('CLI 单张图片404不重试不阻断正文，保留原链接供排查', async directory => {
  const run = await execute(directory, ['--only', 'root'], { imageFailure: true, markdown: '# 正文\n\n![图片](https://image.example/test.png)' });
  assert.equal(run.requests.filter(url => url === 'https://image.example/test.png').length, 1);
  assert(fs.readFileSync(path.join(run.output, 'md/01-父文档.md'), 'utf8').includes('https://image.example/test.png'));
  assert.equal(fs.existsSync(path.join(run.output, '_failed.json')), false);
});

scenario('CLI 失败重试后写清单，清单及日志不泄漏 Cookie 和 Authorization', async directory => {
  const run = await execute(directory, ['--only', 'root'], { failure: true });
  const failed = JSON.parse(fs.readFileSync(path.join(run.output, '_failed.json')));
  assert.equal(failed.length, 1);
  assert.equal(run.exports.length, 2, '两轮文档重试均尝试导出');
  const text = JSON.stringify(failed) + run.logs.join('\n');
  assert(!text.includes('SECRET'));
  assert(!text.includes('CSRF'));
  assert(!text.includes('TOKEN'));
  assert.match(text, /已隐藏/);
});

scenario('CLI 标题含空格、括号、# 和字面 %20，图片嵌入且附件能打开', async directory => {
  const data = tree();
  data.tree.nodes.root.title = '课程 (A)#1%20';
  const base = '01-' + data.tree.nodes.root.title;
  const run = await execute(directory, ['--only', 'root', '--formats', 'md,html'], {
    tree: data, markdown: '![图片](https://image.example/test.png)\n\n\\[说明.pdf\\]'
  });
  const md = fs.readFileSync(path.join(run.output, 'md', base + '.md'), 'utf8');
  const html = fs.readFileSync(path.join(run.output, 'html', base + '.html'), 'utf8');
  assert(html.includes('data:image/png;base64,UE5HREFUQQ=='));
  for (const [kind, content] of [['md', require('markdown-it')().render(md)], ['html', html]]) {
    const href = content.match(/<a href="([^"]+)">说明.pdf/);
    assert(href, content);
    const url = new URL(href[1], 'file:///wiki/' + kind + '/index');
    assert.equal(decodeURIComponent(url.pathname), '/wiki/md/assets/' + base + '/files/说明.pdf');
  }
});
