# Agent Note: 扩展改小窗口打开，无导出权限走页面提取

Status: implemented

> 本笔记的入口（小窗口）与无权限兜底（临时窗口 DOM 提取）均已由 [扩展改为侧边栏常驻，无导出权限走 client_vars 接口](2026-12-12-extension-side-panel-and-client-vars.md) 取代；此处保留历史取舍与验证记录。

## Problem

三件事挤在同一次改动里，都是「扩展用起来别扭」：

1. 点击图标用 `chrome.tabs.create` 打开控制台，占一个标签页，与工具面板的定位不符；用户要求不新开标签页、限制成小窗口。
2. 每次都要回到文档页复制地址栏链接再粘贴，链接就在当前标签页上，却没有被识别。
3. 飞书对禁止导出的文档，`/space/api/export/create/` 返回 `code 1002`，扩展直接判该篇失败（用户看到的就是「没有导出权限」）。CLI 有 Playwright 打开文档页提取内容的兜底，扩展没有，同一知识库在两边结果不一致。

## Decision

- **小窗口**：`background.js` 改用 `chrome.windows.create({ url: app.html, type: 'popup', width: 520, height: 760 })`，窗口 id 存 `storage.local.appWindowId`；已存在则 `windows.get` 校验后聚焦，`windows.onRemoved` 清理记录，`onInstalled` 顺手清掉旧的 `appTabId`。`app.css` 在 560px 以下收紧头部与内边距。
- **当前页识别**：新增 `lib/current-tab.js`。控制台本身在小窗口里，`getLastFocused` 会拿到自己，所以显式传 `windowTypes: ['normal']` 取最近聚焦的普通窗口的当前标签；取不到再遍历所有普通窗口，优先激活中的飞书 wiki 标签。`app.js` 打开时静默填入，输入框右侧「当前页」按钮可重试。
- **无权限兜底**：`feishu.js` 的 1002 改为抛带 `denied = true` 的 Error。新增 `lib/extract-page.js`：临时开一个 1280×900、`focused: true` 的文档窗口，等 `tab.status === 'complete'`，再用 `chrome.scripting.executeScript` 注入自包含函数（移植 `tool/lib/extract-dom.js`）逐屏滚动、按 `data-block-id` 收集块，图片另行注入 `fetch → FileReader` 取 dataURL，`finally` 关闭窗口。
- **接线**：`handleEntry` 在 denied 时用提取结果当正文，图片写入 `md/assets/<base>/`、占位换成相对路径，并组装 `extraDataMap`（key 为 `<base>/<文件名>`）供分篇 html 内嵌；PDF 在已有正文时只跳过并计数，不再整篇失败。
- **权限**：`manifest.json` 增加 `scripting`（注入提取脚本）；仍不申请 `tabs`、`downloads`、`debugger`。

关键约束：临时窗口必须真实渲染并拿到焦点。被遮挡或最小化的窗口 Chrome 会暂停渲染，飞书长文档是虚拟列表，只返回首屏，提取结果会缺正文；这也是没有走「无感后台窗口」的原因。

## Alternatives considered

- **`action.default_popup` 作为控制台** — 交互最轻、天生小窗，但弹层失焦即销毁，导出会在中途被杀，目录授权也随页面销毁失效，和长任务冲突（架构笔记里否决过，本次仍不采用）。
- **临时窗口用 `focused: false` 或最小化** — 不抢焦点，但被遮挡/最小化的窗口不渲染，虚拟列表取不到滚出首屏的内容，等于白提取。
- **兜底改走 SSR 数据** — 拉文档页 HTML，解析块 JSON 转 md，无需开窗也更快；但飞书 docx 块结构复杂且随版本变化，现有 DOM 提取路径已在 CLI 真实文档上验证过，复用成本最低。
- **在控制台小窗口里新开文档标签** — 省一个窗口，但 popup 窗口没有标签栏，用户无法切回控制台，提取期间界面被顶掉。
- **把导出请求改在文档页上下文执行** — 与 [扩展用 DNR 注入 Referer 才能调导出接口](../bug-fix/2026-12-12-extension-referer-via-dnr.md) 里否决的方案相同：需要为每篇文档开页面，成本远高于一条 DNR 规则；本笔记只在拿不到导出文件时开页面读 DOM，不改变接口调用路径。

## Consequences

- **收益**：点图标不再占标签页；链接零粘贴；无导出权限的文档也能产出 md/html（含图片），PDF 跳过并在收尾日志汇总篇数。
- **代价**：多一项 `scripting` 权限；每篇无权限文档会短暂弹出并抢一次焦点的文档窗口，批量场景的体验与限流需要实测；popup 小窗口关闭即结束导出，与之前标签页一致。
- **上限**：图片 dataURL 取不到时整段图片语法会被删掉（不留空 `![Image]()`）；只勾 PDF 且文档无权限时仍整篇失败，因为没有可替代的渲染产物。

## Verification

- `node --check` 覆盖 `app.js`、`background.js`、`feishu.js`、`current-tab.js`、`extract-page.js`；`git diff --check` 无空白错误。
- Playwright 打开模拟飞书文档页（标题、无序/有序列表、引用、代码块、表格、`data:` 图片，正文放在 `overflow-y:auto` 的 600px 容器里并超出首屏），`extractDeniedDoc` 提取 47 块：标题层级、列表符号、代码围栏、表格行、图片占位与 dataURL 全部正确，滚出首屏的「段落 40」也被收集；失败图片会整段删除占位。
- 实机（Playwright 自带 Chromium，真实飞书登录态）：`openApp()` 生成 520×760 popup，重复点击仍只有一个窗口；520 宽下 `scrollWidth` 未超出视口、头部不重叠、无 pageerror；控制台打开即填入当前 wiki 链接（52 篇目录树可读），「当前页」按钮结果一致。
- 实机无权限兜底：拦截 `export/create` 返回 `code 1002` 模拟禁止导出，「VsCode安装文档」18 秒提取完成——2 张图片（358KB、370KB）写入 `md/assets/<base>/`，md 两条相对图片链接、分篇 html 两张 data URL，合并 md/html 正常；日志「PDF 跳过（无导出权限）」加收尾「跳过 PDF 1 篇」，提取临时窗口自动关闭。
- 验证环境的两个坑：安装版 Chrome 158 在自动化下无法加载扩展（`--load-extension` 与 `Extensions.loadUnpacked` 都起不来 SW），只能改用 Playwright 自带 Chromium；Playwright 的 `--window-size` 会把扩展新建窗口也撑到该尺寸，导致误判窗口参数失效。
- 未实测：原生「选择保存目录」弹窗（验证时用 OPFS 目录句柄替代，写入走同一套 File System Access 接口）；真实 1002 文档（该知识库没有禁止导出的文档，触发条件为拦截模拟）与首屏渲染耗时。
