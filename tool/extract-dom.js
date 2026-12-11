const fs = require('fs');
const path = require('path');

// 文档禁止导出时，从渲染后的页面逐屏收集内容（飞书长文档是虚拟列表，只渲染可视区域）
async function extractDoc(ctx, opts) {
  const { url } = opts;
  const page = await ctx.newPage();
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.waitForTimeout(5000);

  const data = await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const root = document.querySelector('.docx-page-block') || document.querySelector('.page-main');
    if (!root) return { md: '', blocks: 0 };
    const FENCE = String.fromCharCode(96).repeat(3);

    const inlineOf = (el, noStyle) => {
      let out = '';
      const walk = (n, bold, italic) => {
        if (n.nodeType === 3) { out += n.nodeValue; return; }
        if (n.nodeType !== 1) return;
        if (n.tagName === 'BR') { out += '\n'; return; }
        const cs = getComputedStyle(n);
        const b = !noStyle && (bold || cs.fontWeight === 'bold' || Number(cs.fontWeight) >= 600);
        const it = !noStyle && (italic || cs.fontStyle === 'italic');
        const save = out;
        out = '';
        for (const c of n.childNodes) walk(c, b, it);
        let txt = out;
        out = save;
        if (!txt) return;
        if (b) txt = '**' + txt + '**';
        if (it) txt = '*' + txt + '*';
        if (n.tagName === 'A' && n.getAttribute('href')) txt = '[' + txt + '](' + n.getAttribute('href') + ')';
        out += txt;
      };
      for (const c of el.childNodes) walk(c, false, false);
      return out.replace(/\u200b/g, '');
    };

    const topBlocks = () => {
      const all = [...root.querySelectorAll('.block')];
      return all.filter(b => {
        let p = b.parentElement;
        while (p && p !== root) { if (p.classList && p.classList.contains('block')) return false; p = p.parentElement; }
        return true;
      });
    };

    const tableMd = tbl => {
      if (!tbl) return '';
      const rows = [...tbl.querySelectorAll('tr')];
      const lines = [];
      rows.forEach((tr, ri) => {
        const cells = [...tr.children].map(td => {
          const z = td.querySelector('[data-zone-container]');
          return (z ? inlineOf(z, true) : td.innerText).replace(/\n+/g, ' ').replace(/\|/g, '\\|').trim();
        });
        lines.push('| ' + cells.join(' | ') + ' |');
        if (ri === 0) lines.push('|' + cells.map(() => ' --- ').join('|') + '|');
      });
      return lines.join('\n');
    };

    const blockMd = b => {
      const cls = b.className || '';
      if (cls.includes('docx-page-block')) return '';
      if (cls.includes('docx-table-block')) return tableMd(b.querySelector('table')) + '\n';
      const img = b.querySelector('img.docx-image') || (cls.includes('docx-image-block') ? b.querySelector('img') : null);
      if (img) {
        const src = img.getAttribute('src') || '';
        return '![Image](__IMG__' + src + '__)\n';
      }
      if (cls.includes('docx-code-block') || b.classList.contains('code-block')) {
        const codeEl = b.querySelector('.code-block-content') || b;
        const langEl = b.querySelector('.code-block-header-btn, .code-block-header');
        const lang = langEl ? langEl.innerText.trim().split('\n')[0] : '';
        return FENCE + lang + '\n' + codeEl.innerText.replace(/\u200b/g, '').replace(/\n+$/, '') + '\n' + FENCE + '\n';
      }
      const zone = b.querySelector('[data-zone-container]') || b;
      if (cls.includes('docx-heading')) {
        const m = cls.match(/docx-heading(\d)-block/);
        const level = m ? Number(m[1]) : 1;
        return '#'.repeat(Math.min(level, 6)) + ' ' + inlineOf(zone, true).trim() + '\n';
      }
      const text = inlineOf(zone, false).trim();
      if (cls.includes('docx-ordered-block')) return '1. ' + text;
      if (cls.includes('docx-bullet-block')) return '- ' + text;
      if (cls.includes('docx-quote-block')) return '> ' + text + '\n';
      if (cls.includes('docx-divider-block')) return '---\n';
      if (!text) return '';
      return text + '\n';
    };

    const map = {};
    const collect = () => {
      for (const b of topBlocks()) {
        const id = b.getAttribute('data-block-id') || b.getAttribute('data-record-id');
        if (!id) continue;
        if (!(id in map)) map[id] = blockMd(b);
      }
    };
    collect();

    const sc = [...document.querySelectorAll('*')].find(e => {
      const cs = getComputedStyle(e);
      return (cs.overflowY === 'auto' || cs.overflowY === 'scroll') && e.scrollHeight > e.clientHeight + 100 && e.clientHeight > 300;
    });
    if (sc) {
      const step = Math.max(200, Math.floor(sc.clientHeight * 0.7));
      for (let y = 0; y <= sc.scrollHeight + step; y += step) {
        sc.scrollTop = y;
        await sleep(220);
        collect();
      }
      sc.scrollTop = 0;
      await sleep(300);
      collect();
    }

    const keys = Object.keys(map).sort((a, b) => {
      const na = Number(String(a).replace(/\D/g, ''));
      const nb = Number(String(b).replace(/\D/g, ''));
      if (!isNaN(na) && !isNaN(nb) && na !== nb) return na - nb;
      return String(a).localeCompare(String(b));
    });
    const md = keys.map(k => map[k]).filter(Boolean).join('\n').replace(/\n{3,}/g, '\n\n');
    const srcs = [...new Set([...md.matchAll(/__IMG__(.+?)__/g)].map(m => m[1]))];
    const images = {};
    for (const src of srcs) {
      try {
        const r = await fetch(src);
        const blob = await r.blob();
        images[src] = await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(blob); });
      } catch (e) { /* 忽略 */ }
    }
    return { md, blocks: keys.length, images };
  });

  return { page, data };
}

module.exports = { extractDoc };