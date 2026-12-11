# 飞书 Wiki 批量下载

把飞书知识库按 Wiki 目录树整库导出为 **md / html / pdf**，再合并成一份总文档。工具在 [`tool/`](tool/README.md)，产物默认写到 `out/wiki/`（不入库）。

## 仓库结构

```
feishu_wiki_batch_down_sx/
  README.md                 # 项目说明（本文件）
  AGENTS.md                 # 协作与文档约定
  TODO.md                   # 开发任务清单
  .gitignore                # 忽略凭据、日志、备份与 out/wiki 产物
  cookie.txt                # 飞书登录凭据，已 gitignore，禁止提交或外传
  screenshot/               # 文档用截图
    ui-overview.png         # 界面总览
    ui-log.png              # 运行日志
    image.png               # 早期截图，文档未引用
  .agents/notes/            # 决策笔记（implemented / rejected 两个分类）
  tool/
    README.md               # 工具详细说明
    feishu-wiki-dl.js       # 导出：遍历目录树、下载文档与图片、本地化附件
    build-bundle.js         # 合并：md / html / 带书签 pdf
    extract-dom.js          # 禁止导出时的页面内容提取
    md-images.js            # markdown 图片链接解析
    redact.js               # 失败清单脱敏
    ui-server.js            # 可视化界面服务（仅监听 127.0.0.1）
    ui/index.html           # 界面单页（无外部依赖）
    start-ui.bat            # Windows 双击启动
    package.json            # 依赖与 npm 脚本
    package-lock.json       # 依赖锁定
  extension/                # Chrome 扩展（MV3），复用同一套产物结构
    manifest.json
    background.js           # 点击工具栏图标打开 app.html 标签页
    app.html / app.css / app.js
    lib/                    # 接口、命名、合并、附件、写入
  out/wiki/
    wiki-<流水号>-<名称>/     # 每个 wiki 一个独立目录，互不共用
      html/                  # index.html（合并版）+ 分篇 html（编号平铺，图片内嵌）
      md/                    # 全部文档.md + 分篇 md（编号平铺）+ _tree.json
        assets/<编号-标题>/   # 图片
        assets/<编号-标题>/files/  # 文档附件
      pdf/                   # 全部文档.pdf（合并版）+ 分篇 pdf（编号平铺）
```

- 导出根目录 `out/wiki/` 下每个 wiki 一个文件夹，重复导出会新建目录，不覆盖历史
- `tool/` 使用 Node.js + Playwright，复用本机 Chrome，不额外下载浏览器
- 界面通过子进程调用同目录脚本，两种方式产物一致
- `out/wiki/`、`*.log`、`*.bak` 均不入库，产物只留在本机

## 文档索引

- [`tool/README.md`](tool/README.md)：参数、输出结构与实现细节
- [`extension/README.md`](extension/README.md)：Chrome 扩展的安装、权限与差异
- [`TODO.md`](TODO.md)：开发任务清单
- [`.agents/notes/`](.agents/notes/)：关键决策与取舍记录（implemented / rejected，按类别分目录）
- [`AGENTS.md`](AGENTS.md)：协作、提交与文档约定

## 环境与安装

本地脚本需要 Node.js 18+ 与本机已安装的 Chrome：

```bash
cd tool && npm install     # 首次
```

Cookie 获取方式见 [`tool/README.md`](tool/README.md)：Chrome 登录飞书后复制完整 Cookie 行存为 `cookie.txt`，需包含 `session` 与 `_csrf_token`。使用 Chrome 扩展时不需要 `cookie.txt`。

## 可视化界面（推荐）

```bash
cd tool && npm install     # 首次
npm run ui                 # 自动打开 http://127.0.0.1:7788
```

Windows 也可以直接双击 `tool/start-ui.bat`。界面为深色暖灰底色 + 橙色主操作，头部吸顶，覆盖常用功能：

- 填写 Wiki 链接、输出根目录、并发数（1–3，默认 2），导出格式默认只勾选 Markdown
- 每次导出自动新建 `wiki-<流水号>-<名称>` 目录，不同 wiki 的文件彻底分开
- 「读取目录树」后可勾选文档（目录节点级联，另有全选/清空），读取后默认不勾选；不读取则导出全部，只导出选中篇目时编号按选中项重排
- 「强制重导」「仅补图片」已从界面移除，只在命令行提供 `--force`、`--post`
- 粘贴并保存 cookie，显示条目数和是否含 `_csrf_token`（不回显内容）
- 一键开始 / 停止，实时进度条和日志，日志可导出（文件名带流水号）
- 合并文档时可从下拉框选择已有 wiki 目录，生成 `md/全部文档.md`、`html/index.html`、`pdf/全部文档.pdf`，可预览 `index.html` 并打开产物目录
- 「当前产物」区统计文档数、各格式数量、图片数与合并文件大小，点击文件可在浏览器预览

