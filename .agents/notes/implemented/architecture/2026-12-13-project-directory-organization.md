# Agent Note: 按运行入口分组源码并分离文档资源

Status: implemented

> 源码位置及根检查范围由[统一 apps 布局与兼容入口](2026-12-13-apps-layout-with-compatible-entrypoints.md)部分取代；旧目录与图标 URL 由[唯一应用目录](2026-12-13-single-app-source-layout.md)取代，凭据位置由[本机数据集中收纳](2026-12-13-local-runtime-data-directory.md)取代。下文记录原目录选择与当时验证；独立运行边界、正式文档截图分离及产物契约继续有效。

## Problem

本地工具的公共模块与启动文件混放，根目录截图包含正式展示与临时调试图片；新开发者需要先了解历史才能找到运行、测试和文档入口。

## Decision

仓库保留 `tool/` 与 `chrome-extension/` 两个运行边界。本地启动文件留在 `tool/` 根，登录、页面提取、图片引用与脱敏模块归入 `tool/lib/`；两端测试各放自己的 `tests/`。根 `package.json` 提供安装、运行、测试和检查入口，通过 `tool/` 的锁文件安装依赖，不引入工作区依赖提升。

正式截图位于 `docs/images/`，开发目录与验证说明位于 `docs/development.md`，用户操作保留在三个 README。旧截图移到仓库外临时备份，避免调试素材成为发布内容。`TODO.md` 保留未完成项与按主题归并的完成记录，不另建任务清单。

图标资源统一放在 `chrome-extension/icons/`：`icon.svg` 是不依赖字体的矢量源，16、32、48、128px PNG 供 Manifest 和页面引用。扩展工具栏、侧边栏及本地网页使用同一套资源；本地页签读取 `/files/chrome-extension/icons/` 下的 PNG，页头读取 SVG，复用现有静态路由。保留一处资源可避免分别维护时图形和配色漂移。

本地工具的当前锁文件要求 Node.js 20+，使用文档与开发说明按该要求标注；这属于已有依赖约束，不代表本次更新了依赖。根 `npm run check` 只检查五个入口文件的语法和 Git 差异空白，模块语法、Markdown 引用与笔记格式需要分别检查。

`cookie.txt`、`.feishu-login-profile/` 与 `out/wiki/` 保持原位置与忽略规则；本次不更改保存凭据、服务启动和[导出产物契约](2026-12-12-output-layout-and-numbering.md)。

## Alternatives considered

- 将两端改为 `apps/`、全部模块改入 `src/`：层次一致，但需要迁移扩展加载目录、本地脚本和用户命令；当前仅两个入口，增加层级的收益不足。
- 引入 npm workspaces 并提升依赖到根目录：便于未来多包共享，但扩展已本地打包依赖，不需要 Node 安装流程。本地工具继续独立安装可减少迁移面。
- 直接删除旧截图：目录更干净，但会丢失用户调试素材；先备份到临时目录，正式文档只引用新截图。

## Consequences

用户现有启动命令、扩展加载目录和导出位置继续可用。开发者从根目录运行检查即可覆盖两端，公共模块与入口职责更清晰。

模块路径迁移要求同步 `require`、测试和维护文档；正式截图后续需随界面变化更新。两端模块格式和运行环境不同，暂不提取跨端共享包。

图标共享让本地网页依赖仓库中的 `chrome-extension/icons/`，单独拷贝 `tool/` 会缺失页签和页头资源；发布本地入口时需保留该路径。修改 SVG 后需同步四档 PNG；扩展重新加载后生效，本地网页可强制刷新。

## Verification

- `npm test` 的 18 项模拟回归通过；`npm run check` 的五个入口语法及差异空白检查通过。
- 文档复核覆盖 28 篇 Markdown，95 处本地链接、图片与标题锚点无失效；21 篇笔记的目录和格式校验通过。这些检查独立于 `npm run check`。
- 四档 PNG 的实际宽高与 Manifest 声明一致；临时本地服务返回页签 PNG 的 HTTP 200 与 `image/png`，浏览器确认页头 SVG 加载成功，小尺寸图标已目视复核。
- 上述图标检查没有替用户重载日常使用的扩展，也不代表完成真实账号登录及导出；正式 Chrome 的完整人工验收继续由 [TODO](../../../../TODO.md) 跟踪。
