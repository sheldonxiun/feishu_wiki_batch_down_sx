# feishu-wiki-dl

按飞书 Wiki 的目录结构批量下载整个知识库，导出 **pdf / markdown / html**，并可合并成一份总文档。

- pdf：飞书原生「下载为」，排版与在线文档一致
- markdown：飞书原生导出，图片下载到本地 `assets/`，正文用相对路径引用
- 分目录：每个 wiki 下 `html/`、`md/`、`pdf/` 各存一种格式，`md/` 还放 `assets/` 与 `_tree.json`
- html：分篇文档由 markdown 渲染并内联图片，可单文件离线打开；合并版 `html/index.html` 引用 `md/assets`
- 文档被禁止导出时（`can_download=false`），自动改用页面渲染内容提取

## 环境要求

- Node.js 18+
- 本机已安装 Chrome（脚本用 `channel: 'chrome'` 启动）

## 安装

```bash
cd tool
npm install
```

## 文件结构

```
tool/
  feishu-wiki-dl.js   # 导出主脚本：目录树、文档导出、图片本地化
  build-bundle.js     # 合并 markdown / html / pdf（带书签）
  extract-dom.js      # 禁止导出时的页面内容提取
  md-images.js        # markdown 图片链接解析
  redact.js           # 失败信息脱敏（cookie / authorization）
  ui-server.js        # 本地可视化服务（127.0.0.1）
  ui/index.html       # 界面单页，无外部依赖
  start-ui.bat        # Windows 双击启动
  package.json        # 依赖与 npm 脚本
  README.md           # 本文档
```

## 获取 cookie

1. Chrome 登录飞书，打开目标文档页，按 F12
2. Network 面板任选一个请求，复制请求头里完整的 `Cookie` 行
3. 存成 `cookie.txt`（单行：`name=value; name2=value2; ...`）

> cookie 含 `session`、`_csrf_token`，等同账号密码，用完请删除。

## 可视化界面

```bash
npm run ui
```

或双击 `start-ui.bat`。默认打开 http://127.0.0.1:7788 ，`--port 7789` 换端口，`--no-open` 不自动开浏览器。

界面覆盖常用参数：Wiki 链接、cookie（粘贴保存，只显示条目数）、输出目录、导出格式（默认只勾选 Markdown）、并发数（1–3，默认 2）；「强制重导」「仅补图片」已从界面移除，只在命令行提供（`--force`、`--post`）；「读取目录树」后可逐项勾选文档（目录节点带级联，全选 / 清空，读取后默认不勾选），只导出选中的篇目，不读取则导出全部。运行时可看进度条与实时日志，支持停止、导出日志、生成合并文档、预览 `html/index.html`、查看产物统计和打开产物目录。

每次导出自动新建 `out/wiki/wiki-<流水号>-<名称>/`，各 wiki 的文件不共用；合并文档时从下拉框选择目录即可。运行时生成日期时间流水号，显示在日志卡片并用于目录与日志文件名。

![界面总览](../screenshot/ui-overview.png)

任务通过子进程调用下面的命令行脚本，两种方式产物完全一致。

## 命令行（可选）

适合脚本化或定时任务。

```bash
# 自动建 out/wiki/wiki-<流水号>-<名称>/
node feishu-wiki-dl.js --url 'https://xxx.feishu.cn/wiki/xxxxxxxx' --cookie cookie.txt --out out/wiki
node build-bundle.js --out 'out/wiki/wiki-20261212-041530-示例'   # 默认读取 <out>/md
```