服务只监听 `127.0.0.1`；端口被占用时用 `node tool/ui-server.js --port 7789`，加 `--no-open` 可不自动开浏览器。

### 界面预览

![界面总览](screenshot/ui-overview.png)

1. **导出文档**：链接、输出根目录、并发数、格式选择与目录树勾选集中在一处。
2. **登录凭据**：粘贴 Cookie 后保存，标签显示条目数与是否缺少 `_csrf_token`。
3. **合并文档**：从下拉框选择 wiki 目录，Markdown 目录与合并输出自动填好。
4. **当前产物**：文档数、各格式数量、图片数与合并文件大小。
5. **运行日志**：流水号、进度条、当前文档、耗时实时刷新，支持停止、清屏、导出日志。

![运行与日志](screenshot/ui-log.png)

任务结束后日志会保留完整输出，失败项会在末尾汇总，可导出为 `.log` 文件。

## 命令行（可选）

在仓库根目录执行，适合脚本化或定时任务：

```bash
# 全量下载：自动建 out/wiki/wiki-<流水号>-<名称>/
node tool/feishu-wiki-dl.js --url '<wiki链接>' --cookie cookie.txt --out out/wiki

# 只列出目录清单 JSON（不建目录、不导出），供界面或脚本勾选
node tool/feishu-wiki-dl.js --url '<wiki链接>' --cookie cookie.txt --list

# 只导出选中的文档（wiki_token 逗号分隔），选中项重新编号
node tool/feishu-wiki-dl.js --url '<wiki链接>' --cookie cookie.txt --only '<wiki_token1>,<wiki_token2>'

# 只对已有 md 补下载图片/附件并重建 html（--out 填该 wiki 目录）
node tool/feishu-wiki-dl.js --url '<wiki链接>' --cookie cookie.txt --out 'out/wiki/wiki-20261212-041530-示例' --post

# 生成合并版 md / html / pdf
node tool/build-bundle.js --out 'out/wiki/wiki-20261212-041530-示例'   # 默认读取该目录下的 md/
```

| 参数 | 说明 | 默认 |
|---|---|---|
| `--url` | 空间内任意一篇文档的链接；`--post` 时可省略 | 必填 |
| `--cookie` | cookie 文件路径 | `cookie.txt` |
| `--out` | 导出根目录，自动建 `wiki-<流水号>-<名称>` 子目录；`--post` 时填已有 wiki 目录 | `out/wiki` |
| `--formats` | 格式，可组合 `pdf`、`md`、`html`，如 `pdf,md,html` | `md` |
| `--concurrency` | 同时处理的文档数（1–3，超出按上下限截断） | `2` |
| `--force` | 已存在的文件也重新导出 | 否 |
| `--post` | 在已有 wiki 目录内补图片/附件、重建 html | 否 |
| `--list` | 只输出目录清单 JSON（含 wiki_token），不创建目录、不导出 | 否 |
| `--only` | 只导出选中的文档，wiki_token 逗号分隔，选中项重排编号 | 全部 |
| `--serial` | 运行流水号，用于目录与日志命名 | 当前日期时间 |

## 输出结构

每个 wiki 一个文件夹，文件夹名为 `wiki-<日期时间流水号>-<wiki 名称>`，名称取不到时省略。文件按 wiki 左侧树顺序加全局先序编号（`01-`、`02-`…）后平铺在 `html/`、`md/`、`pdf/` 里，层级由编号体现（合并版目录仍按原层级缩进）；图片与附件按文档存到 `md/assets/<编号-标题>/`。原文档名自带的编号保留，可能出现 `04-01-前端Web开发…`：

```
out/wiki/
  wiki-20261212-033600-JavaWeb + AI(2024)/
    html/                     # 按所选格式生成，编号后平铺，分篇图片内嵌为单文件
      index.html              # 合并版，带左侧目录，引用 ../md/assets/
      01-概述.html
      02-讲义.html
      03-Web开发介绍.html
      ...
    md/
      全部文档.md             # 合并版
      01-概述.md
      02-讲义.md
      03-Web开发介绍.md
      ...
      _tree.json              # 目录清单，合并脚本依赖它
      assets/03-Web开发介绍/
        image-01.png          # 图片按文档分目录
        files/mp3.zip         # 文档附件，md/html 链接已改为相对路径
    pdf/                      # 按所选格式生成，编号后平铺
      全部文档.pdf            # 合并版，含书签目录
      01-概述.pdf
      02-讲义.pdf
      03-Web开发介绍.pdf
      ...
```

