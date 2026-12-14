const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const { once } = require('node:events');
const { chromium } = require('../apps/local-tool/node_modules/playwright');
const root = path.resolve(__dirname, '..');
const entries = [
  { wiki: 'root', title: '父文档', depth: 0, hasKids: true },
  { wiki: 'child', title: '子文档', depth: 1, hasKids: false },
  { wiki: 'other', title: '另一文档', depth: 0, hasKids: false }
];
async function localUi(browser) {
  const server = http.createServer((req, res) => {
    const file = req.url === '/' ? 'apps/local-tool/ui/index.html' : req.url.replace(/^\/files\//, '');
    const target = path.resolve(root, file);
    if (!target.startsWith(root + path.sep) || !fs.existsSync(target)) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', target.endsWith('.html') ? 'text/html; charset=utf-8' : target.endsWith('.svg') ? 'image/svg+xml' : 'image/png');
    res.end(fs.readFileSync(target));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let job = { status: 'idle' }, login = { status: 'idle' }, request, stopped = false;
  await page.route('**/api/**', async route => {
    const endpoint = new URL(route.request().url()).pathname;
    let json = {};
    if (endpoint === '/api/tree') json = { data: { entries } };
    if (endpoint === '/api/login') { login = { status: 'waiting' }; json = { login }; }
    if (endpoint === '/api/run') {
      request = route.request().postDataJSON();
      job = { id: 1, status: 'running', kind: 'download', startedAt: Date.now(), progress: { done: 1, total: 2 } };
      json = { id: 1 };
    }
    if (endpoint === '/api/stop') { stopped = true; job = { ...job, status: 'stopped' }; }
    if (endpoint === '/api/state') json = { root: '浏览器隔离验收', cookie: { exists: false }, login, job, out: {}, runs: [] };
    if (endpoint === '/api/log') json = { job, login, lines: [], total: 0 };
    await route.fulfill({ json });
  });
  try {
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.waitForFunction(() => document.querySelector('#rootPath').textContent === '浏览器隔离验收');
    await page.click('#start');
    assert.match(await page.textContent('#toast'), /Wiki/);
    await page.fill('#url', 'https://example.feishu.cn/wiki/root');
    await page.click('#loadTree');
    await page.waitForFunction(() => document.querySelectorAll('#treeBox input').length === 3);
    await page.locator('#treeBox input').first().check();
    assert.equal(await page.locator('#treeBox input:checked').count(), 2);
    await page.click('#pickAll');
    assert.equal(await page.locator('#treeBox input:checked').count(), 3);
    await page.click('#pickNone');
    await page.click('#start');
    assert.match(await page.textContent('#toast'), /至少勾选/);
    await page.locator('#treeBox input').first().check();
    await page.click('#start');
    await page.waitForFunction(() => document.querySelector('#stop').disabled === false);
    assert.deepEqual(request.only, ['root', 'child']);
    assert.deepEqual(request.formats, ['md']);
    await page.click('#stop');
    await page.waitForFunction(() => document.querySelector('#pill').textContent === '已停止');
    assert.equal(stopped, true);
    await page.click('#loginAction');
    await page.waitForFunction(() => document.querySelector('#loginAction').textContent === '取消登录');
    for (const width of [320, 480, 980, 1600]) {
      await page.setViewportSize({ width, height: 1000 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '本地横向溢出 ' + width);
    }
    assert.deepEqual(errors, []);
    console.log('PASS 浏览器本地界面：目录级联/全选清空、校验、启动停止、登录状态、4档布局');
  } finally { await page.close(); await new Promise(resolve => server.close(resolve)); }
}
async function extensionUi() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-browser-test-'));
  const extension = path.join(root, 'apps/chrome-extension');
  let context;
  try {
    context = await chromium.launchPersistentContext(profile, {
      headless: true, channel: 'chromium', args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension]
    });
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
    await context.route('https://**/*', async route => {
      const url = new URL(route.request().url());
      if (url.pathname === '/space/api/user/') return route.fulfill({ json: { code: 0, data: { user_id: 'test' } } });
      if (url.pathname.includes('/tree/get_info/')) return route.fulfill({ json: { code: 0, data: {
        space: { name: '浏览器验收' }, tree: { nodes: {
          root: { wiki_token: 'root', obj_token: 'doc', title: '父文档 (例) #1%20', has_child: false },
          child: { wiki_token: 'child', obj_token: 'doc2', title: '子文档', has_child: false }
        }, root_list: ['root', 'child'] }
      } } });
      if (url.pathname.includes('/export/create/')) return route.fulfill({ json: route.request().postDataJSON().file_extension === 'pdf'
        ? { code: 1002, msg: '模拟原生PDF无权限，验收真实canvas兜底' } : { code: 0, data: { ticket: 'test' } } });
      if (url.pathname.includes('/export/result/')) return route.fulfill({ json: { data: { result: { file_token: 'content' } } } });
      if (url.pathname === '/assets/image.png') return route.fulfill({ contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=', 'base64') });
      if (url.hostname.includes('drive-stream')) return route.fulfill({ contentType: 'text/plain', body: '# 浏览器验收\n\n正文内容。\n\n![图片](https://example.feishu.cn/assets/image.png)\n\n\\[附件 (A) #1%20.txt\\]' });
      if (url.pathname.includes('/stream/download/all/attachment')) return route.fulfill({ contentType: 'text/plain', body: '附件正文' });
      if (url.pathname.includes('/wiki/')) return route.fulfill({ contentType: 'text/html', body: '<html>{"file":{"token":"attachment","name":"附件 (A) #1%20.txt","mimeType":"text/plain","size":12}}</html>' });
      await route.abort();
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      window.testFiles = {};
      function directory(prefix) {
        return { name: '隔离测试目录', getDirectoryHandle: async name => directory(prefix + name + '/'),
          getFileHandle: async name => ({ createWritable: async () => ({
            write: async data => { window.testFiles[prefix + name] = typeof data === 'string' ? data : await data.text(); }, close: async () => {}
          }) }) };
      }
      window.showDirectoryPicker = async () => directory('');
    });
    await page.goto('chrome-extension://' + worker.url().split('/')[2] + '/app.html');
    await page.fill('#url', 'https://example.feishu.cn/wiki/root');
    await page.click('#loadTree');
    await page.waitForFunction(() => document.querySelectorAll('#treeBox input').length === 2);
    await page.click('#pickAll');
    assert.equal(await page.locator('#treeBox input:checked').count(), 2);
    await page.click('#pickNone');
    await page.locator('#formats input[value="html"]').check();
    await page.locator('#formats input[value="pdf"]').check();
    await page.click('#pick');
    await page.click('#start');
    await page.waitForFunction(() => ['已完成', '已结束（有失败）', '失败'].includes(document.querySelector('#stat').textContent), null, { timeout: 30000 });
    assert.equal(await page.textContent('#stat'), '已完成', await page.textContent('#log'));
    const files = await page.evaluate(() => window.testFiles);
    assert.equal(Object.keys(files).filter(file => /\/pdf\//.test(file)).length, 3);
    assert.equal(Object.keys(files).filter(file => /\/html\//.test(file)).length, 3);
    assert.equal(Object.keys(files).filter(file => /\/md\/[^/]+\.md$/.test(file)).length, 3);
    assert.equal(Object.keys(files).filter(file => file.endsWith('.png')).length, 2);
    assert.equal(Object.keys(files).filter(file => file.endsWith('.txt')).length, 2);
    for (const [name, content] of Object.entries(files)) {
      if (!name.endsWith('.html')) continue;
      if (!name.endsWith('/index.html')) assert.match(content, /data:image\/png;base64/);
      const links = [...content.matchAll(/href="(\.\.\/md\/assets\/[^"\n]+)"/g)];
      assert.equal(links.length, name.endsWith('/index.html') ? 2 : 1);
      for (const [, link] of links) {
        const url = new URL(link, 'file:///export/html/index.html');
        const saved = name.split('/html/')[0] + decodeURIComponent(url.pathname.slice('/export'.length));
        assert.equal(files[saved], '附件正文', saved);
      }
    }
    for (const [name, content] of Object.entries(files)) if (name.endsWith('.pdf')) {
      assert.match(content, /^%PDF-1\.4/);
      assert.match(content, /%%EOF/);
    }
    assert.equal(await page.textContent('#sFail'), '0');
    for (const width of [240, 300, 480, 980]) {
      await page.setViewportSize({ width, height: 1000 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '扩展横向溢出 ' + width);
    }
    assert.deepEqual(errors, []);
    console.log('PASS 真实扩展页面：加载、身份/目录模拟接口、保存句柄、三格式导出合并、真实canvas PDF、4档布局');
  } finally {
    if (context) await context.close();
    fs.rmSync(profile, { recursive: true, force: true });
  }
}
(async () => {
  const browser = await chromium.launch({ headless: true });
  try { await localUi(browser); } finally { await browser.close(); }
  await extensionUi();
})().catch(error => { console.error(error); process.exitCode = 1; });
