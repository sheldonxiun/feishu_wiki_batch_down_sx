const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { pathToFileURL } = require('node:url');
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { EventEmitter } = require('node:events');
const vm = require('node:vm');
const { createRequire } = require('node:module');

const root = path.resolve(__dirname, '../../..');
const dependencies = path.join(root, 'apps/local-tool/node_modules');

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), '飞书 工程兼容-'));
  const copy = relative => {
    const destination = path.join(directory, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.cpSync(path.join(root, relative), destination, {
      recursive: true,
      filter: file => !['node_modules', 'tests'].includes(path.basename(file))
    });
  };
  copy('apps/local-tool');
  copy('apps/chrome-extension/icons');
  fs.mkdirSync(path.join(directory, '不同 工作目录'), { recursive: true });
  return { directory, copy, cwd: path.join(directory, '不同 工作目录') };
}

function run(directory, entry, args, cwd) {
  return spawnSync(process.execPath, [path.join(directory, entry), ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NODE_PATH: dependencies },
    timeout: 15000
  });
}

test('应用入口在中文空格路径、不同工作目录下保留参数、输出和退出码', () => {
  const { directory, cwd } = fixture();
  try {
    for (const workingDirectory of [directory, path.join(directory, 'apps/local-tool'), cwd]) {
      for (const [entry, args, error] of [
        ['feishu-wiki-dl.js', [], /请提供 --url/],
        ['feishu-wiki-dl.js', ['--post', '--url'], /--post 同样需要链接/],
        ['build-bundle.js', ['--out', '缺少 文件夹'], /缺少 .*缺少 文件夹.*_tree\.json/]
      ]) {
        const current = run(directory, 'apps/local-tool/' + entry, args, workingDirectory);
        assert.equal(current.error, undefined);
        assert.equal(current.status, 1);
        assert.match(current.stderr, error);
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

async function availablePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function start(directory, entry, cwd) {
  const port = await availablePort();
  const child = spawn(process.execPath, [path.join(directory, entry), '--port', String(port), '--no-open'], {
    cwd, windowsHide: true, env: { ...process.env, NODE_PATH: dependencies }, stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('服务启动超时: ' + output)), 10000);
      const ready = chunk => {
        output += chunk;
        if (output.includes('可视化界面:')) { clearTimeout(timer); resolve(); }
      };
      child.stdout.on('data', ready);
      child.stderr.on('data', chunk => { output += chunk; });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', code => { clearTimeout(timer); reject(new Error('服务提前退出 ' + code + ': ' + output)); });
    });
    return { child, url: 'http://127.0.0.1:' + port };
  } catch (error) {
    child.kill();
    throw error;
  }
}

test('应用服务从任意目录启动仍使用仓库路径、API 和源码图标', async () => {
  const { directory, cwd } = fixture();
  try {
    for (const entry of ['apps/local-tool/ui-server.js']) {
      const { child, url } = await start(directory, entry, cwd);
      try {
        const home = await fetch(url);
        assert.equal(home.status, 200);
        assert.equal(await home.text(), fs.readFileSync(path.join(directory, 'apps/local-tool/ui/index.html'), 'utf8'));
        const stateResponse = await fetch(url + '/api/state');
        assert.equal(stateResponse.status, 200);
        const state = await stateResponse.json();
        assert.equal(state.root, directory);
        assert.deepEqual(state.defaults, { out: 'out/wiki', cookie: '.local/cookie.txt' });
        assert.equal(state.cookie.exists, false);
        assert.equal(state.job.status, 'idle');
        for (const [file, type] of [['icon-32.png', 'image/png'], ['icon.svg', 'image/svg+xml']]) {
          const response = await fetch(url + '/files/apps/chrome-extension/icons/' + file);
          assert.equal(response.status, 200);
          assert.equal(response.headers.get('content-type').split(';')[0], type);
          assert.deepEqual(Buffer.from(await response.arrayBuffer()), fs.readFileSync(path.join(directory, 'apps/chrome-extension/icons', file)));
        }
        fs.mkdirSync(path.join(directory, '.local'), { recursive: true });
        fs.writeFileSync(path.join(directory, '.local/private.txt'), 'private fixture');
        for (const privatePath of ['.local/private.txt', '%2Elocal/private.txt', '.local%2Fprivate.txt', '.local%5Cprivate.txt']) {
          assert.equal((await fetch(url + '/files/' + privatePath)).status, 404, privatePath);
        }
        assert.equal(fs.existsSync(path.join(directory, '.feishu-login-profile')), false);
        assert.equal(fs.existsSync(path.join(directory, 'cookie.txt')), false);
      } finally {
        const closed = once(child, 'close');
        child.kill();
        await closed;
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('服务从迁移后目录启动导出和自动合并，并固定子进程工作目录', () => {
  const { directory } = fixture();
  try {
    const runDirectory = path.join(directory, 'out/wiki/wiki-test');
    fs.mkdirSync(path.join(runDirectory, 'md'), { recursive: true });
    fs.writeFileSync(path.join(runDirectory, 'md/_tree.json'), '[]');
    const entry = path.join(root, 'apps/local-tool/ui-server.js');
    const originalRequire = createRequire(entry);
    const calls = [];
    const server = new EventEmitter();
    server.listen = () => {};
    const context = vm.createContext({
      require: name => {
        if (name === 'http') return { createServer: () => server };
        if (name === 'child_process') return { spawn(command, args, options) {
          const child = new EventEmitter();
          child.stdout = new EventEmitter();
          child.stderr = new EventEmitter();
          calls.push({ command, args, options, child });
          return child;
        } };
        if (name === './lib/feishu-login') return { createLoginFlow: () => ({ close: async () => {} }) };
        return originalRequire(name);
      },
      __dirname: path.join(directory, 'apps/local-tool'),
      process: { execPath: process.execPath, argv: ['node', entry, '--no-open'], on() {} },
      console: { log() {}, error() {} }, URL, Buffer, setTimeout
    });
    vm.runInContext(fs.readFileSync(entry, 'utf8') + '\nglobalThis.start = startJob;', context);
    assert.equal(context.start('download', 'feishu-wiki-dl.js', ['--url', 'https://example.feishu.cn/wiki/root'], 'test', { autoBundle: true }).ok, true);
    assert.equal(calls[0].command, process.execPath);
    assert.deepEqual(Array.from(calls[0].args), [path.join(directory, 'apps/local-tool/feishu-wiki-dl.js'), '--url', 'https://example.feishu.cn/wiki/root']);
    assert.equal(calls[0].options.cwd, directory);
    calls[0].child.stdout.emit('data', Buffer.from('输出目录 out/wiki/wiki-test\n'));
    calls[0].child.emit('close', 0);
    assert.equal(calls.length, 2);
    assert.deepEqual(Array.from(calls[1].args), [path.join(directory, 'apps/local-tool/build-bundle.js'), '--src', path.join(runDirectory, 'md'), '--out', runDirectory]);
    assert.equal(calls[1].options.cwd, directory);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('迁移后合并保留 Markdown、HTML 附件相对链接和 PDF 输出契约', async () => {
  const { directory } = fixture();
  try {
    const output = path.join(directory, '已有 Wiki #1 %20');
    const base = '01-测试文档';
    const assets = path.join(output, 'md/assets', base);
    fs.mkdirSync(path.join(assets, 'files'), { recursive: true });
    fs.writeFileSync(path.join(output, 'md/_tree.json'), JSON.stringify([{ base, title: '测试文档', depth: 0 }]));
    fs.writeFileSync(path.join(output, 'md', base + '.md'), '# 测试文档\n\n![图片](assets/' + base + '/image.png)\n\n[附件](assets/' + base + '/files/file.txt)\n\n![失效](https://example.test/img.png)');
    fs.writeFileSync(path.join(assets, 'image.png'), 'image');
    fs.writeFileSync(path.join(assets, 'files/file.txt'), 'attachment');
    let expectedHtml = path.join(output, 'html/index.html');
    const pdf = Buffer.from('%PDF-1.4\nMOCK');
    let closed = false;
    const chromium = { launch: async options => {
      assert.equal(options.channel, 'chrome');
      return {
        newContext: async () => ({
          newPage: async () => ({
            goto: async url => assert.equal(url, pathToFileURL(expectedHtml).href),
            waitForTimeout: async () => {}
          }),
          newCDPSession: async () => ({ send: async (method, options) => {
            assert.equal(method, 'Page.printToPDF');
            assert.equal(options.generateDocumentOutline, true);
            return { data: pdf.toString('base64') };
          } })
        }),
        close: async () => { closed = true; }
      };
    } };
    const entry = path.join(root, 'apps/local-tool/build-bundle.js');
    const originalRequire = createRequire(entry);
    const context = vm.createContext({
      require: name => name === 'playwright' ? { chromium } : originalRequire(name),
      process: { argv: ['node', entry, '--out', output], cwd: () => directory, exit: code => { throw new Error('Unexpected exit ' + code); } },
      console: { log() {}, error() {} }, Buffer
    });
    await new vm.Script(fs.readFileSync(entry, 'utf8'), { filename: entry }).runInContext(context);
    const markdown = fs.readFileSync(path.join(output, 'md/全部文档.md'), 'utf8');
    const html = fs.readFileSync(path.join(output, 'html/index.html'), 'utf8');
    assert(markdown.startsWith('# 飞书 Wiki\n'));
    assert(html.includes('<title>飞书 Wiki</title>'));
    assert(html.includes('<h1>飞书 Wiki</h1>'));
    assert(markdown.includes('https://example.test/img.png'));
    assert(html.includes('src="https://example.test/img.png"'));
    assert(markdown.includes('](assets/' + base + '/image.png)'));
    assert(markdown.includes('](assets/' + base + '/files/file.txt)'));
    assert(html.includes('src="' + encodeURI('../md/assets/' + base + '/image.png') + '"'));
    assert(html.includes('href="' + encodeURI('../md/assets/' + base + '/files/file.txt') + '"'));
    assert.deepEqual(fs.readFileSync(path.join(output, 'pdf/全部文档.pdf')), pdf);
    assert.equal(closed, true);
    const other = path.join(directory, '其他 位置');
    const argv = ['node', entry, '--src', path.join(output, 'md'), '--out', other];
    const next = vm.createContext({ ...context, process: { ...context.process, argv } });
    const otherHtml = path.join(other, 'html/index.html');
    expectedHtml = otherHtml;
    await new vm.Script(fs.readFileSync(entry, 'utf8'), { filename: entry }).runInContext(next);
    const otherMd = path.join(other, 'md/全部文档.md');
    for (const file of [otherMd, otherHtml]) {
      const body = fs.readFileSync(file, 'utf8');
      const urls = [...body.matchAll(/(?:src="|href="|\]\()([^")]+)[")]/g)]
        .map(m => new URL(m[1], pathToFileURL(file)).href);
      for (const asset of ['image.png', 'files/file.txt']) {
        const target = pathToFileURL(path.join(assets, asset)).href;
        assert(urls.includes(target), target);
      }
    }
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('合并前检查空清单、缺篇与空白正文，避免覆盖上一版', t => {
  const { directory } = fixture();
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const md = path.join(directory, 'md');
  fs.mkdirSync(md);
  const previous = path.join(md, '全部文档.md');
  fs.writeFileSync(previous, '旧合并');
  const entry = path.join(root, 'apps/local-tool/build-bundle.js');
  const script = new vm.Script(fs.readFileSync(entry, 'utf8'), { filename: entry });
  for (const issue of ['空清单', '缺篇', '空白正文']) {
    const entries = issue === '空清单' ? [] : [{ base: '01-甲', title: '甲', depth: 0 }];
    fs.writeFileSync(path.join(md, '_tree.json'), JSON.stringify(entries));
    if (issue === '空白正文') fs.writeFileSync(path.join(md, '01-甲.md'), '   ');
    const localRequire = createRequire(entry);
    const context = { require: name => name === 'playwright' ? {} : localRequire(name),
      process: { argv: ['node', entry, '--out', directory], exit: code => { throw new Error('exit ' + code); } },
      console: { error() {} } };
    assert.throws(() => script.runInNewContext(context), /exit 1/, issue);
    assert.equal(fs.readFileSync(previous, 'utf8'), '旧合并');
    assert(!fs.existsSync(path.join(directory, 'html/index.html')));
  }
});
