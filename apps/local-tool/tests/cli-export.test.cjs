const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const entry = path.resolve(__dirname, '../feishu-wiki-dl.js');
const source = fs.readFileSync(entry, 'utf8');
const entryRequire = createRequire(entry);

function runCli(directory, args, options = {}) {
  const { markdown = '# 测试文档\n\n正文内容', pdf = '%PDF-1.4\nTEST' } = options;
  const messages = [];
  const exports = [];
  let launched = false;
  let closed = false;
  const response = data => ({ ok: () => true, status: () => 200, json: async () => data, text: async () => JSON.stringify(data) });
  const request = {
    post: async (url, options) => {
      assert.match(url, /export\/create/);
      exports.push(options.data.file_extension);
      return response({ code: 0, data: { ticket: options.data.file_extension } });
    },
    get: async url => {
      if (url.includes('/tree/get_info/')) return response({ code: 0, data: {
        space: { space_id: 'space', name: '测试知识库' },
        tree: options.emptyTree ? {} : { nodes: { root: { wiki_token: 'root', obj_token: 'doc', title: '测试文档', has_child: false } }, root_list: ['root'] }
      } });
      if (url.includes('/export/result/')) return response({ data: { result: { file_token: url.includes('/md?') ? 'markdown' : 'pdf' } } });
      if (url.includes('/stream/download/all/')) return { status: () => 200, body: async () => Buffer.from(url.includes('/markdown/') ? markdown : pdf) };
      throw new Error('Unexpected URL: ' + url);
    }
  };
  const chromium = { launch: async () => {
    launched = true;
    return { newContext: async () => ({ request }), close: async () => { closed = true; } };
  } };
  const runtimeProcess = { argv: ['node', entry, ...args], cwd: () => directory, stdout: { write: line => messages.push(line) }, exit: code => { throw new Error('CLI_EXIT_' + code); } };
  const context = vm.createContext({
    require: name => name === 'playwright' ? { chromium } : entryRequire(name),
    process: runtimeProcess,
    console: { log: (...parts) => messages.push(parts.join(' ')), error: (...parts) => messages.push(parts.join(' ')) },
    Buffer, URL, setTimeout: callback => { callback(); return 0; }
  });
  const result = { messages, exports, get exitCode() { return runtimeProcess.exitCode || 0; }, get launched() { return launched; }, get closed() { return closed; } };
  try { result.done = new vm.Script(source, { filename: entry }).runInContext(context); }
  catch (error) { result.error = error; }
  return result;
}

for (const format of ['html', 'pdf']) {
  test('CLI exports ' + format + ' alone and writes its directory manifest', async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-cli-export-'));
    try {
      fs.writeFileSync(path.join(directory, 'cookie.txt'), 'session=test; _csrf_token=test');
      const run = runCli(directory, ['--url', 'https://example.feishu.cn/wiki/root', '--formats', format, '--serial', 'test']);
      assert.equal(run.error, undefined);
      await run.done;
      const output = path.join(directory, 'out/wiki/wiki-test-测试知识库');
      const manifest = JSON.parse(fs.readFileSync(path.join(output, 'md/_tree.json'), 'utf8'));
      assert.equal(manifest[0].wiki, 'root');
      const content = fs.readFileSync(path.join(output, format, '01-测试文档.' + format), 'utf8');
      assert.match(content, format === 'html' ? /正文内容/ : /^%PDF/);
      assert.deepEqual(run.exports, format === 'html' ? ['md'] : ['pdf']);
      assert.equal(fs.existsSync(path.join(output, 'md/01-测试文档.md')), false);
      assert.equal(run.closed, true);
      assert(run.messages.some(line => line.includes('失败 0 项')));
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
}

for (const args of [['--post'], ['--post', '--url']]) {
  test('CLI rejects incomplete --post URL before reading Cookie or launching Chrome: ' + args.join(' '), () => {
    const run = runCli(path.join(os.tmpdir(), 'missing-feishu-cookie'), args);
    assert.match(run.error.message, /CLI_EXIT_1/);
    assert.equal(run.launched, false);
    assert(run.messages.some(line => line.includes('--post 同样需要链接和有效 Cookie')));
    assert(!run.messages.some(line => /ENOENT|Invalid URL/.test(line)));
  });
}

for (const explicitLegacy of [false, true]) {
  test('CLI 读取 .local 新凭据' + (explicitLegacy ? '并兼容旧 --cookie cookie.txt 参数' : '作为默认值'), async () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-cli-local-cookie-'));
    try {
      fs.mkdirSync(path.join(directory, '.local'));
      fs.writeFileSync(path.join(directory, '.local/cookie.txt'), 'session=test; _csrf_token=test');
      const args = ['--url', 'https://example.feishu.cn/wiki/root', '--formats', 'html', '--serial', 'local'];
      if (explicitLegacy) args.push('--cookie', 'cookie.txt');
      const run = runCli(directory, args);
      assert.equal(run.error, undefined);
      await run.done;
      assert.equal(run.closed, true);
      assert.match(fs.readFileSync(path.join(directory, 'out/wiki/wiki-local-测试知识库/html/01-测试文档.html'), 'utf8'), /正文内容/);
      assert.equal(fs.existsSync(path.join(directory, 'cookie.txt')), false);
    } finally { fs.rmSync(directory, { recursive: true, force: true }); }
  });
}

function exportFixture(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-cli-bundle-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  fs.writeFileSync(path.join(directory, 'cookie.txt'), 'session=test; _csrf_token=test');
  const output = path.join(directory, 'out/wiki/wiki-test-测试知识库');
  const args = ['--url', 'https://example.feishu.cn/wiki/root', '--serial', 'test'];
  return { directory, output, args };
}

test('CLI 空 PDF 重试后仍失败，保留成功的 Markdown 并返回非零状态', async t => {
  const { directory, output, args } = exportFixture(t);
  const run = runCli(directory, [...args, '--formats', 'md,pdf'], { pdf: '' });
  await run.done;
  assert.equal(run.exitCode, 1);
  assert.deepEqual(run.exports, ['md', 'pdf', 'pdf']);
  assert.equal(run.closed, true);
  assert.match(fs.readFileSync(path.join(output, 'md/01-测试文档.md'), 'utf8'), /正文内容/);
  assert.equal(fs.existsSync(path.join(output, 'pdf/01-测试文档.pdf')), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(output, '_failed.json'))).map(f => f.fmt), ['pdf']);
});

