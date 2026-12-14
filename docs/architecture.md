# 架构与路径边界

## 运行职责

源码按运行环境归入 `apps/`，两端保留各自的依赖和测试，不引入工作区依赖提升；没有真实共享模块时不建立 `packages/`。

| 应用 | 主要职责 |
| --- | --- |
| `apps/local-tool/` | 本地 HTTP 服务、CLI 导出、目录树与编号、资源本地化、产物合并 |
| `apps/chrome-extension/` | 侧边栏、浏览器会话、目录选择、内容提取、导出与合并 |
| `scripts/` | 依赖安装、测试、工程检查 |

本地服务 `ui-server.js` 调用 CLI 子进程并解析日志进度；`feishu-wiki-dl.js` 负责导出，无权限时调用 `lib/extract-dom.js` 提取页面；`build-bundle.js` 读取 `_tree.json` 合并 Markdown、HTML，并通过本机 Chrome 打印带书签 PDF。网页位于 `ui/index.html`，登录、图片链接和脱敏模块位于 `lib/`。

扩展的 `background.js` 打开侧边栏，`app.js` 管理登录、目录、队列与界面。`lib/feishu.js` 处理会话和导出接口，`extract-docx.js` 在原生导出不可用时读取内容接口；其余模块负责命名、资源、目录写入、合并及图像 PDF。

## 路径与运行入口

- 根 npm 命令直接调用 `apps/local-tool/` 中的脚本，Windows 启动脚本为 `apps/local-tool/start-ui.bat`。旧 `tool/` 目录已移除，外部自动化需更新脚本路径。
- 本地依赖及锁文件归 `apps/local-tool/`，根安装命令安装该位置的依赖。更新旧版本后需重新安装一次。
- CLI 相对路径始终以调用者当前工作目录为准；网页服务的凭据和输出相对路径始终以仓库根目录为准。服务子进程仍在仓库根目录运行。
- 本机凭据和登录配置默认位于 `.local/cookie.txt`、`.local/feishu-login-profile/`，日志与临时截图归 `.local/logs/`、`.local/screenshots/`；`out/wiki/` 保持原位置。
- 新数据路径优先；旧根目录 `cookie.txt` 和 `.feishu-login-profile/` 继续兼容。`npm run migrate-local` 按明确清单收纳旧数据，不覆盖已有目标；占用或移动失败时保留原文件并回退旧路径。迁移不清理下载产物，也不合并浏览器配置。
- CLI 未指定 Cookie 时按当前工作目录优先读取 `.local/cookie.txt`，其次读取旧 `cookie.txt`。显式旧路径缺失时可兼容对应的新路径；自定义 Cookie 路径保持原语义。本地服务不通过静态文件接口暴露 `.local/` 或旧登录配置。
- 扩展源码与加载目录统一为 `apps/chrome-extension/`，根 `chrome-extension/` 副本和发布同步脚本已移除。旧版用户需在 Chrome 中移除旧加载项并加载新目录，重新确认登录和目录授权。
- 图标由扩展统一维护，本地网页通过 `/files/apps/chrome-extension/icons/` 读取同一资源。仅复制本地应用不能组成完整可用的发布目录，应保留完整仓库。

工程识别需要的 README、包配置、许可证及协作/Git/CI 配置保留根目录。工程门禁拒绝重新引入旧应用目录，统一检查唯一源码。

本次移除旧文件入口及图标旧 URL，保留 HTTP API、CLI 参数与日志格式、扩展 Manifest 权限和版本、导出产物契约。

## 产物契约

每次导出新建 `wiki-<流水号>-<名称>/`，按树先序对选中文档重新连续编号，以 `NN-标题` 平铺保存；超过 99 篇时按数值编号排序。

流水号默认取当前时间，本地 CLI 可通过 `--serial` 指定；同名本地目录存在时追加数字后缀。未获取到 Wiki 名称时，本地目录省略名称段。

| 相对路径 | 内容 |
| --- | --- |
| `md/` | Markdown 分篇及 `全部文档.md` |
| `md/assets/<编号-标题>/` | 图片；附件位于其 `files/` 子目录 |
| `html/` | HTML 分篇及合并文件 `index.html` |
| `pdf/` | PDF 分篇及 `全部文档.pdf` |
| `md/_tree.json` | 仅本地 CLI 写入，供本地合并脚本读取 |
| `_failed.json` | 仅本地 CLI 在有失败时写入，内容脱敏 |

分篇 HTML 内嵌图片，合并 HTML 引用 `../md/assets/`；附件仍使用相对路径。移动归档时保留 `md/` 与 `html/` 的同级关系。分篇文件取决于格式选择；CLI 即使单选 HTML/PDF 也保存目录清单，需要后续合并时还应选择 Markdown。

本地 CLI 分篇重试仍失败时返回非零退出码，网页只在导出成功后启动三格式合并。直接运行 CLI 需要另运行合并命令。扩展自行合并成功文档，不写上述两份清单，不能直接交给本地合并脚本。停止后不继续合并，已写入文件保留。

修改产物结构、编号、资源路径或日志格式时，同步检查两端实现、合并脚本、服务进度解析与使用文档。

## 已知差异与验证

本地网页使用独立 Chrome 登录窗口保存并验证 Cookie，CLI 使用 Cookie 文件；`--list` 不启动 Chrome。扩展复用浏览器会话并由用户授权写入目录。

本地受限内容走页面提取，扩展走内容接口。扩展兜底及合并 PDF 是图像版，无法搜索或复制文字。本地合并标题为“飞书 Wiki”，写入前检查清单和分篇是否完整。扩展刷新或关闭会中断任务并丢失目录授权。

回归使用模拟数据；路径、资源和语法检查不能证明真实接口可用。登录、选择目录、少量三格式导出、停止及最终产物仍需在真实 Chrome 验收，证据不足时保留[待验收记录](../TODO.md)。开发命令见[开发指南](development.md)。

目录收敛的理由与迁移代价见[唯一应用目录](../.agents/notes/implemented/architecture/2026-12-13-single-app-source-layout.md)，凭据查找和迁移边界见[本机数据收纳](../.agents/notes/implemented/architecture/2026-12-13-local-runtime-data-directory.md)。旧笔记中已被取代的决定保留当时理由，当前操作以本文及应用 README 为准。
