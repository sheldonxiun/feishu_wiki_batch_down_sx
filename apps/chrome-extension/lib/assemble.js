// 渲染与合并：与 apps/local-tool/build-bundle.js 的产物结构保持一致
import { mapImageLinks } from './md-images.js';

let mdInstance = null;
function md() {
  if (!mdInstance) mdInstance = window.markdownit({ html: true, linkify: true, breaks: false });
  return mdInstance;
}

export function esc(s) {
  return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

export function stripLeadingTitle(text, title) {
  const lines = text.split(/\r?\n/);
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  if (i < lines.length && /^#\s+/.test(lines[i])) {
    const h = lines[i].replace(/^#\s+/, '').replace(/\\/g, '').trim();
    const t = String(title || '').trim();
    if (!t || h === t || h.includes(t) || t.includes(h)) return lines.slice(i + 1).join('\n');
  }
  return text;
}

export function demote(text, by) {
  if (by <= 0) return text;
  return text.replace(/^(#{1,6})\s+/gm, (m, h) => '#'.repeat(Math.min(6, h.length + by)) + ' ');
}

export function fixImages(text, base, prefix) {
  const out = mapImageLinks(text, (alt, dest) => {
    if (!dest) return '';
    const name = dest.split('/').pop().split('\\').pop();
    return prefix + '/' + base + '/' + name;
  });
  return out.replace(/!\[[^\]]*\]\(\s*\)/g, '');
}

export function inlineImages(text, base, dataMap) {
  return mapImageLinks(text, (alt, dest) => {
    const name = dest.split('/').pop();
    return dataMap.get(base + '/' + name) || dest;
  });
}

export function blobToDataURL(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

const PAGE_CSS = [
  ':root{color-scheme:light}',
  '*{box-sizing:border-box}',
  'body{margin:0;background:#fff;color:#1f2329;font:16px/1.8 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",Helvetica,Arial,sans-serif}',
  'article{max-width:820px;margin:0 auto;padding:48px 32px 96px}',
  'h1{font-size:34px;line-height:1.35;margin:0 0 28px;font-weight:600}',
  'h2{font-size:26px;margin:40px 0 14px;font-weight:600}',
  'h3{font-size:21px;margin:32px 0 10px;font-weight:600}',
  'h4,h5,h6{font-size:17px;margin:24px 0 8px;font-weight:600}',
  'p{margin:12px 0}',
  'a{color:#3370ff;text-decoration:none}a:hover{text-decoration:underline}',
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

const BUNDLE_CSS = [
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

export function renderPage(title, mdText, base, dataMap) {
  const html = md().render(inlineImages(mdText, base, dataMap).replace(/\]\(assets\//g, '](../md/assets/'));
  return '<!DOCTYPE html>\n<html lang="zh-CN"><head><meta charset="utf-8">\n' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">\n' +
    '<title>' + esc(title) + '</title>\n<style>' + PAGE_CSS + '</style>\n</head><body><article>\n' +
    html + '\n</article></body></html>';
}

export function buildBundle(entries, docs, wikiTitle) {
  const title = String(wikiTitle || '飞书 Wiki').trim();
  const mdParts = ['# ' + title, '', '> 由飞书 Wiki 导出（Chrome 扩展），按目录层级整合。', ''];
  const nav = [];
  const bodyParts = [];
  entries.forEach((e, i) => {
    const doc = docs.get(e.base);
    if (!doc) return;
    const text = demote(stripLeadingTitle(doc.text, e.node.title), e.depth);
    const mdText = fixImages(text, e.base, 'assets').trim();
    mdParts.push('#'.repeat(Math.min(6, e.depth + 1)) + ' ' + e.node.title);
    mdParts.push('');
    if (mdText) mdParts.push(mdText);
    mdParts.push('');
    const id = 'doc-' + i;
    const lvl = Math.min(6, e.depth + 1);
    nav.push({ id, title: e.node.title, depth: e.depth });
    bodyParts.push('<section id="' + id + '" class="doc depth-' + e.depth + '">\n<h' + lvl + ' class="doc-title">' +
      esc(e.node.title) + '</h' + lvl + '>\n' + md().render(fixImages(text, e.base, '../md/assets').replace(/\]\(assets\//g, '](../md/assets/')) + '\n</section>');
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

  const html = '<!DOCTYPE html>\n<html lang="zh-CN"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + esc(title) + '</title><style>' + BUNDLE_CSS + '</style></head><body>' +
    '<div class="layout"><nav class="sidebar"><h1>' + esc(title) + '</h1>' + navHtml + '</nav>' +
    '<main>' + bodyParts.join('\n') + '</main></div></body></html>';

  return { md: mdParts.join('\n'), html };
}
