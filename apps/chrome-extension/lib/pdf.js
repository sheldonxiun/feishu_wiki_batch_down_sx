// 无原生导出时，在插件内把已读取的正文绘制为分页图像 PDF；不请求外部资源。
const WIDTH = 1240;
const HEIGHT = 1754;
const MARGIN = 80;
const BOTTOM = HEIGHT - MARGIN;
const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';

function abortIfNeeded(shouldStop) {
  if (shouldStop && shouldStop()) {
    const error = new Error('PDF 生成已停止');
    error.name = 'AbortError';
    throw error;
  }
}

function imageSource(src, base, dataMap) {
  if (/^data:image\//i.test(src)) return src;
  let decodedSrc = String(src || '');
  try { decodedSrc = decodeURIComponent(decodedSrc); } catch (_) { /* 保留原路径 */ }
  let name = String(src || '').split('/').pop().split(/[?#]/)[0];
  try { name = decodeURIComponent(name); } catch (_) { /* 保留原名 */ }
  // 合并文档必须优先按完整路径匹配，防止不同分篇的同名图片串用。
  const value = dataMap && (dataMap.get(src) || dataMap.get(decodedSrc) || dataMap.get(base + '/' + name));
  if (!value || !/^data:image\//i.test(value)) throw new Error('PDF 图片缺少本地数据：' + (name || '未命名图片'));
  return value;
}

async function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const timer = setTimeout(() => { img.src = ''; reject(new Error('PDF 图片解码超时')); }, 15000);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = () => { clearTimeout(timer); reject(new Error('PDF 图片解码失败')); };
    img.src = src;
  });
}

// stream 长度和 xref 偏移均按实际字节计数，避免 JPEG 二进制破坏 PDF。
function buildPdf(pages) {
  const encoder = new TextEncoder();
  const parts = [];
  const offsets = [0];
  let length = 0;
  const append = value => {
    const bytes = typeof value === 'string' ? encoder.encode(value) : value;
    parts.push(bytes);
    length += bytes.byteLength;
  };
  const object = (id, body) => { offsets[id] = length; append(id + ' 0 obj\n'); append(body); append('\nendobj\n'); };
  append('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, '<< /Type /Pages /Count ' + pages.length + ' /Kids [' + pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ') + '] >>');
  pages.forEach((bytes, i) => {
    const page = 3 + i * 3, image = page + 1, content = page + 2;
    object(page, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources << /XObject << /Im0 ' + image + ' 0 R >> >> /Contents ' + content + ' 0 R >>');
    offsets[image] = length;
    append(image + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + WIDTH + ' /Height ' + HEIGHT + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + bytes.byteLength + ' >>\nstream\n');
    append(bytes);
    append('\nendstream\nendobj\n');
    const commands = 'q\n595.28 0 0 841.89 0 0 cm\n/Im0 Do\nQ\n';
    object(content, '<< /Length ' + encoder.encode(commands).length + ' >>\nstream\n' + commands + 'endstream');
  });
  const xref = length;
  append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n');
  for (let i = 1; i < offsets.length; i++) append(String(offsets[i]).padStart(10, '0') + ' 00000 n \n');
  append('trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Blob(parts, { type: 'application/pdf' });
}

export async function renderPdf(title, mdText, base, dataMap, { shouldStop } = {}) {
  abortIfNeeded(shouldStop);
  if (!String(mdText || '').trim()) throw new Error('PDF 正文为空，无法生成');
  if (!window.markdownit) throw new Error('PDF 排版器未加载');
  const markdown = window.markdownit({ html: true, breaks: false, linkify: true });
  const tokens = markdown.parse(String(mdText), {});
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器无法创建 PDF 画布');
  const pages = [];
  let y = MARGIN, drawn = false, contentCount = 0;
  const reset = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, WIDTH, HEIGHT); y = MARGIN; drawn = false; };
  reset();
  async function finishPage() {
    abortIfNeeded(shouldStop);
    if (!drawn) return;
    ctx.font = '18px ' + FONT;
    ctx.fillStyle = '#888';
    ctx.textAlign = 'center';
    ctx.fillText(String(pages.length + 1), WIDTH / 2, HEIGHT - 38);
    ctx.textAlign = 'left';
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.93));
    if (!blob) throw new Error('PDF 页面编码失败');
    pages.push(new Uint8Array(await blob.arrayBuffer()));
    if (pages.length >= 2000) throw new Error('PDF 超过 2000 页，请分批导出');
    abortIfNeeded(shouldStop);
    reset();
  }
  async function room(height) {
    abortIfNeeded(shouldStop);
    if (y + height > BOTTOM && drawn) await finishPage();
  }
  const font = style => (style.italic ? 'italic ' : '') + (style.bold ? 'bold ' : '') + style.size + 'px ' + (style.code ? 'Consolas, monospace' : FONT);
  const normal = { size: 25, color: '#20252b' };
  function wrap(text, width, style) {
    ctx.font = font(style);
    const lines = [];
    let line = '';
    for (const char of Array.from(String(text))) {
      if (char === '\n') { lines.push(line); line = ''; continue; }
      if (line && ctx.measureText(line + char).width > width) { lines.push(line); line = char; }
      else line += char;
    }
    if (line || !lines.length) lines.push(line);
    return lines;
  }
  async function plain(text, style = normal, indent = 0, background = '') {
    const height = Math.ceil(style.size * 1.6);
    for (const line of wrap(text, WIDTH - MARGIN * 2 - indent, style)) {
      await room(height);
      if (background) { ctx.fillStyle = background; ctx.fillRect(MARGIN + indent - 8, y - 3, WIDTH - MARGIN * 2 - indent + 16, height); }
      ctx.font = font(style); ctx.fillStyle = style.color || '#20252b';
      ctx.textBaseline = 'top'; ctx.fillText(line, MARGIN + indent, y);
      y += height; drawn = true; if (line.trim()) contentCount++;
    }
  }
  async function picture(src, alt, indent) {
    abortIfNeeded(shouldStop);
    const image = await loadImage(imageSource(src, base, dataMap));
    abortIfNeeded(shouldStop);
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('PDF 图片尺寸无效');
    const scale = Math.min(1, (WIDTH - MARGIN * 2 - indent) / image.naturalWidth, (BOTTOM - MARGIN - 30) / image.naturalHeight);
    const width = image.naturalWidth * scale, height = image.naturalHeight * scale;
    await room(height + 16);
    ctx.drawImage(image, MARGIN + indent, y, width, height);
    y += height + 16; drawn = true; contentCount++;
  }
  async function rawHtml(html, style, indent) {
    // template 内容保持惰性，既不执行脚本，也不下载片段中的外部资源。
    const template = document.createElement('template');
    template.innerHTML = html;
    template.content.querySelectorAll('script,style,iframe,object,embed').forEach(node => node.remove());
    const walk = async node => {
      if (node.nodeType === 3) { if (node.textContent.trim()) await plain(node.textContent, style, indent); return; }
      if (node.nodeType !== 1) return;
      if (node.tagName === 'IMG') { await picture(node.getAttribute('src') || '', node.getAttribute('alt') || '', indent); return; }
      if (node.tagName === 'BR') { y += style.size; return; }
      for (const child of node.childNodes) await walk(child);
    };
    for (const child of template.content.childNodes) await walk(child);
  }
  async function inline(children, style, indent) {
    let x = MARGIN + indent;
    let active = { ...style };
    const height = Math.ceil(style.size * 1.6);
    let lineStarted = false;
    async function newline() { if (lineStarted) y += height; x = MARGIN + indent; lineStarted = false; }
    for (const token of children || []) {
      abortIfNeeded(shouldStop);
      if (token.type === 'strong_open') { active.bold = true; continue; }
      if (token.type === 'strong_close') { active.bold = !!style.bold; continue; }
      if (token.type === 'em_open') { active.italic = true; continue; }
      if (token.type === 'em_close') { active.italic = false; continue; }
      if (token.type === 'image') { await newline(); await picture(token.attrGet('src'), token.content, indent); continue; }
      if (token.type === 'hardbreak' || token.type === 'softbreak') { await newline(); continue; }
      if (token.type === 'html_inline') { await newline(); await rawHtml(token.content, active, indent); continue; }
      if (token.type !== 'text' && token.type !== 'code_inline') continue;
      const runStyle = { ...active, code: token.type === 'code_inline' };
      for (const char of Array.from(token.content)) {
        await room(height);
        ctx.font = font(runStyle);
        const width = ctx.measureText(char).width;
        if (x + width > WIDTH - MARGIN && lineStarted) { await newline(); await room(height); }
        ctx.font = font(runStyle);
        ctx.fillStyle = runStyle.color || '#20252b'; ctx.textBaseline = 'top';
        ctx.fillText(char, x, y); x += width; lineStarted = true; drawn = true;
        if (char.trim()) contentCount++;
      }
    }
    await newline();
  }
  async function table(rows, indent) {
    const cols = Math.max(...rows.map(row => row.length), 1);
    const width = (WIDTH - MARGIN * 2 - indent) / cols;
    const style = { size: Math.max(16, Math.min(23, width / 5)), color: '#20252b' };
    const lineHeight = Math.ceil(style.size * 1.5), padding = 9;
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const lines = rows[rowIndex].map(cell => wrap(cell, width - padding * 2, { ...style, bold: rowIndex === 0 }));
      const count = Math.max(...lines.map(cell => cell.length), 1);
      // 极高表格行按文字行分段，不创建超高画布或丢弃页面底部内容。
      for (let from = 0; from < count;) {
        await room(lineHeight + padding * 2);
        const take = Math.min(count - from, Math.max(1, Math.floor((BOTTOM - y - padding * 2) / lineHeight)));
        const height = take * lineHeight + padding * 2;
        for (let col = 0; col < cols; col++) {
          const left = MARGIN + indent + col * width;
          ctx.fillStyle = rowIndex === 0 ? '#eef0f3' : '#fff'; ctx.fillRect(left, y, width, height);
          ctx.strokeStyle = '#c8ced4'; ctx.lineWidth = 1; ctx.strokeRect(left, y, width, height);
          ctx.fillStyle = '#20252b'; ctx.font = font({ ...style, bold: rowIndex === 0 }); ctx.textBaseline = 'top';
          (lines[col] || []).slice(from, from + take).forEach((line, index) => ctx.fillText(line, left + padding, y + padding + index * lineHeight));
        }
        drawn = true; contentCount++; y += height; from += take;
        if (from < count) await finishPage();
      }
    }
    y += 16;
  }
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
    const plainTitle = String(title || '').trim();
    if (plainTitle) { await plain(plainTitle, { size: 36, bold: true }); y += 18; }
    contentCount = 0; // 标题不能掩盖正文全部不可绘制的情况。
    let style = normal, indent = 0;
    const lists = [];
    for (let i = 0; i < tokens.length; i++) {
      abortIfNeeded(shouldStop);
      const token = tokens[i];
      if (token.type === 'heading_open') { style = { size: Math.max(26, 40 - Number(token.tag.slice(1)) * 3), bold: true }; y += 12; }
      else if (token.type === 'heading_close') { style = normal; y += 12; }
      else if (token.type === 'paragraph_close') y += 10;
      else if (token.type === 'bullet_list_open' || token.type === 'ordered_list_open') { lists.push({ ordered: token.type === 'ordered_list_open', next: Number(token.attrGet('start') || 1) }); indent += 30; }
      else if (token.type === 'bullet_list_close' || token.type === 'ordered_list_close') { lists.pop(); indent = Math.max(0, indent - 30); }
      else if (token.type === 'list_item_open') {
        const list = lists[lists.length - 1]; await room(40);
        ctx.font = font(normal); ctx.fillStyle = '#20252b'; ctx.textBaseline = 'top';
        ctx.fillText(list && list.ordered ? String(list.next++) + '.' : '•', MARGIN + indent - 28, y); drawn = true;
      } else if (token.type === 'blockquote_open') indent += 24;
      else if (token.type === 'blockquote_close') indent = Math.max(0, indent - 24);
      else if (token.type === 'inline') await inline(token.children, style, indent);
      else if (token.type === 'fence' || token.type === 'code_block') { await plain(token.content.replace(/\n$/, ''), { size: 21, code: true }, indent, '#f1f3f5'); y += 14; }
      else if (token.type === 'hr') { await room(30); ctx.strokeStyle = '#c8ced4'; ctx.beginPath(); ctx.moveTo(MARGIN, y + 10); ctx.lineTo(WIDTH - MARGIN, y + 10); ctx.stroke(); y += 30; drawn = true; }
      else if (token.type === 'html_block') await rawHtml(token.content, style, indent);
      else if (token.type === 'table_open') {
        const rows = []; let row = null;
        while (++i < tokens.length && tokens[i].type !== 'table_close') {
          const cellToken = tokens[i];
          if (cellToken.type === 'tr_open') { row = []; rows.push(row); }
          else if (cellToken.type === 'inline' && row) row.push((cellToken.children || []).filter(child => child.type === 'text' || child.type === 'code_inline' || child.type === 'softbreak' || child.type === 'hardbreak').map(child => /break$/.test(child.type) ? '\n' : child.content).join(''));
        }
        await table(rows, indent);
      }
    }
    if (!contentCount) throw new Error('PDF 没有可绘制的正文');
    await finishPage();
    abortIfNeeded(shouldStop);
    return buildPdf(pages);
  } finally {
    // 释放画布的像素缓冲；PDF Blob 只保留压缩后的 JPEG 页。
    canvas.width = 0; canvas.height = 0;
  }
}
