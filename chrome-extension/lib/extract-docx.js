// 无导出权限文档的接口级提取：直接读取飞书文档块接口，不打开页面、不做 DOM 渲染
// 接口：GET /space/api/docx/pages/client_vars?id=<obj_token>&mode=7&limit=239[&cursor=...]
// 返回 { md, blocks, pages, images, files }

const API_PATH = '/space/api/docx/pages/client_vars';
const PAGE_LIMIT = 239;
const MAX_PAGES = 200;

const isFn = v => typeof v === 'function';

// 解析 initialAttributedTexts：text 与 attribs 按相同 key 升序拼接
// attribs 语法：*<n> 本轮带上属性 n；+<base36> 后接这么多字符使用当前属性集合；
// |a 之类的记号不消耗字符。实测每轮都会重新列出完整属性，故每遇到 + 就重置集合。
function decodeText(textObj) {
  const t = textObj || {};
  const ia = t.initialAttributedTexts || {};
  const texts = ia.text || {};
  const attribs = ia.attribs || {};
  const keys = [...new Set([...Object.keys(texts), ...Object.keys(attribs)])]
    .sort((a, b) => Number(a) - Number(b));
  const raw = keys.map(k => texts[k] || '').join('');
  const codes = keys.map(k => attribs[k] || '').join('');

  const runs = [];
  let set = [];
  let pos = 0;
  const pushRun = n => {
    if (!(n > 0)) return;
    const seg = raw.slice(pos, pos + n);
    if (!seg) return;
    const key = set.slice().sort((a, b) => a - b).join(',');
    const last = runs[runs.length - 1];
    if (last && last.key === key) last.text += seg;
    else runs.push({ key, text: seg, set: set.slice() });
    pos += seg.length;
  };

  for (let i = 0; i < codes.length;) {
    const ch = codes[i];
    if (ch === '*') {
      let j = i + 1;
      while (j < codes.length && /[0-9]/.test(codes[j])) j++;
      const n = Number(codes.slice(i + 1, j));
      if (Number.isFinite(n)) set.push(n);
      i = j;
    } else if (ch === '+') {
      let j = i + 1;
      while (j < codes.length && /[0-9a-z]/.test(codes[j])) j++;
      const n = parseInt(codes.slice(i + 1, j), 36);
      pushRun(Number.isFinite(n) ? n : 0);
      set = [];
      i = j;
    } else {
      i += ch === '|' ? 2 : 1;
    }
  }
  if (pos < raw.length) pushRun(raw.length - pos);
  return { raw, runs };
}

function decodeLink(v) {
  try {
    return decodeURIComponent(String(v || ''));
  } catch (e) {
    return String(v || '');
  }
}

function styleOf(set, numToAttrib) {
  const st = { bold: false, italic: false, strike: false, code: false, link: '' };
  for (const n of set) {
    const pair = numToAttrib[n] || numToAttrib[String(n)];
    if (!pair) continue;
    const k = pair[0];
    const v = pair[1];
    if (k === 'bold' && v === 'true') st.bold = true;
    else if (k === 'italic' && v === 'true') st.italic = true;
    else if (k === 'strikethrough' && v === 'true') st.strike = true;
    else if (k === 'inlineCode' && v === 'true') st.code = true;
    else if (k === 'link' && v) st.link = decodeLink(v);
  }
  return st;
}

const styleKey = st => st.code ? 'code'
  : (st.bold ? 'b' : '') + (st.italic ? 'i' : '') + (st.strike ? 's' : '') + '|' + st.link;

function wrapRun(text, st) {
  if (!text) return '';
  if (st.code) return '`' + text + '`';
  let s = text;
  if (st.strike) s = '~~' + s + '~~';
  if (st.italic) s = '*' + s + '*';
  if (st.bold) s = '**' + s + '**';
  if (st.link) s = '[' + s + '](' + st.link + ')';
  return s;
}