`--only` 只导出部分文档时，编号按选中项重新连续编号；`--post` 只更新已有 wiki 目录，不新建根目录。

## 实现要点

- 导出链路：`POST /space/api/export/create/` → 轮询 `/space/api/export/result/<ticket>?token=<obj>&type=<ext>` → 从 `internal-api-drive-stream` 下载 file_token；`type` 固定 `docx`，`file_extension` 决定产物格式
- cookie 写入 Playwright 必须 `httpOnly: false`，否则页面读不到 `_csrf_token`，导出接口返回 403
- 目录树：`tree/get_info` 只返回局部窗口，需对有子节点的节点逐个递归展开再合并（`fetchFullTree`），否则会漏掉折叠的子文档
- 文档 `can_download=false` 时原生导出返回 1002，改由 `extract-dom.js` 逐屏滚动、按 `data-block-id` 收集（飞书长文档是虚拟列表，只渲染可视区域）
- markdown 图片路径含括号和空格，统一用 `md-images.js` 的解析器处理，避免正则截断导致链接失效
- 附件本地化：飞书 md 里附件只剩 `\[文件名\]`，导出时读文档页 SSR 数据里的 `file.token`，下载到 `md/assets/<编号-标题>/files/`，再把 md 与 html 里的链接改写为相对路径
- html：分篇文档把图片内联为 base64；合并版 `html/index.html` 用相对路径引用 `md/assets/`，需与 `md/` 同在一层打开；pdf 由合并 html 打印
- 三种格式各占一个目录：`html/`、`md/`、`pdf/`，assets 与 `_tree.json` 归入 `md/`，`build-bundle.js` 默认读 `md/` 并生成 `md/全部文档.md`、`html/index.html`、`pdf/全部文档.pdf`
- 合并 pdf 通过 CDP `Page.printToPDF` 的 `generateDocumentOutline` 生成书签
- 下载重试：导出文件与图片各最多尝试 3 次，失败后间隔 2s、4s（图片 1s、2s）；单篇文档有失败项时整篇再重试一次，仍失败写入 `_failed.json`
- 每次导出都新建 wiki 目录，同名时追加 `-2`、`-3`，不会覆盖历史目录；目录内清单变化时才把旧 `_tree.json` 备份为 `_tree.json.<流水号>.bak`
- 界面由 `tool/ui-server.js` 提供：静态页面 + JSON 接口，任务通过子进程调用同一套脚本，日志按行流式返回

## Chrome 扩展（可选）

不想装 Node 与 Playwright 时，用浏览器扩展直接导出：

1. 打开 `chrome://extensions`，开启「开发者模式」
2. 「加载已解压的扩展程序」选择 `extension/`
3. 点击工具栏图标打开 `app.html` 标签页，粘贴 wiki 链接，读取目录树并勾选，选择保存目录后开始导出

特点与限制：

- 读取浏览器登录态（`cookies` 权限），不需要 `cookie.txt`
- 目录树勾选规则与界面一致（目录节点级联、读取后默认不勾选、不读取则导出全部），`--only` 的编号重排同样适用
- 导出 md / html / pdf，可合并 md 与 html，不支持合并 PDF（交给 `build-bundle.js`）
- 产物通过目录授权整树写入（File System Access）；页面关闭或刷新后授权失效，需要重新选择目录
- 附件本地化与本地脚本一致；并发默认 2、上限 3；格式默认 md；深色主题
- 无导出权限的文档在扩展里记录失败并跳过，页面提取兜底仍由本地脚本负责

已验证编号、合并、附件链接等模块逻辑与页面资源加载、mock 目录树勾选；真实导出与目录写入尚未实测。细节见 [`extension/README.md`](extension/README.md)。

## 注意事项

- `cookie.txt` 等同账号密码，用完删除，永不入库
- 导出失败清单 `_failed.json` 中的 cookie 与 authorization 已由 `redact.js` 脱敏为 `[已隐藏]`；该文件位于 `out/wiki/` 下，随整个目录一起被 `.gitignore` 排除
- `out/wiki/` 整体不纳入版本控制，导出产物只留在本机；需要归档时另行备份
- 重复导出同一 wiki 会生成新目录，旧目录不会自动清理，确认无用后手动删除
- 部分源文档图片本身导出失败时，对应 md 会留下空图片链接，html 里是空 `src`，需回源文档确认
