// 工具栏图标打开 Chrome 侧边栏：应用与当前网页同窗口常驻，不弹小窗口、不新开标签页
function enableActionClick() {
  // setPanelBehavior 返回 Promise，失败时吞掉异常，避免 SW 报未处理拒绝
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
}

enableActionClick();

chrome.runtime.onInstalled.addListener(() => {
  // 安装或升级后重新声明点击图标即打开侧边栏
  enableActionClick();
});
