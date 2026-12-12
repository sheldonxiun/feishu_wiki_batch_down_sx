const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('../apps/local-tool/node_modules/playwright');
const { parseWikiTarget } = require('../apps/local-tool/lib/feishu-login');
const { redact } = require('../apps/local-tool/lib/redact');
const { resolveCookieFile } = require('../apps/local-tool/lib/runtime-paths');
const root = path.resolve(__dirname, '..');
(async () => {
  const target = parseWikiTarget(process.argv[2]);
  if (!target) throw new Error('请显式提供授权 Wiki 链接');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'feishu-live-extension-'));
  const extension = path.join(root, 'apps/chrome-extension');
  const context = await chromium.launchPersistentContext(path.join(directory, 'profile'), {
    channel: 'chromium', headless: true, args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension]
  });
  try {
    const cookies = fs.readFileSync(resolveCookieFile(root), 'utf8').trim().split(';').map(item => item.trim()).filter(Boolean).map(item => {
      const equals = item.indexOf('=');
      return { name: item.slice(0, equals), value: item.slice(equals + 1), domain: '.feishu.cn', path: '/', secure: true };
    });
    await context.addCookies(cookies);
    let [worker] = context.serviceWorkers();
    if (!worker) worker = await context.waitForEvent('serviceworker');
    const page = await context.newPage();
    await page.exposeFunction('saveAuditFile', (relative, base64) => {
      const destination = path.resolve(directory, 'output', relative);
      assert(destination.startsWith(path.join(directory, 'output') + path.sep));
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, Buffer.from(base64, 'base64'));
    });
    page.on('framenavigated', frame => { if (frame === page.mainFrame()) console.log('扩展页面导航:', frame.url().split('?')[0]); });
    page.on('pageerror', error => console.log('扩展脚本异常:', redact(error.message)));
    await page.addInitScript(() => {
      window.testFiles = {};
      const dir = prefix => ({ name: '临时验收目录', getDirectoryHandle: async name => dir(prefix + name + '/'),
        getFileHandle: async name => ({ createWritable: async () => ({ write: async data => {
          const blob = new Blob([data]);
          const encoded = await new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.readAsDataURL(blob); });
          await window.saveAuditFile(prefix + name, encoded);
          window.testFiles[prefix + name] = blob.size;
        }, close: async () => {} }) }) });
      window.showDirectoryPicker = async () => dir('');
    });
    await page.goto('chrome-extension://' + worker.url().split('/')[2] + '/app.html');
    await page.fill('#url', target.referer);
    await page.click('#loadTree');
    await page.waitForFunction(() => document.querySelectorAll('#treeBox input').length > 0, null, { timeout: 90000 });
    console.log('扩展真实目录:', await page.locator('#treeBox input').count(), '篇');
    await page.click('#pickNone');
    await page.locator('#treeBox input').last().check();
    await page.locator('#formats input[value="html"]').check();
    await page.locator('#formats input[value="pdf"]').check();
    await page.click('#pick');
    await page.click('#start');
    await page.waitForFunction(() => ['已完成', '失败', '已结束（有失败）'].includes(document.querySelector('#stat').textContent), null, { timeout: 180000 }).catch(async error => {
      console.log('验收等待失败，当前页面:', page.url().split('?')[0]);
      throw error;
    });
    const log = await page.textContent('#log');
    fs.writeFileSync(path.join(directory, 'export.log'), redact(log));
    const files = await page.evaluate(() => window.testFiles);
    console.log('扩展验收目录:', directory);
    console.log('状态:', await page.textContent('#stat'), '文件:', Object.keys(files).length, '失败:', await page.textContent('#sFail'));
    assert.equal(await page.textContent('#stat'), '已完成', redact(log));
    assert.equal(await page.textContent('#sFail'), '0');
    for (const suffix of ['/md/全部文档.md', '/html/index.html', '/pdf/全部文档.pdf']) assert(Object.keys(files).some(file => file.endsWith(suffix)));
    console.log('PASS 扩展真实身份、目录、单篇三格式和自动合并（目录句柄为隔离替身）');
  } finally {
    await context.close();
    fs.rmSync(path.join(directory, 'profile'), { recursive: true, force: true });
  }
})().catch(error => { console.error(redact(error.message)); process.exitCode = 1; });