| 参数 | 说明 | 默认 |
|---|---|---|
| `--url` | 空间内任意一篇文档的链接 | 必填（`--post` 时可不填） |
| `--cookie` | cookie 文件路径 | `cookie.txt` |
| `--out` | 导出根目录，自动建 wiki 子目录；`--post` 时填已有 wiki 目录 | `out/wiki` |
| `--formats` | 格式：`pdf,md,html` | `md` |
| `--concurrency` | 同时处理的文档数（1–3） | `2` |
| `--force` | 已存在的文件也重新导出 | 否 |
| `--post` | 在已有 wiki 目录内补图片、重建 html | 否 |
| `--serial` | 运行流水号（目录、备份与日志命名），默认取当前日期时间 | 自动生成 |
| `--list` | 只输出目录清单 JSON（供界面勾选），不创建目录、不导出 | 否 |
| `--only` | 只导出勾选的文档，逗号分隔 wiki_token；选中项重新连续编号 | 全部 |

合并脚本参数：`--out` 填 wiki 目录，`--src` 默认取 `<out>/md`（需含 `_tree.json`）；合并产物分别写入 `md/`、`html/`、`pdf/`。

## 输出结构

文件按 wiki 树先序加全局编号（`01-`、`02-`…）后平铺在各自格式目录，层级由编号体现；节点标题自带的编号原样保留（如 `04-01-前端Web开发…`）：

```
out/wiki/
  wiki-20261212-033600-JavaWeb + AI(2024)/   # 每个 wiki 一个独立目录
    html/                # html，编号后平铺，图片内嵌
      index.html         # 合并版（左侧目录）
      01-概述.html
      02-讲义.html
      03-Web开发介绍.html
      04-01-前端Web开发(HTML+CSS).html
      ...
    md/                  # markdown，编号后平铺
      全部文档.md        # 合并版
      01-概述.md
      02-讲义.md
      03-Web开发介绍.md
      ...
      assets/03-Web开发介绍/image-01.png   # 图片按文档分目录
      assets/03-Web开发介绍/files/mp3.zip  # 文档内附件
      _failed.json       # 失败清单（cookie/authorization 已脱敏，被 .gitignore 忽略）
      _tree.json         # 目录清单，合并脚本依赖它
    pdf/                 # pdf，编号后平铺
      全部文档.pdf       # 合并版（含书签目录）
      01-概述.pdf
      02-讲义.pdf
      ...
```

## 常见问题

- **「无导出权限」**：该文档在飞书侧关闭了下载，脚本改用页面提取，排版会有差异。
- **「cookie 中缺少 _csrf_token」**：cookie 复制不完整。
- **大量 403**：cookie 过期。
- **目录缺文档**：飞书目录树是懒加载的，脚本会逐个节点展开，若仍缺失可重新运行。
- **部分文档失败**：导出文件与图片下载各最多尝试 3 次（失败后分别等待 2/4 秒与 1/2 秒），单篇文档失败后还会整篇重试一次；仍失败才写入 `_failed.json`（cookie、authorization 已脱敏，且被 `.gitignore` 忽略），可进一步降低并发后重跑。

## 实现要点

- cookie 写入浏览器上下文必须 `httpOnly: false`，否则读不到 `_csrf_token`，导出接口 403。
- 目录树：`/space/api/wiki/v2/tree/get_info/` 只返回局部窗口，需要对每个有子节点的节点递归调用并合并。
- 导出链路：`POST /space/api/export/create/` → 轮询 `/space/api/export/result/<ticket>?token=<obj>&type=<ext>` → 从 drive stream 下载。
- 附件：飞书 md 导出把 file 块降级为 `\[文件名\]`，导出时读文档页 SSR 数据里的 `file.token`，下载到 `md/assets/<编号-标题>/files/`，md 与 html 都改写为相对链接。
- 合并 PDF 通过 CDP `Page.printToPDF` 的 `generateDocumentOutline` 生成书签。
- 每次导出新建 `wiki-<流水号>-<名称>` 目录（重名追加 `-2`），互不覆盖；目录内清单变化时才把旧 `_tree.json` 备份成 `_tree.json.<流水号>.bak`。
- `out/wiki/` 默认不纳入版本控制（仓库 `.gitignore` 已忽略），产物与 `_failed.json` 都不会入库。
- 无导出权限的文档走页面提取兜底，附件与图片仍按上文规则本地化。