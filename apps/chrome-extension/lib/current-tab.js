// 识别当前浏览的飞书 Wiki 链接：控制台在独立小窗口里，需回到最近的普通窗口取标签页
const WIKI_RE = /^https:\/\/[^\s/]+\.feishu\.cn\/wiki\/[A-Za-z0-9]+/i;

export function normalizeWikiUrl(raw) {
  const m = String(raw || '').match(WIKI_RE);
  return m ? m[0] : '';
}

export async function findCurrentWikiUrl() {
  // 侧边栏挂在当前窗口上，优先取该窗口的激活标签
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const hit = tab && normalizeWikiUrl(tab.url);
    if (hit) return hit;
  } catch (e) { /* 回退到全局查找 */ }

  // 再按最近聚焦的普通窗口取当前标签
  try {
    const win = await chrome.windows.getLastFocused({ populate: true, windowTypes: ['normal'] });
    const tab = (win.tabs || []).find(t => t.active);
    const hit = tab && normalizeWikiUrl(tab.url);
    if (hit) return hit;
  } catch (e) { /* 没有普通窗口时继续兜底 */ }

  // 兜底：任意普通窗口里的飞书 wiki 标签，优先当前激活的
  const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
  const tabs = wins.flatMap(w => w.tabs || []).filter(t => normalizeWikiUrl(t.url));
  const pick = tabs.find(t => t.active) || tabs[0];
  return pick ? normalizeWikiUrl(pick.url) : '';
}