test('CLI post 对缺少正文的目录报错，补回后重跑成功且不再遗留失败记录', async t => {
  const { directory, output, args } = exportFixture(t);
  await runCli(directory, [...args, '--formats', 'pdf']).done;
  const post = () => runCli(directory, [...args, '--post', '--out', output]);
  const first = post();
  await first.done;
  assert.equal(first.exitCode, 1);
  const report = path.join(output, '_failed.json');
  assert.equal(JSON.parse(fs.readFileSync(report))[0].fmt, 'md');
  fs.writeFileSync(path.join(output, 'md/01-测试文档.md'), '# 测试文档\n\n补回正文');
  const again = post();
  await again.done;
  assert.equal(again.exitCode, 0);
  assert.equal(fs.existsSync(report), false);
  assert.match(fs.readFileSync(path.join(output, 'html/01-测试文档.html'), 'utf8'), /补回正文/);
});

test('CLI 空目录阻止导出，不写空清单', async t => {
  const { directory, output, args } = exportFixture(t);
  const run = runCli(directory, args, { emptyTree: true });
  await assert.rejects(run.done, /CLI_EXIT_1/);
  assert.equal(fs.existsSync(output), false);
  assert.equal(run.closed, true);
});

test('CLI 空白 Markdown 重试仍失败时不生成正文和 HTML', async t => {
  const { directory, output, args } = exportFixture(t);
  const run = runCli(directory, [...args, '--formats', 'md,html'], { markdown: ' \n' });
  await run.done;
  assert.equal(run.exitCode, 1);
  assert.deepEqual(run.exports, ['md', 'md']);
  assert.equal(fs.existsSync(path.join(output, 'md/01-测试文档.md')), false);
  assert.equal(fs.existsSync(path.join(output, 'html/01-测试文档.html')), false);
});

test('CLI post 空白 Markdown 报错并保留原 HTML', async t => {
  const { directory, output, args } = exportFixture(t);
  await runCli(directory, [...args, '--formats', 'md,html']).done;
  fs.writeFileSync(path.join(output, 'md/01-测试文档.md'), ' \n');
  const run = runCli(directory, [...args, '--post', '--out', output]);
  await run.done;
  assert.equal(run.exitCode, 1);
  assert.match(fs.readFileSync(path.join(output, 'html/01-测试文档.html'), 'utf8'), /正文内容/);
});

test('CLI 拒绝伪装成成功下载的 HTML 错误页', async t => {
  const { directory, output, args } = exportFixture(t);
  const run = runCli(directory, [...args, '--formats', 'pdf'], { pdf: '<html>error</html>' });
  await run.done;
  assert.equal(run.exitCode, 1);
  assert.equal(fs.existsSync(path.join(output, 'pdf/01-测试文档.pdf')), false);
});

test('post 仅修复 Markdown 和 HTML，保留未重试的 PDF 失败项', async t => {
  const { directory, output, args } = exportFixture(t);
  await runCli(directory, [...args, '--formats', 'md,pdf'], { pdf: '' }).done;
  const report = path.join(output, '_failed.json');
  const previous = JSON.parse(fs.readFileSync(report));
  const run = runCli(directory, [...args, '--post', '--out', output]);
  await run.done;
  assert.equal(run.exitCode, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(report)), previous);
});

test('CLI 拒绝空或未知格式、缺值的 --only，避免空跑或误导出全部', async t => {
  const { directory, output, args } = exportFixture(t);
  for (const invalid of [['--formats', 'md,txt'], ['--formats', ','], ['--formats'], ['--only'], ['--only', ',']]) {
    const run = runCli(directory, [...args, ...invalid]);
    if (run.done) await run.done;
    assert.match(run.error?.message || '', /CLI_EXIT_1/, invalid.join(' '));
    assert.equal(run.launched, false);
    assert.equal(fs.existsSync(output), false);
  }
});
