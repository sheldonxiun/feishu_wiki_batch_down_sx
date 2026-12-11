# 飞书 Wiki 导出（Chrome 扩展）

在 Chrome 里直接导出飞书知识库，不需要 Node、Playwright 或 cookie.txt。产物结构与 `tool/` 的本地脚本一致：`html/`、`md/`、`pdf/` 三个目录，文件按 wiki 树先序编号平铺，图片集中在 `md/assets/<编号-标题>/`。

## 安装

1. 打开 `chrome://extensions`，右上角开启「开发者模式」
2. 点「加载已解压的扩展程序」，选择本目录 `extension/`
3. 工具栏出现扩展图标，点击打开控制台页面

## 使用

1. 在同一浏览器登录飞书，打开任意一篇知识库文档，复制地址栏链接
2. 粘贴链接，点「读取目录树」按需勾选文档（目录节点会级联选中其下全部，读取后默认不勾选），不读取则导出全部
3. 勾选需要的格式（md / html / pdf）与「合并文档」
4. 点「选择保存目录」，选一个空目录（会创建 `wiki-<流水号>-<名称>/`）
5. 点「开始导出」，看进度与日志；只勾选部分文档时，文件名按选中项重新连续编号

导出期间请保持页面打开；关闭或刷新后目录授权失效，需要重新选择。

## 与本地脚本的差异

| 项 | 扩展 | 本地脚本 |
|---|---|---|
| 登录 | 复用浏览器 cookie，自动检测 | 手动粘贴 `cookie.txt` |
| 合并 PDF | 不支持（浏览器扩展无法调用打印） | `build-bundle.js` 支持 |
| 无导出权限文档 | 记录失败，跳过 | `extract-dom.js` 页面提取兜底 |
| 产物写入 | 目录授权，整树写入 | 直接写磁盘 |
| 图片 | 下载到 `md/assets`，分篇 html 内嵌 | 相同 |

## 权限说明

- `cookies`：读取 `*.feishu.cn` 的 `session` 与 `_csrf_token`，用于判断登录与调用导出接口
- `host_permissions: https://*.feishu.cn/*`：访问目录树、导出、图片与下载链接
- 不申请 `tabs`、`downloads`、`debugger`，不使用远程代码，`markdown-it` 为本地打包

## 目录结构

```
extension/
  manifest.json         # MV3 清单
  background.js         # 点击图标打开/聚焦控制台
  app.html / app.css    # 控制台页面
  app.js                # 导出流程：目录树 → 导出 → 图片本地化 → 写文件 → 合并
  lib/feishu.js         # 飞书接口：tree / export / download
  lib/naming.js         # 编号与扁平命名（与 CLI 一致）
  lib/md-images.js      # markdown 图片链接解析
  lib/assemble.js       # 渲染与合并（正文与 CLI 同结构）
  lib/writer.js         # File System Access 写入
  lib/markdown-it.min.js
  package.json          # 仅用于本地测试时标识 ESM，Chrome 不读取
```

## 验证状态

已验证：

- 模块逻辑：`flattenTree` 编号（01、02…）、含括号/空格图片链接解析、合并 md/html 的 nav 与相对路径、分篇 html 图片内嵌
- 页面：本地静态服务下 `app.html` 全部资源 200，`markdown-it` 与 DOM 正常，无脚本错误
- 清单：字段齐全，引用文件存在

待手动验证（需要真实登录与目录授权）：

- 导出接口在扩展环境下的 cookie 携带（若目录请求返回 403，先确认已登录；必要时改用 DNR 补 Referer）
- 目录写入与中断恢复
- 大批量导出（52 篇）耗时与内存
