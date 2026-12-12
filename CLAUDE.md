# 维护说明

协作、任务、提交和文档规则统一遵守 [AGENTS.md](AGENTS.md)，不在本文件重复维护。
使用说明见 [项目首页](README.md)、[本地工具](tool/README.md) 和 [Chrome 扩展](chrome-extension/README.md)。

## 架构入口

- `tool/ui-server.js`：本地 HTTP 服务，调用 CLI 子进程、解析进度、扫描产物；界面为 `tool/ui/index.html`。
- `tool/feishu-wiki-dl.js`：CLI 导出、目录树、编号、图片与附件本地化；无导出权限时调用 `tool/lib/extract-dom.js`。
- `tool/lib/`：登录会话、页面提取、Markdown 图片解析与日志脱敏。
- `tool/build-bundle.js`：读取 `md/_tree.json`，合并 Markdown、HTML，并通过本机 Chrome 打印带书签 PDF。
- `chrome-extension/background.js`：打开侧边栏；`app.js` 管理登录、目录、导出队列及界面状态。
- `chrome-extension/lib/feishu.js`：会话与导出接口；`extract-docx.js`：无原生导出权限时读取 `client_vars`。
- `chrome-extension/lib/naming.js`、`assemble.js`、`writer.js`、`pdf.js`：编号、合并、目录写入及图像 PDF。

## 开发与验证

安装、根目录命令及检查入口见[开发说明](docs/development.md)。扩展修改后在 `chrome://extensions` 重新加载，再重开侧边栏。
测试使用合成数据；实际导出仍需核对文件、图片引用和 PDF 可读性。

## 产物与同步边界

- 每次导出创建 `wiki-<流水号>-<名称>/`，分篇以树先序全局编号 `NN-标题` 平铺；选中导出重新编号。
- `md/` 保存正文、`全部文档.md` 和 `assets/<base>/`；附件位于 `assets/<base>/files/`。
- `html/` 保存分篇与 `index.html`；`pdf/` 保存分篇与 `全部文档.pdf`。
- 本地 CLI 另写 `md/_tree.json`，失败清单在 Wiki 目录根部 `_failed.json`；扩展不写这两份清单。
- 分篇 HTML 内嵌图片，合并 HTML 引用 `../md/assets/`；移动归档时保留 `md/` 与 `html/` 的同级关系。
- 改产物结构、编号或资源路径时，同时核对 CLI、合并脚本、本地界面、扩展及三个 README；修改 CLI 日志格式需同步服务端进度解析。

## 当前差异与限制

- 本地网页通过独立 Chrome 登录窗口保存并验证 Cookie，CLI 使用 Cookie 文件；`--list` 不启动 Chrome。扩展复用浏览器会话并通过目录选择器写文件。
- 本地界面自动串联导出与合并；直接运行 CLI 需要另运行合并脚本。扩展自行合并，产物不能直接交给依赖 `_tree.json` 的本地合并脚本。
- 本地无权限兜底为页面提取；扩展为内容接口。扩展生成的兜底与合并 PDF 为图像版，文字不可搜索复制。
- 本地合并标题仍固定为 `JavaWeb + AI(2024)`；编号超过 99 时应按数值排序。
- 扩展关闭或刷新会中断任务、丢失目录授权；Cookie 与导出产物仅留本机，不提交账号凭据。