// 行内文本：先按有效样式合并相邻片段，避免 **a****b** 这类碎标记
function inlineText(textObj) {
  const { runs } = decodeText(textObj);
  const pool = (textObj && textObj.apool) || {};
  const numToAttrib = pool.numToAttrib || {};
  const merged = [];
  for (const run of runs) {
    const st = styleOf(run.set, numToAttrib);
    const key = styleKey(st);
    const last = merged[merged.length - 1];
    if (last && last.key === key) last.text += run.text;
    else merged.push({ key, text: run.text, st });
  }
  return merged.map(m => wrapRun(m.text, m.st)).join('');
}

function plainText(textObj) {
  return decodeText(textObj).runs.map(r => r.text).join('');
}

export async function extractDocContent(session, node, opts) {
  const log = opts && isFn(opts.onLog) ? opts.onLog : null;
  const host = session && session.host;
  const objToken = node && node.obj_token;
  if (!host) throw new Error('缺少 host');
  if (!objToken) throw new Error('缺少 obj_token');
  const referer = (session && session.referer) ||
    'https://' + host + '/wiki/' + ((node && node.wiki_token) || '');

  const all = {};
  const seq = [];
  let cursor = '';
  let pages = 0;
  let hasMore = true;

  while (hasMore) {
    if (pages >= MAX_PAGES) throw new Error('内容接口分页过多，已中止');
    const url = 'https://' + host + API_PATH +
      '?id=' + encodeURIComponent(objToken) +
      '&mode=7&limit=' + PAGE_LIMIT +
      (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
    pages++;
    let j = null;
    try {
      const r = await fetch(url, { credentials: 'include', headers: { referer } });
      if (!r.ok) throw new Error('内容接口 HTTP ' + r.status);
      j = await r.json();
    } catch (e) {
      if (e && /^内容接口 HTTP /.test(e.message || '')) throw e;
      throw new Error('内容接口请求失败: ' + (e && e.message ? e.message : '未知错误'));
    }
    if (!j || j.code !== 0) {
      const msg = j ? (j.msg || j.message || 'code ' + j.code) : '响应为空';
      throw new Error('内容接口失败: ' + msg);
    }
    const data = j.data || {};
    const map = data.block_map || {};
    Object.assign(all, map);
    for (const id of data.block_sequence || []) {
      if (seq.indexOf(id) < 0) seq.push(id);
    }
    hasMore = !!data.has_more;
    cursor = data.cursor || '';
    if (log) log('内容接口第 ' + pages + ' 页：' + Object.keys(map).length + ' 块' + (hasMore ? '，继续分页' : ''));
    if (hasMore && !cursor) break;
  }

  const merged = Object.keys(all).length;
  if (!merged) throw new Error('内容接口未返回任何块');

  const images = [];
  const files = [];

  const indentOf = depth => '  '.repeat(depth);

  const renderChildren = (ids, depth) => {
    const out = [];
    for (const id of ids || []) {
      const part = renderBlock(all[id], depth);
      if (!part || !part.length) continue;
      if (out.length && out[out.length - 1] !== '') out.push('');
      out.push(...part);
    }
    return out;
  };

  const cellText = id => {
    const blk = all[id];
    if (!blk) return '';
    const kids = (blk.data && blk.data.children) || [];
    return kids.map(k => {
      const b = all[k];
      return b ? plainText((b.data || {}).text).replace(/\s*\n\s*/g, ' ').trim() : '';
    }).filter(Boolean).join('<br>');
  };

  const tableLines = (d, depth) => {
    const kids = d.children || [];
    const prop = d.property || {};
    const cols = (Array.isArray(d.columns) && d.columns.length) || prop.column_size || d.column_size || 0;
    if (!(cols > 0) || kids.length % cols !== 0) return renderChildren(kids, depth);
    const rows = [];
    for (let i = 0; i < kids.length; i += cols) {
      const cells = kids.slice(i, i + cols).map(id => {
        const raw = cellText(id).replace(/\|/g, '\\|').trim();
        return raw || ' ';
      });
      rows.push(cells);
    }
    const lines = ['| ' + rows[0].join(' | ') + ' |'];
    lines.push('|' + rows[0].map(() => ' --- ').join('|') + '|');
    for (let i = 1; i < rows.length; i++) lines.push('| ' + rows[i].join(' | ') + ' |');
    return lines;
  };

  const renderBlock = (blk, depth) => {
    if (!blk || !blk.data) return [];
    const d = blk.data;
    const type = d.type || '';
    const kids = d.children || [];
    const pad = indentOf(depth);

    if (type === 'page') return renderChildren(kids, depth);

    if (type === 'text') {
      const s = inlineText(d.text);
      if (!s.trim()) return [];
      return s.split('\n').map(line => pad + line.replace(/\s+$/, ''));
    }
    if (/^heading[1-9]$/.test(type)) {
      const s = inlineText(d.text).trim();
      if (!s) return [];
      return [pad + '#'.repeat(Number(type.slice(7))) + ' ' + s];
    }
    if (type === 'bullet' || type === 'ordered' || type === 'todo') {
      const s = inlineText(d.text);
      if (!s.trim()) return [];
      let prefix = '- ';
      if (type === 'ordered') prefix = '1. ';
      else if (type === 'todo') prefix = d.done ? '- [x] ' : '- [ ] ';
      const lines = [pad + prefix + s.replace(/\s+$/, '')];
      lines.push(...renderChildren(kids, depth + 1));
      return lines;
    }
    if (type === 'code') {
      const lang = String(d.language || '').toLowerCase();
      const body = plainText(d.text).replace(/\u200b/g, '').replace(/\n+$/, '');
      const fence = '```';
      return [pad + fence + lang, ...body.split('\n').map(line => pad + line), pad + fence];
    }
    if (type === 'quote') {
      const s = inlineText(d.text);
      const lines = s.trim() ? s.split('\n').map(line => pad + '> ' + line) : [];
      lines.push(...renderChildren(kids, depth));
      return lines;
    }
    if (type === 'divider') return [pad + '---'];
    if (type === 'image') {
      const img = d.image || {};
      const caption = plainText((img.caption || {}).text).replace(/\s+/g, ' ').trim();
      const idx = images.length;
      const token = img.token || '';
      images.push({
        placeholder: '__IMG' + idx + '__',
        token,
        blockId: blk.id || '',
        name: img.name || '',
        mime: img.mimeType || img.mime_type || '',
        size: Number(img.size) || 0,
        caption
      });
      return [pad + '![' + (caption || 'Image') + '](__IMG' + idx + '__)'];
    }
    if (type === 'file') {
      const f = d.file || {};
      const idx = files.length;
      files.push({
        placeholder: '__FILE' + idx + '__',
        token: f.token || '',
        blockId: blk.id || '',
        name: f.name || '',
        size: Number(f.size) || 0,
        mime: f.mimeType || f.mime_type || ''
      });
      return [pad + '[' + (f.name || '附件') + '](__FILE' + idx + '__)'];
    }
    if (type === 'callout') return renderChildren(kids, depth);
    if (type === 'table') return kids.length ? tableLines(d, depth) : [];
    if (type === 'table_cell' || type === 'grid' || type === 'column') return renderChildren(kids, depth);
    return kids.length ? renderChildren(kids, depth) : [];
  };

  const page = Object.values(all).find(b => b && b.data && b.data.type === 'page');
  let body = [];
  if (page && (page.data.children || []).length) {
    body = renderChildren(page.data.children, 0);
  } else {
    const top = seq.filter(id => {
      const b = all[id];
      if (!b || !b.data) return false;
      const p = b.data.parent_id;
      return !p || !all[p];
    });
    body = renderChildren(top.length ? top : Object.keys(all), 0);
  }

  const title = String((node && node.title) || '').trim() || '未命名文档';
  const lines = ['# ' + title];
  if (body.length) {
    lines.push('', ...body);
  }
  const tidy = [];
  for (const line of lines) {
    const s = String(line).replace(/\s+$/, '');
    if (!s && (!tidy.length || !tidy[tidy.length - 1])) continue;
    tidy.push(s);
  }
  while (tidy.length && !tidy[tidy.length - 1]) tidy.pop();

  return {
    md: tidy.join('\n') + '\n',
    blocks: merged,
    pages,
    images,
    files
  };
}
