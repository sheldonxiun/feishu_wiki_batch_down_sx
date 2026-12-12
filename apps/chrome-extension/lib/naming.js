// 目录命名与树扁平化：与 apps/local-tool/feishu-wiki-dl.js 的命名规则保持一致
export function safeName(s) {
  return String(s)
    .replace(/[\\/:*?"<>|\r\n\t]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'untitled';
}

export function flattenTree(tree) {
  const out = [];
  let seq = 0;
  const num = () => String(++seq).padStart(2, '0');
  const walk = (item, depth) => {
    const base = num() + '-' + safeName(item.node.title);
    out.push({ node: item.node, base, hasKids: item.children.length > 0, depth });
    for (const c of item.children) walk(c, depth + 1);
  };
  for (const r of tree) walk(r, 0);
  return out;
}

// 只导出选中的文档时，按选中顺序重新连续编号
export function renumber(entries) {
  return entries.map((e, i) => Object.assign({}, e, {
    base: String(i + 1).padStart(2, '0') + '-' + safeName(e.node.title)
  }));
}

export function buildTree(nodes, childMap, rootList) {
  const byParent = {};
  for (const n of Object.values(nodes)) {
    (byParent[n.parent_wiki_token] = byParent[n.parent_wiki_token] || []).push(n);
  }
  const seen = new Set();
  const build = n => {
    if (!n || seen.has(n.wiki_token)) return null;
    seen.add(n.wiki_token);
    const kids = (childMap[n.wiki_token] || []).map(t => nodes[t]).filter(Boolean);
    const extra = (byParent[n.wiki_token] || []).filter(k => !(childMap[n.wiki_token] || []).includes(k.wiki_token));
    const all = kids.concat(extra).sort((a, b) => (a.sort_id || 0) - (b.sort_id || 0));
    return { node: n, children: all.map(build).filter(Boolean) };
  };
  const roots = (rootList.length
    ? rootList.map(t => nodes[t])
    : Object.values(nodes).filter(n => !nodes[n.parent_wiki_token])).filter(Boolean);
  return roots.map(build).filter(Boolean);
}
