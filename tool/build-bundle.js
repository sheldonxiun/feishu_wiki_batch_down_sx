#!/usr/bin/env node
/**
 * build-bundle.js
 * 把 feishu-wiki-dl.js 下载的分篇文档合并成：
 *   1) 全部文档.md   —— 按目录层级整合的单个 markdown
 *   2) html/index.html   —— 带侧边目录的单个 html（图片引用 md/assets）
 *   3) pdf/全部文档.pdf  —— 由合并后的 html 打印，含 PDF 书签目录
 *
 * 分篇结构：<out>/md 存 md、assets、_tree.json；html、pdf 各自一个目录。
 * 用法: node build-bundle.js --out <wiki目录>
 *       node build-bundle.js --src <wiki目录>/md --out <wiki目录>
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const MarkdownIt = require('markdown-it');
const { mapImageLinks } = require('./lib/md-images');

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf('--' + n); if (i === -1) return d; const v = args[i + 1]; return v && !v.startsWith('--') ? v : true; };
const OUT = String(opt('out', 'out'));
const SRC = String(opt('src', path.join(OUT, 'md')));
const MD_OUT = path.join(OUT, 'md');
const HTML_OUT = path.join(OUT, 'html');
const PDF_OUT = path.join(OUT, 'pdf');

const treeFile = path.join(SRC, '_tree.json');
if (!fs.existsSync(treeFile)) { console.error('缺少 ' + treeFile + '，请先运行 feishu-wiki-dl.js'); process.exit(1); }
const entries = JSON.parse(fs.readFileSync(treeFile, 'utf8'));

const md = new MarkdownIt({ html: true, linkify: true, breaks: false });
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function mdLink(p) {
  return /[\s()<>]/.test(p) ? '<' + p + '>' : p;
}

function demote(text, by) {
  if (by <= 0) return text;
  return text.replace(/^(#{1,6})\s+/gm, (m, h) => '#'.repeat(Math.min(6, h.length + by)) + ' ');
}

function fixImages(text, base, assetPrefix) {
  const out = mapImageLinks(text, (alt, dest) => {
    if (!dest) return '';
    const name = dest.split('/').pop().split('\\').pop();
    return assetPrefix + '/' + base + '/' + name;
  });
  return out.replace(/!\[[^\]]*\]\(\s*\)/g, '');
}

function stripLeadingTitle(text, title) {
  const lines = text.split(/\r?\n/);
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  if (i < lines.length && /^#\s+/.test(lines[i])) {
    const h = lines[i].replace(/^#\s+/, '').replace(/\\/g, '').trim();
    if (!title || h === title.trim() || h.includes(title.trim()) || title.includes(h)) return lines.slice(i + 1).join('\n');
  }
  return text;
}

const sections = [];
let missing = [];
const relAsset = to => path.relative(to, path.join(SRC, 'assets')).split(path.sep).join('/') || 'assets';
const mdAssetPrefix = relAsset(MD_OUT);
const htmlAssetPrefix = relAsset(HTML_OUT);
for (const e of entries) {
  const file = path.join(SRC, e.base + '.md');
  let text = '';
  if (fs.existsSync(file)) {
    text = fs.readFileSync(file, 'utf8');
  } else {
    missing.push(e.base);
  }
  text = stripLeadingTitle(text, e.title);
  text = demote(text, e.depth);
  sections.push({ e, text });
}

// ---------- 合并 markdown ----------
const mdParts = ['# JavaWeb + AI(2024)', '', '> 由飞书 Wiki 自动导出，按目录层级整合。', ''];
for (const s of sections) {
  mdParts.push('#'.repeat(Math.min(6, s.e.depth + 1)) + ' ' + s.e.title);
  mdParts.push('');
  const t = fixImages(s.text, s.e.base, mdAssetPrefix).trim();
  if (t) mdParts.push(t);
  mdParts.push('');
}
fs.mkdirSync(MD_OUT, { recursive: true });
fs.writeFileSync(path.join(MD_OUT, '全部文档.md'), mdParts.join('\n'));

// ---------- 合并 html ----------
const nav = [];
let bodyParts = [];
sections.forEach((s, i) => {
  const id = 'doc-' + i;
  const lvl = Math.min(6, s.e.depth + 1);
  nav.push({ id, title: s.e.title, depth: s.e.depth });
  const renderedMd = fixImages(s.text, s.e.base, htmlAssetPrefix).replace(/\]\(assets\//g, '](../md/assets/');
  const inner = md.render(renderedMd);
  bodyParts.push('<section id="' + id + '" class="doc depth-' + s.e.depth + '">\n<h' + lvl + ' class="doc-title">' + esc(s.e.title) + '</h' + lvl + '>\n' + inner + '\n</section>');
});

let navHtml = '<ul class="toc">';
let lastDepth = -1;
nav.forEach(n => {
  if (n.depth > lastDepth) navHtml += '<ul>';
  else if (n.depth < lastDepth) navHtml += '</li>' + '</ul></li>'.repeat(lastDepth - n.depth);
  else navHtml += '</li>';
  navHtml += '<li class="d' + n.depth + '"><a href="#' + n.id + '">' + esc(n.title) + '</a>';
  lastDepth = n.depth;
});
navHtml += '</li></ul>'.repeat(lastDepth + 1) + '</ul>';

const css = [
  ':root{color-scheme:light}',
  '*{box-sizing:border-box}',
  'body{margin:0;background:#fff;color:#1f2329;font:16px/1.8 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",Helvetica,Arial,sans-serif}',
  '.layout{display:flex;align-items:flex-start}',
  'nav.sidebar{position:sticky;top:0;flex:0 0 300px;height:100vh;overflow:auto;border-right:1px solid #e5e6eb;padding:20px 16px;font-size:14px;background:#fafbfc}',
  'nav.sidebar h1{font-size:16px;margin:0 0 12px}',
  'nav.sidebar ul{list-style:none;margin:0;padding-left:12px}',
  'nav.sidebar a{color:#1f2329;text-decoration:none;display:block;padding:2px 4px;border-radius:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  'nav.sidebar a:hover{background:#eef1f5;color:#3370ff}',
  'main{flex:1;min-width:0;padding:40px 48px 120px;max-width:900px;margin:0 auto}',
  'h1,h2,h3,h4,h5,h6{font-weight:600;line-height:1.4;margin:28px 0 12px}',
  'h1{font-size:32px}h2{font-size:26px}h3{font-size:21px}h4,h5,h6{font-size:17px}',
  'p{margin:12px 0}',
  'a{color:#3370ff;text-decoration:none}a:hover{text-decoration:underline}',
  'img{max-width:100%;height:auto;display:block;margin:12px 0;border-radius:4px}',
  'code{background:#f2f3f5;border-radius:4px;padding:2px 5px;font:14px/1.5 "SFMono-Regular",Consolas,Menlo,monospace;color:#d83931}',
  'pre{background:#f7f8fa;border:1px solid #e5e6eb;border-radius:8px;padding:14px 16px;overflow:auto;margin:14px 0}',
  'pre code{background:none;color:#1f2329;padding:0;font-size:13px;line-height:1.7}',
  'blockquote{margin:14px 0;padding:2px 14px;border-left:3px solid #dee0e3;color:#646a73}',
  'ul,ol{padding-left:26px;margin:10px 0}',
  'table{border-collapse:collapse;margin:14px 0;width:100%;font-size:15px}',
  'th,td{border:1px solid #dee0e3;padding:8px 12px;text-align:left}',
  'th{background:#f5f6f7;font-weight:600}',
  'hr{border:none;border-top:1px solid #dee0e3;margin:28px 0}',
  'section.doc{border-top:1px solid #eef0f2;padding-top:8px;margin-top:32px}',
  'section.doc:first-of-type{border-top:none}',
  '@media print{nav.sidebar{display:none}main{max-width:none;padding:0}section.doc{border-top:none;break-before:page}section.doc:first-of-type{break-before:auto}h1,h2,h3{break-after:avoid}}'
].join('\n');

const html = '<!DOCTYPE html>\n<html lang="zh-CN"><head><meta charset="utf-8">' +
  '<meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>JavaWeb + AI(2024)</title><style>' + css + '</style></head><body>' +
  '<div class="layout"><nav class="sidebar"><h1>JavaWeb + AI(2024)</h1>' + navHtml + '</nav>' +
  '<main>' + bodyParts.join('\n') + '</main></div></body></html>';
fs.mkdirSync(HTML_OUT, { recursive: true });
fs.writeFileSync(path.join(HTML_OUT, 'index.html'), html);

// ---------- 合并 pdf（带书签） ----------
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 1600 }, locale: 'zh-CN' });
  const page = await ctx.newPage();
  await page.goto('file:///' + path.resolve(path.join(HTML_OUT, 'index.html')).split(path.sep).join('/'), { waitUntil: 'load', timeout: 180000 });
  await page.waitForTimeout(3000);
  const client = await ctx.newCDPSession(page);
  const res = await client.send('Page.printToPDF', {
    printBackground: true,
    paperWidth: 8.27,
    paperHeight: 11.69,
    marginTop: 0.4, marginBottom: 0.4, marginLeft: 0.4, marginRight: 0.4,
    generateDocumentOutline: true,
    displayHeaderFooter: false
  });
  fs.mkdirSync(PDF_OUT, { recursive: true });
  fs.writeFileSync(path.join(PDF_OUT, '全部文档.pdf'), Buffer.from(res.data, 'base64'));
  await browser.close();
  const size = fs.statSync(path.join(PDF_OUT, '全部文档.pdf')).size;
  console.log('已生成: md/全部文档.md · html/index.html · pdf/全部文档.pdf (' + Math.round(size / 1024 / 1024) + 'MB)');
  if (missing.length) console.log('缺少 md 的文档: ' + missing.join(' | '));
  console.log('输出目录: ' + (path.relative(process.cwd(), OUT).split(path.sep).join('/') || '.'));
})().catch(e => { console.error('PDF 生成失败:', e.message); process.exit(1); });
