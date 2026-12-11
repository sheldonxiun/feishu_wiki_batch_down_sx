# 飞书 Wiki 导出（Chrome 扩展）

在 Chrome 里直接导出飞书知识库，不需要 Node、Playwright 或 cookie.txt，复用浏览器登录态。产物结构与 `tool/` 的本地脚本一致：`html/`、`md/`、`pdf/` 三个目录，文件按 wiki 树先序编号后平铺，图片集中在 `md/assets/<编号-标题>/`，文档附件在 `md/assets/<编号-标题>/files/`。

## 安装

1. 打开 `chrome://extensions`，右上角开启「开发者模式」
2. 点「加载已解压的扩展程序」，选择本目录 `extension/`
3. 点击工具栏扩展图标，在标签页中打开控制台 `app.html`（已打开则聚焦）

## 使用

1. 在同一浏览器登录飞书，打开知识库任一文档，复制地址栏链接（`https://xxx.feishu.cn/wiki/xxxxxxxx`）
2. 粘贴链接，点「读取目录树」；勾选需要的文档，勾选目录节点会级联选中其下全部节点，「全选 / 清空」可批量操作。读取后默认全不勾选；不读取目录树则导出全部
3. 选择导出格式：默认只勾选 Markdown，可另选 HTML、PDF；并发 1–3，默认 2
4. 点「选择保存目录」，选一个目录（会在其下创建 `wiki-<流水号>-<名称>/`）
5. 按需保留「导出后合并为 全部文档.md 与 index.html」（默认勾选），点「开始导出」，看进度、产物统计与日志

只勾选部分文档时，文件名按选中项重新连续编号。导出期间需保持页面打开；关闭或刷新页面后目录授权失效，需要重新选择目录。

## 产物

| 位置 | 内容 |
|---|---|
| `md/` | 每篇一个 `.md`；合并时另写 `全部文档.md` |
| `html/` | 每篇一个 `.html`（图片内嵌为 data URL）；合并时另写 `index.html` |
| `pdf/` | 每篇一个 `.pdf`（仅单篇，扩展不合并 PDF） |
| `md/assets/<编号-标题>/` | 该篇图片 |
| `md/assets/<编号-标题>/files/` | 该篇文档附件 |

## 与本地脚本的差异

| 项 | 扩展 | 本地脚本（`tool/feishu-wiki-dl.js`） |
|---|---|---|
| 登录 | 读取浏览器登录态（`cookies` 权限），不需要 cookie.txt | 读取 `cookie.txt` |
| 入口 | 图形界面：读取目录树、勾选、选择目录、日志 | 命令行参数 `--url/--cookie/--out/--formats/--only/--post/--list/--serial` 等 |
| 合并 PDF | 不支持，**合并 PDF 由本地脚本负责**（`tool/build-bundle.js`，CDP 打印并带书签） | 支持 `pdf/全部文档.pdf` |
| 无导出权限文档 | 报「无导出权限」并跳过 | 用页面提取兜底 |
| 失败记录 | 仅日志中列出（无 `_failed.json`），无整篇重试 | 导出与图片各重试 3 次，单篇失败整篇重试一次，写入 `_failed.json` |
| 「强制重导」「仅补图片」 | 不提供 | 界面不提供，命令行 `--force` / `--post` 可用 |
| 产物写入 | File System Access 目录授权，整树写入；关页即失效 | 直接写磁盘 |
| 图片 | 下载到 `md/assets`，分篇 html 内嵌 | 相同 |
| 文档附件 | 读文档页 SSR 数据取 `file.token`，下载到 `files/`，md 与 html 链接改为相对路径 | 相同 |

## 权限说明

- `cookies`：读取 `*.feishu.cn` 的 `session` 与 `_csrf_token`，判断登录态并调用导出接口
- `storage`：记住已打开的控制台标签页 id，避免重复开页
- `host_permissions: https://*.feishu.cn/*`：访问目录树、导出、图片与附件下载
- 不申请 `tabs`、`downloads`、`debugger`；不使用远程代码，`markdown-it` 为本地打包

## 目录结构

```
extension/
  manifest.json         # MV3 清单
  background.js         # 点击图标打开/聚焦控制台
  app.html / app.css    # 控制台页面（深色暖灰 + 橙色主操作，吸顶头部）
  app.js                # 导出流程：目录树 → 导出 → 图片/附件本地化 → 写文件 → 合并
  lib/feishu.js         # 飞书接口：tree / export / download
  lib/naming.js         # 编号与扁平命名（与 CLI 一致）
  lib/md-images.js      # markdown 图片链接解析
  lib/attachments.js    # 附件占位提取与链接改写
  lib/assemble.js       # 渲染与合并（正文与 CLI 同结构）
  lib/writer.js         # File System Access 写入
  lib/markdown-it.min.js
  package.json          # 仅用于本地测试时标识 ESM，Chrome 不读取
```

## 验证状态

已验证：

- 模块逻辑：`flattenTree` 编号、选中项重排编号、含括号/空格的图片链接解析、附件占位替换、合并 md/html 的 nav 与相对路径、分篇 html 图片内嵌
- 页面：本地静态服务下 `app.html` 资源全部 200，`markdown-it` 与 DOM 正常，无脚本错误
- 界面：mock 目录树下的勾选与级联、全选/清空
- 清单：字段齐全，引用文件存在

未实测（需真实登录与目录授权）：

- 真实导出（导出接口在扩展环境下的 cookie 携带；若返回 403 先确认已登录，必要时用 DNR 补 Referer）
- 目录写入与中断恢复
- 大批量导出（52 篇）的耗时与内存
