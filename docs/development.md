# 开发指南

## 目录与职责

```text
apps/
  local-tool/           本地网页与 CLI 源码、锁文件
    lib/                登录、页面提取、资源链接与脱敏模块
    ui/                 网页界面
    tests/              本地回归测试
  chrome-extension/     可直接加载的扩展源码、图标和内置依赖
    lib/                会话、提取、资源、合并与写入模块
    tests/              扩展回归测试
scripts/                安装、测试与工程检查
docs/
  architecture.md       架构、路径与产物契约
  images/               README 使用的正式截图
.agents/notes/          决策原因、备选方案与验证边界
.local/                 本机凭据、登录配置、日志和临时截图（不入库）
```

新增代码和测试归入对应应用，直接运行应用源码，不维护兼容目录或发布副本。文件名使用 `-` 分隔；用户指南位于各应用 README，开发说明集中在本目录。运行边界见[架构说明](architecture.md)。

`out/wiki/` 保持默认导出位置。本机数据集中到 `.local/`：`cookie.txt`、`feishu-login-profile/`、`logs/` 和 `screenshots/`，整个目录不入库；旧根目录数据继续兼容。依赖也不入库，自定义输出目录需自行检查 Git 跟踪状态。

根目录保留 `README.md`、`package.json`、许可证、协作约定及 Git/CI 配置，供工具识别；不保留旧应用入口和扩展副本。

## 安装与运行

需要 Node.js 20+、npm 和本机 Google Chrome。先下载或克隆仓库，以下命令均从仓库根目录执行：

```sh
npm run setup
npm run ui
```

`setup` 按 `apps/local-tool/package-lock.json` 安装依赖；从旧布局更新后重新运行一次。旧 `tool/` 命令改用根 npm 命令，Windows 启动脚本位于 `apps/local-tool/start-ui.bat`。本地工具使用已安装的 Chrome，无需额外下载 Playwright 浏览器。

需要收纳旧版根目录数据时，先关闭登录窗口，再运行 `npm run migrate-local`。迁移不覆盖已有目标；被占用或无法移动时保留原文件并报告，运行时仍兼容旧路径。不要手动合并两个浏览器配置目录。

Windows PowerShell 如果因执行策略无法运行 `npm`，可将命令中的 `npm` 改为 `npm.cmd`。CLI 使用 `npm run download -- <参数>`，合并使用 `npm run bundle -- --out <已有Wiki目录>`，详细参数见[本地工具说明](../apps/local-tool/README.md#cli)。

## 扩展开发与加载

直接修改并在 Chrome 中加载 `apps/chrome-extension/`，无需安装依赖或构建。根目录不再维护扩展副本和同步命令。旧版加载项需移除后重新选择新目录，随后重新确认登录与目录授权。

图标维护于 `apps/chrome-extension/icons/`：`icon.svg` 为矢量源，16、32、48、128px PNG 用于扩展。修改后同步各尺寸；本地网页通过 `/files/apps/chrome-extension/icons/` 读取同一资源。扩展管理页重新加载后关闭并重开侧边栏。

## 修改与验证

```sh
npm test
npm run check
npm run validate
npm run test:browser
```

- 测试覆盖两端合成数据回归与应用路径场景；源码测试各归应用的 `tests/`。
- `check` 覆盖自有脚本语法、JSON、文档链接/锚点/图片、版本锁、Manifest/图标与源码资源、旧目录缺失约束及 Git 差异空白。`validate` 串联检查和离线测试；决策笔记另执行协作约定中的两项校验。
- `test:browser` 使用隔离 Chromium 测试实际网页和扩展，首次需执行 `node apps/local-tool/node_modules/playwright/cli.js install chromium`。CI 另安装系统依赖并运行浏览器验收。
- CI 配置 Windows/Linux × Node 20/22；本地通过不代表远程 CI 已运行。功能覆盖及真实接口边界见[测试报告](testing.md)。
- 真实接口抽样需明确授权，再运行 `node scripts/test-live.cjs <Wiki链接>` 或 `node scripts/test-live-browser.cjs <Wiki链接>`。两者读取本机 Cookie、仅导出一篇到系统临时目录；后者使用隔离 Chromium 和替身目录句柄，不等同原生目录选择器验收。不要将真实链接或产物提交。
- 本地服务、CLI 和合并入口位于 `apps/local-tool/`；网页为其 `ui/index.html`。根 npm 命令直接调用应用入口。
- 修改界面时检查窄屏、登录与任务状态、键盘焦点及长标题换行。模拟测试不能替代 Chrome 中的真实登录、少量导出、停止和文件验收；缺少实际证据时在任务清单保留待验收。
- 变更输出结构、编号、附件路径或 CLI 日志格式时，按[协作约定](../AGENTS.md)同步实现与文档；产物细节见[架构说明](architecture.md#产物契约)。

开发任务仅记在 [TODO.md](../TODO.md)，设计依据统一存于[决策笔记](../.agents/notes/)。

## 决策笔记维护

改动前先检索相关笔记。路径、符号和默认值等事实在所属笔记原地同步；决定或理由翻转时新建并互链，明确旧决定被取代的范围。历史验证保留当时结果，不用新路径或新测试数量改写历史证据。纯文案修正不另建笔记。

笔记正文使用中文，保留 `Agent Note:`、`Status:` 和技能要求的节标题。修改后在仓库根目录运行技能自带的 `verify-agent-note-tree.ts` 与 `verify-agent-note-format.ts`，命令为 `npx tsx <技能目录>/scripts/<脚本名>`；将占位符替换为本机实际技能路径。`npm run check` 检查文档引用，不能替代这两项笔记校验。
