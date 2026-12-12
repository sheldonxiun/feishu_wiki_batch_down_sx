# Agent Note: 扩展改为侧边栏常驻，无导出权限走 client_vars 接口

Status: implemented

> 本笔记的「PDF 跳过」决定由[插件 PDF 生成与自动合并修复](../bug-fix/2026-12-12-extension-pdf-fallback.md)部分取代；侧边栏、内容接口与无窗口原则继续适用，下文保留原决定及验证背景。

## Problem

三个诉求把上一版「小窗口控制台 + 无权限临时开窗口提取」推翻了：

1. 点击图标弹出的独立小窗口与 wiki 页面分离，用户要「和当前 wiki 同一个页面显示，不点关闭不隐藏」。
2. 无导出权限的兜底会临时打开一个聚焦的文档窗口，用户要「点开始导出不弹新窗口」。
3. 上一版窗口提取靠 `tab.status === 'complete'` 等待，飞书 SPA 常驻加载导致「文档页加载超时」，导出报「无导出权限且页面提取失败」。

## Decision

- **入口改为侧边栏**：`manifest.json` 增加 `sidePanel` 权限与 `side_panel.default_path: app.html`；`background.js` 调 `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`，点图标即在当前窗口打开/聚焦侧边栏，不弹窗口、不新开标签页、点别处不收起。侧边栏随窗口绑定，关闭后页面销毁、目录授权失效。
- **自动识别 + 自动读树**：`lib/current-tab.js` 先取当前窗口激活标签（`tabs.query({ active: true, currentWindow: true })`），回退到最近聚焦普通窗口；`app.js` 识别到 wiki 链接后自动 `loadTreeForUrl`，并监听 `tabs.onActivated` / `tabs.onUpdated` 在切换标签/导航时防抖跟随刷新；未勾选文档时按全部导出。
- **无权限走接口，不开窗口**：删除 `lib/extract-page.js`（DOM 注入）与 `scripting` 权限。新增 `lib/extract-docx.js`：请求 `GET https://<host>/space/api/docx/pages/client_vars?id=<obj_token>&mode=7&limit=239[&cursor=…]`，按 `has_more`/`cursor` 分页合并 `block_map`，递归 `page.children` 渲染。
- **块转 md**：文本用 `initialAttributedTexts`（`text`/`attribs` 按 key 升序拼接；`*<n>` 收集属性、`+<base36>` 取字符、`|x` 跳过、每个 `+` 后重置属性集）；属性表 `apool.numToAttrib` 映射 bold/italic/strikethrough/inlineCode/link，其余忽略。块类型映射：`headingN → '#'*N`、`bullet/ordered/todo`、`code`（带 language）、`quote`、`divider`、`image`（占位 `__IMGn__`）、`file`（占位 `__FILEn__`）、`callout` 直接递归 children（对齐飞书导出，不加 `>`）、表格退化。图片用 `box/stream/download/v2/cover/<token>/?fallback_source=1&height=1280&mount_node_token=<blockId>&mount_point=docx_image&policy=equal` 下载（无权限文档只有 cover v2 能下，`download/all` 对其 403，且 `mount_node_token` 必须是图片块的 id 而非文档 obj_token；有权限文档两者均可），附件用 `download/all/<token>/?mount_node_token=<obj>&mount_point=docx_file`；`app.js` 改写占位为 `assets/<base>/…` 并把 dataURL 供分篇 html 内嵌。
- **权限收窄**：去掉 `storage`（不再记录窗口 id）与 `scripting`（不再注入），保留 `cookies`、`declarativeNetRequestWithHostAccess`、`sidePanel`。

## Related notes

- [旧版小窗口与 DOM 提取](2026-12-12-extension-small-window-and-denied-extraction.md)：取代其控制台入口和临时文档窗口；保留历史中的虚拟列表渲染限制与验证记录。
- [PDF 生成与自动合并](../bug-fix/2026-12-12-extension-pdf-fallback.md)：取代本篇跳过 PDF 的决定，其余侧边栏和正文提取机制继续适用。

## Alternatives considered

- **保留临时窗口、改等待逻辑**（等 DOM 就绪而非 `status === complete`）— 能修超时，但依旧弹窗，违背诉求 3，且被遮挡窗口不渲染虚拟列表的老问题还在。
- **在侧边栏里 iframe 打开文档页提取** — 飞书文档页有 `X-Frame-Options`/`frame-ancestors`，跨源 iframe 无法读取内容，且侧边栏页面不是 tab，`scripting` 无法定位其子 frame。
- **后台标签页渲染提取** — 不弹窗但会占标签栏；隐藏标签页 Chrome 暂停渲染，飞书虚拟列表（IntersectionObserver）取不到滚出首屏的内容。
- **解析文档页 SSR 的 `block_map`** — SSR 只带首页块（`has_more=true`），缺分页接口补不齐；而 `client_vars` 接口就是页面自己用来翻页的同源数据，一步到位。

## Consequences

- **收益**：侧边栏与 wiki 同窗口常驻；无权限文档不再弹窗、不再渲染，提取从「窗口 45 秒超时」变成「每页一个 GET，秒级完成」；权限更少。
- **代价**：块转 md 需要维护飞书块 schema 与行内属性编码（非官方稳定契约），飞书改版可能失效；未覆盖的非文本叶子块（sheet/board/mindnote/synced_block）按「有子块递归、无则跳过」兜底。
- **上限**：`client_vars` 只在飞书文档（docx）上验证，其他对象类型不保证；PDF 仍跳过（无渲染产物可转）。

## Verification

- 结构：`extractDocContent` 对真实文档（`doc14`，368 块、2 页）转换，标题 27/27 与飞书导出 md 完全一致，正文 534/537 行命中；`VsCode安装文档` 30 张图、标题 20/20 一致，逐段文本覆盖（差异仅链接合并、代码语言大小写、Windows 路径反斜杠）。
- 端到端（Playwright 自带 Chromium + 真实登录态）：侧边栏配置 `getOptions` 返回 `app.html`；打开页面自动读 52 篇目录树；模拟 `export/create` 返回 1002 后导出 VsCode 文档，30 张图片落盘、分篇 html 内嵌，全程窗口数与标签页数不变（delta 0），日志无「文档页加载超时」。
- 真实无权限文档：用 `cookie.txt`（`session` 跨租户有效）访问 测试租户的测试知识库，249 篇目录树真实读取；「教程：AI 需求文档生成」「需求分析」真实 `export/create` 返回 `code 1002`，走 client_vars 兜底导出成功——2 篇 md/html 完整（标题/加粗/段落正确）、33 张图片落盘、PDF 跳过并汇总，窗口数不变（delta 0）、无超时、无控制台错误。此过程中发现并修复：无权限文档的图片只有 `cover v2` 接口能下（`download/all` 403），且 `mount_node_token` 必须是图片块 id。
- 侧边栏打开：在扩展页 user gesture 下 `chrome.sidePanel.open({ windowId })` 返回 `opened`（真实打开成功），配合 `getOptions` enabled 与 `setPanelBehavior({ openPanelOnActionClick: true })` 无报错，点击工具栏图标打开侧边栏的链路完整。
- 保存目录弹窗：扩展页上下文 `window.showDirectoryPicker` 存在，点击「选择保存目录」以 `{ id: 'feishu-wiki-export', mode: 'readwrite' }` 正确调用；真实触发时 promise 保持挂起（未 reject），系统「选择文件夹」对话框真实弹出，无 NotAllowedError。
