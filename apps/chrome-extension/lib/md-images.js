// markdown 图片链接解析：正确处理路径中的括号与空格（与 apps/local-tool/lib/md-images.js 一致）
export function wrapDest(p) {
  return /[\s()<>]/.test(p) ? '<' + p.replace(/[<>]/g, '') + '>' : p;
}

export function mapImageLinks(text, fn) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    const start = text.indexOf('![', i);
    if (start === -1) { out += text.slice(i); break; }
    const closeBracket = text.indexOf(']', start + 2);
    if (closeBracket === -1 || text[closeBracket + 1] !== '(') {
      out += text.slice(i, start + 2);
      i = start + 2;
      continue;
    }
    const alt = text.slice(start + 2, closeBracket);
    let j = closeBracket + 2;
    let dest = '';
    if (text[j] === '<') {
      const end = text.indexOf('>', j);
      if (end === -1) { out += text.slice(i); break; }
      dest = text.slice(j + 1, end);
      const rp = text.indexOf(')', end);
      out += text.slice(i, start) + '![' + alt + '](' + wrapDest(fn(alt, dest)) + ')';
      i = (rp === -1 ? end : rp) + 1;
      continue;
    }
    let depth = 1;
    while (j < text.length) {
      const c = text[j];
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) break; }
      dest += c;
      j++;
    }
    out += text.slice(i, start) + '![' + alt + '](' + wrapDest(fn(alt, dest.trim())) + ')';
    i = j + 1;
  }
  return out;
}
