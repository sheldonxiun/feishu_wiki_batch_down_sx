// 只管理本面板创建的登录窗口；Cookie 仍由 feishu.js 读取并验证，不复制或落盘。
export function createLoginWindow({ detectSession, onAuthenticated, onLog, chromeApi = chrome }) {
  let pending = null;
  let opening = null;
  let timer = 0;
  let checking = false;
  let disposed = false;
  const promptedHosts = new Set();

  function matchesTarget(tab, url) {
    try {
      const current = new URL(tab.pendingUrl || tab.url);
      const target = new URL(url);
      return current.origin === target.origin && current.pathname === target.pathname;
    } catch (_) { return false; }
  }

  async function findOriginalTab(url) {
    // 在创建登录弹窗前捕获目标，不能在成功后把弹窗中的回跳页当作原页面。
    if (!/^\/wiki\//.test(new URL(url).pathname)) return null;
    try {
      const active = await chromeApi.tabs.query({ active: true, currentWindow: true, windowType: 'normal' });
      const current = active.find(tab => matchesTarget(tab, url));
      if (current) return current;
      const tabs = await chromeApi.tabs.query({ windowType: 'normal', url: url + '*' });
      return tabs.find(tab => tab.active && matchesTarget(tab, url)) || tabs.find(tab => matchesTarget(tab, url)) || null;
    } catch (_) { return null; }
  }

  async function finishLogin(attempt) {
    if (attempt.originalTabId != null) {
      try {
        const tab = await chromeApi.tabs.get(attempt.originalTabId);
        if (matchesTarget(tab, attempt.url)) {
          await chromeApi.tabs.reload(tab.id);
          onLog('已刷新原 Wiki 页面');
        }
      } catch (_) {
        onLog('原 Wiki 页面已关闭或无法刷新，请按需手动刷新');
      }
    }
    // 只关闭本次流程创建的窗口；原标签关闭或改址也不另建结果页。
    if (!attempt.closed && attempt.windowId != null) {
      try { await chromeApi.windows.remove(attempt.windowId); }
      catch (_) { onLog('登录已成功，登录窗口未能自动关闭，可手动关闭'); }
    }
  }

  function stopPolling() {
    clearTimeout(timer);
    timer = 0;
  }

  function schedule() {
    stopPolling();
    if (pending && Date.now() - pending.startedAt < 10 * 60 * 1000) {
      timer = setTimeout(() => { void check(); }, 2500);
    } else if (pending) {
      pending = null;
      onLog('登录等待已结束；完成登录后可点「刷新目录」，或点「登录飞书」重试');
    }
  }

  async function check(final = false) {
    if (!pending || checking || disposed) return;
    const attempt = pending;
    checking = true;
    try {
      const session = await detectSession(attempt.parsed, { force: true });
      if (disposed || pending !== attempt) return;
      if (session.loggedIn) {
        pending = null;
        stopPolling();
        promptedHosts.delete(attempt.parsed.host);
        onLog('飞书登录成功，已重新验证会话');
        await finishLogin(attempt);
        await onAuthenticated(session, attempt.url);
      } else if (final) {
        pending = null;
        stopPolling();
        onLog('登录窗口已关闭，尚未确认登录；可点「登录飞书」重新打开');
      }
    } catch (error) {
      if (final && pending === attempt) {
        pending = null;
        stopPolling();
        onLog('登录窗口已关闭，暂无法验证登录状态');
      }
    } finally {
      checking = false;
      if (!disposed && pending === attempt) {
        // 关闭事件可能发生在身份请求期间，完成请求后补做最终校验。
        if (attempt.closed && !final) void check(true);
        else schedule();
      }
    }
  }

  async function open(parsed, manual = false) {
    if (disposed || !parsed || !/(^|\.)feishu\.cn$/i.test(parsed.host)) return;
    let target;
    try { target = new URL(parsed.referer); } catch (_) { return; }
    if (target.protocol !== 'https:' || target.hostname !== parsed.host ||
        (!/^\/wiki\/[A-Za-z0-9]+$/.test(target.pathname) && target.href !== 'https://docs.feishu.cn/drive/')) return;
    if (opening) {
      await opening;
      if (disposed) return;
    }
    if (pending && pending.parsed.host === parsed.host && pending.windowId != null) {
      if (!manual) return;
      try {
        await chromeApi.windows.update(pending.windowId, { focused: true });
        return;
      } catch (_) {
        pending = null;
        stopPolling();
      }
    }
    if (!manual && promptedHosts.has(parsed.host)) return;
    promptedHosts.add(parsed.host);
    const attempt = { parsed, url: target.href, windowId: null, originalTabId: null, startedAt: Date.now(), closed: false };
    stopPolling();
    pending = attempt;
    opening = (async () => {
      try {
        const originalTab = await findOriginalTab(attempt.url);
        if (disposed || pending !== attempt) return;
        attempt.originalTabId = originalTab && originalTab.id;
        // Wiki 的实测 SSO 入口使用云文档 app_id=2；官网 app_id=11 不建立文档会话。
        const loginUrl = new URL('https://accounts.feishu.cn/accounts/page/login');
        loginUrl.search = new URLSearchParams({
          app_id: '2', query_scope: 'all', redirect_uri: attempt.url
        }).toString();
        const win = await chromeApi.windows.create({ url: loginUrl.href, type: 'popup', width: 520, height: 720, focused: true });
        if (!win || win.id == null) throw new Error('未返回登录窗口');
        attempt.windowId = win.id;
        onLog('请在弹出的飞书窗口完成登录；成功后刷新原页面并关闭登录窗口');
        schedule();
      } catch (error) {
        if (pending === attempt) pending = null;
        onLog('打开飞书登录窗口失败，请点「登录飞书」重试：' + error.message);
      } finally {
        opening = null;
      }
    })();
    return opening;
  }

  function onUpdated(id, info, tab) {
    if (pending && tab && tab.windowId === pending.windowId && info.status === 'complete') void check();
  }
  function onRemoved(id) {
    if (pending && id === pending.windowId) {
      pending.closed = true;
      stopPolling();
      void check(true);
    }
  }
  chromeApi.tabs.onUpdated.addListener(onUpdated);
  chromeApi.windows.onRemoved.addListener(onRemoved);

  return {
    open,
    get pending() { return !!pending; },
    authenticated(host) { promptedHosts.delete(host); },
    dispose() {
      disposed = true;
      pending = null;
      stopPolling();
      chromeApi.tabs.onUpdated.removeListener(onUpdated);
      chromeApi.windows.onRemoved.removeListener(onRemoved);
    }
  };
}
