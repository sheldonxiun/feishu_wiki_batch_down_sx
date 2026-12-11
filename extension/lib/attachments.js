// 附件提取与占位替换：飞书 md 里附件只剩 \[文件名\]，需要从文档页 SSR 数据补 token
const B = String.fromCharCode(92);

function parseName(chunk) {
  const at = chunk.indexOf('"name":"');
  if (at === -1) return '';
  let i = at + 8;
  let out = '';
  while (i < chunk.length) {
    const c = chunk[i];
    if (c === '"') break;
    if (c === B && i + 1 < chunk.length) { out += chunk[i + 1]; i += 2; continue; }
    out += c;
    i++;
  }
  return out;
}

export function extractFiles(html) {
  const out = [];
  const marker = '"file":{"token":"';
  let i = 0;
  while ((i = html.indexOf(marker, i)) !== -1) {
    const chunk = html.slice(i + marker.length, i + marker.length + 600);
    const q = chunk.indexOf('"');
    const token = q === -1 ? '' : chunk.slice(0, q);
    const mime = (/"mimeType":"([^"]*)"/.exec(chunk) || [])[1] || '';
    const size = Number((/"size":(\d+)/.exec(chunk) || [])[1] || 0);
    const name = parseName(chunk);
    if (token && name && !/^image\//i.test(mime)) out.push({ token, mime, size, name });
    i += marker.length;
  }
  return out;
}

function unescapeMd(s) {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === B && i + 1 < s.length) { out += s[i + 1]; i++; }
    else out += s[i];
  }
  return out;
}

export function replacePlaceholders(md, links) {
  const open = B + '[';
  const close = B + ']';
  let out = '';
  let i = 0;
  while (true) {
    const s = md.indexOf(open, i);
    if (s === -1) { out += md.slice(i); break; }
    const e = md.indexOf(close, s + open.length);
    if (e === -1) { out += md.slice(i); break; }
    const inner = md.slice(s + open.length, e);
    const plain = unescapeMd(inner);
    const hit = links.get(plain);
    out += md.slice(i, s) + (hit ? '[' + plain + '](' + hit + ')' : md.slice(s, e + close.length));
    i = e + close.length;
  }
  return out;
}
