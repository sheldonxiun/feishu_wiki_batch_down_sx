// 点击工具栏图标时打开控制台页面；已打开则聚焦，避免重复开标签页
const APP = chrome.runtime.getURL('app.html');

async function openApp() {
  const { appTabId } = await chrome.storage.local.get('appTabId');
  if (appTabId) {
    try {
      await chrome.tabs.update(appTabId, { active: true });
      const tab = await chrome.tabs.get(appTabId);
      if (tab.windowId) await chrome.windows.update(tab.windowId, { focused: true });
      return;
    } catch (e) { /* 标签页已关闭，继续新建 */ }
  }
  const tab = await chrome.tabs.create({ url: APP });
  await chrome.storage.local.set({ appTabId: tab.id });
}

chrome.action.onClicked.addListener(openApp);
chrome.runtime.onInstalled.addListener(() => { chrome.storage.local.remove('appTabId'); });
