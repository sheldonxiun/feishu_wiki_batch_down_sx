# Agent Note: Chrome 扩展复用本地产物契约

Status: implemented

## Problem

本地工具依赖 Node、Playwright、手动粘贴 `cookie.txt`，门槛高且只能在开发机上跑。用户希望在浏览器里直接导出同一个知识库，且产物与本地脚本可互相接续（同一套目录结构、同一套编号），不出现两份格式不同的归档。

## Decision

新增 `extension/`，MV3 扩展，全部导出逻辑在扩展页内完成：

- **形态**：点击工具栏图标打开/聚焦 `app.html` 标签页，不用 popup（关闭即中断长任务），不用 service worker 承载业务（无 DOM 与 File System Access）。
- **鉴权**：`permissions: cookies` + `host_permissions: https://*.feishu.cn/*`，直接读浏览器登录态的 `session` 与 `_csrf_token`，请求带 `credentials: 'include'`，不再需要 `cookie.txt`。
- **目录树**：`tree/get_info?wiki_token=<token>` 实测无需 `space_id` 即可返回 `data.space.space_id` 与节点集合，因此只需用户粘贴 wiki 链接，不再先打开页面嗅探请求。
- **产物契约**：直接复用 CLI 的 `flattenTree`（先序编号、扁平命名）与合并结构，产物为 `html/`、`md/`（含 `assets/`、`_tree.json` 不写）、`pdf/`，合并 html 引用 `../md/assets/<base>/`。
- **落盘**：`showDirectoryPicker` + 目录句柄逐级创建，按 `wiki-<流水号>-<名称>/` 整树写入；页面关闭或刷新后句柄失效，需重新授权。
- **合并**：扩展只生成 `md/全部文档.md` 与 `html/index.html`；合并 PDF 依赖 CDP 打印，仍由 `tool/build-bundle.js` 完成。
- **依赖**：`markdown-it` 以本地文件打包进 `lib/`，符合 MV3 禁止远程代码的要求。

## Alternatives considered

- **Popup 作为控制台** — 交互最轻。popup 失焦即销毁，导出 52 篇会在中途被杀，只能退回下载列表模式。
- **Service worker 承载全部逻辑** — 最贴近后台任务语义。SW 无 DOM，无法使用 `showDirectoryPicker`，只能 `chrome.downloads` 逐文件下载，上千次下载会刷爆下载栏且无法保持目录结构。
- **ZIP 打包下载** — 一次性产出、无需目录授权，实现也简单。但 840 MB 级产物在内存中压缩耗时长、无法断点，解压后又多一步；用户明确选择目录直写。
- **用 jsPDF/html2canvas 合并 PDF** — 能不依赖本地脚本，但中文字体嵌入与代码块排版不可控，产出质量低于 Chrome 打印。
- **改造现有 UI 为扩展主页** — 现有 `ui/index.html` 依赖本地 HTTP 服务与文件系统，直接搬进扩展需要重写全部接口桥接，收益低于按契约重写薄层。

## Consequences

- **收益**：安装扩展即可用，复用浏览器登录态；产物结构与 CLI 一致，扩展导出的 `md/` 可直接交给 `build-bundle.js` 继续合并 PDF。
- **代价与已知上限**：扩展页必须常开，刷新后需重新授权目录；无法合并 PDF；`can_download=false` 的文档只能记失败（CLI 有 DOM 提取兜底）；Chrome 137 起 `--load-extension` 在自动化环境受限，端到端只能手动加载验证。

## Verification

- 逻辑单测：`flattenTree` 编号（01、02…）、含括号/空格的图片链接解析、`buildBundle` 的 nav/标题/相对路径、分篇 html 的 data URI 内嵌。
- 页面：本地静态服务加载 `app.html`，六个脚本资源均 200，`markdown-it` 与 DOM 正常，无脚本错误。
- 清单：`manifest.json` 字段齐全（MV3），`background.js`、`app.html` 与页面引用的资源都存在。
- 未覆盖：真实导出接口的 cookie 携带、目录授权写入与大批量耗时，需按 [extension/README.md](../../../extension/README.md) 手动加载后实测。
