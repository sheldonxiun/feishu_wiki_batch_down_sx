// markdown 图片链接的解析与重写（正确处理路径中的括号与空格）
// 仅在文件名首次写成链接时编码，保留目录分隔符和可读的中文。
function assetUrl(rawPath) {
  return rawPath.replace(/[\s#%&()\[\]?]/g, c =>
    c === '(' ? '%28' : c === ')' ? '%29' : encodeURIComponent(c));
}

// 同时处理普通链接和尖括号包裹的旧路径，保留其他来源的图片。
function rebaseAssets(text, prefix) {
  const target = assetUrl(prefix) + '/';
  return text.replace(/\]\((<?)assets\//g, (_, open) => '](' + open + target);
}

function wrapDest(p) {
  return /[\s()<>]/.test(p) ? '<' + p.replace(/[<>]/g, '') + '>' : p;
}

function mapImageLinks(text, fn) {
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

module.exports = { mapImageLinks, wrapDest, assetUrl, rebaseAssets };
