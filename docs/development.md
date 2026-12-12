# 开发指南

## 目录与职责

```text
chrome-extension/       Chrome 可直接加载的扩展
  lib/                  会话、提取、资源、合并与写入模块
  tests/                扩展回归测试
tool/                   本地网页与 CLI
  lib/                  登录、页面提取、资源链接与脱敏模块
  ui/                   网页界面
  tests/                本地回归测试
docs/
  images/               README 使用的界面截图
.agents/notes/          决策原因、备选方案与验证边界
```

新增代码放入对应入口的模块目录，测试放入同级 `tests/`。文件名使用 `-` 分隔；用户指南保留在各入口 README，开发说明集中在本目录。

图标统一维护于 `chrome-extension/icons/`：`icon.svg` 为矢量源，16、32、48、128px PNG 用于扩展；本地网页页签与页头复用这些资源。调整图标时同步各尺寸并重新加载扩展。

`out/wiki/` 是默认导出目录。`cookie.txt`、`.feishu-login-profile/`、日志和依赖仅留本机，由 `.gitignore` 排除。自定义输出目录需自行检查 Git 跟踪状态。

## 本地命令

需要 Node.js 20+、npm 和本机 Google Chrome。当前锁定的 Playwright 依赖要求 Node.js 20 或更高版本。先下载或克隆仓库，以下命令均从仓库根目录执行：

```bash
npm run setup
npm run ui
```

服务启动后保持终端运行；在另一个终端执行检查：

```bash
npm test
npm run check
```

`setup` 按 `tool/package-lock.json` 安装依赖；扩展无需安装依赖或构建，直接加载 `chrome-extension/`。

Windows PowerShell 如果因执行策略无法运行 `npm`，可将命令中的 `npm` 改为 `npm.cmd`。本地工具使用已安装的 Chrome，通常无需另外下载 Playwright 浏览器。

CLI 可使用 `npm run download -- <参数>`，合并使用 `npm run bundle -- --out <已有Wiki目录>`。详细参数见[本地工具说明](../tool/README.md#cli)。原有 `tool/` 内的命令和 Windows 启动脚本继续可用。

## 修改与验证

- 本地服务入口为 `tool/ui-server.js`，网页为 `tool/ui/index.html`；CLI 和合并入口分别为 `tool/feishu-wiki-dl.js`、`tool/build-bundle.js`。
- 扩展入口为 `chrome-extension/background.js` 和 `app.js`；修改后在扩展管理页重新加载，再重开侧边栏。
- 两端界面统一使用墨灰底色与橙色操作强调；本地网页采用设置与日志双栏，扩展保留右对齐字段及紧凑目录。正式预览图仅使用示例数据。
- 修改界面时检查窄屏、登录与任务状态、键盘焦点及长标题换行。回归测试使用模拟数据，不能替代真实登录和少量导出验收。
- `npm run check` 检查五个入口文件的语法与 Git 差异空白，不包含 Markdown 链接、所有模块语法或真实浏览器验收；文档修改需另行核对相对链接与截图。
- 变更输出结构、编号、附件路径或 CLI 日志格式时，按[协作约定](../AGENTS.md)同步相关实现与文档；当前产物契约见[项目首页](../README.md#导出结果)。

开发任务仅记在 [TODO.md](../TODO.md)，决策依据见[目录组织笔记](../.agents/notes/implemented/architecture/2026-12-13-project-directory-organization.md)。
