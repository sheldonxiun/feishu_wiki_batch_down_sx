# 本地工具

提供网页控制台和 CLI，按飞书 Wiki 目录导出 Markdown、HTML、PDF。Chrome 扩展的安装见[扩展说明](../chrome-extension/README.md)。

## 安装与启动

需要 Node.js 20+、npm 和本机 Google Chrome；建议使用仍受支持的 Node.js LTS。当前依赖要求 Node.js 20 或更高版本。

先下载并解压仓库，或通过 Git 克隆，然后在仓库根目录执行：

```bash
npm run setup
npm run ui
```

默认仅监听 `http://127.0.0.1:7788`，自动打开浏览器；完成依赖安装后，Windows 也可双击 `apps/local-tool/start-ui.bat`。更换端口或禁止自动打开：

```bash
npm run ui -- --port 7789 --no-open
```

桌面双栏展示，窄屏自动调整为单栏。也可在 `apps/local-tool/` 内运行 `npm ci`、`npm run ui`；开发检查见[开发说明](../../docs/development.md)。程序使用已安装的 Chrome，无需额外下载 Playwright 浏览器。

源码、运行入口及依赖锁文件统一位于 `apps/local-tool/`，旧 `tool/` 目录已移除。从旧版本更新后，请重新运行一次根目录的 `npm run setup`，将依赖安装到新位置。

## 登录与网页操作

1. 启动本地网页，填写目标 Wiki 链接。
2. 点击“登录飞书”，在弹出的独立 Chrome 窗口完成账号、扫码或企业验证。
3. 服务会读取该登录窗口的会话 Cookie，并调用云文档身份接口确认登录成功；验证通过后自动保存到仓库的 `.local/cookie.txt`，页面不会显示 Cookie 内容。
4. 登录成功后读取目录并勾选文档，设置输出根目录、格式及并发数，开始导出。

未读取目录时默认导出全部；读取后默认不勾选，至少选一篇才能开始。并发默认 2，上限 3；分篇全部成功后自动合并 Markdown、HTML、PDF。网页端不显示独立的合并文档功能；合并所需的分篇 Markdown 自动保存，停止或进程异常时不继续合并。

“下载统计”显示本次任务的文档、格式、资源及失败数量，初始为 0；可点击“打开目录”查看文件。页面不提供历史目录选择或 HTML 预览。

登录窗口默认使用仓库内独立的 `.local/feishu-login-profile/` 配置，Cookie 仅保存在本机。窗口关闭后可重新发起登录；等待超过十分钟会自动结束。本地服务会限频重验已保存会话，明确失效后提示重新登录，网络故障不直接判为退出。

### 读取目录树报错

- **连接飞书被拒绝（EACCES）**。检查运行服务的 Node.js 进程是否允许联网。若原服务仍在运行，可在允许联网的终端执行 `npm run ui -- --port 7789`，在新端口打开的页面重试。
- **飞书登录已失效**。在本地网页点击“登录飞书”或“重新登录”，完成验证并等到页面显示“已登录”，再点“读取目录树”。“本机已保存”只表示存在登录凭据。

## CLI

先通过本地网页完成登录，再从仓库根目录执行以下命令。将示例域名、Wiki token 和输出目录替换为实际值；示例链接不指向真实知识库。

```bash
# 导出全部，默认 Markdown
node apps/local-tool/feishu-wiki-dl.js --url "https://example.feishu.cn/wiki/WIKITOKEN" --cookie .local/cookie.txt --out out/wiki

# 只读目录，输出 JSON，不导出
node apps/local-tool/feishu-wiki-dl.js --url "https://example.feishu.cn/wiki/WIKITOKEN" --cookie .local/cookie.txt --list

# 导出指定篇目并重新连续编号
node apps/local-tool/feishu-wiki-dl.js --url "https://example.feishu.cn/wiki/WIKITOKEN" --only token1,token2 --formats md,html,pdf

# 修复已有产物的图片、附件与 HTML
node apps/local-tool/feishu-wiki-dl.js --url "https://example.feishu.cn/wiki/WIKITOKEN" --cookie .local/cookie.txt --out "out/wiki/已有Wiki目录" --post

# 合并已有本地产物
node apps/local-tool/build-bundle.js --out "out/wiki/已有Wiki目录"
```

`--only` 的 token 可从 `--list` 输出的 `entries[].wiki` 获取，选择顺序按目录树决定。CLI 的相对路径以当前工作目录为准；网页服务的相对路径始终以仓库根目录为准。含空格的参数用引号包裹。

CLI 的 `--formats` 可单独选择 `html` 或 `pdf`；目录清单仍保存在 `md/_tree.json`。需要后续合并时请同时选择 `md`，网页会自动补上 Markdown。`--post` 必须提供有效 Wiki 链接和 Cookie，并会重新读取远程目录；它不是离线修复命令。

| 参数 | 用途 | 默认 |
| --- | --- | --- |
| `--url` | Wiki 内任意文档链接，含 `--post` | 必填 |
| `--cookie` | Cookie 文件 | 当前工作目录下优先 `.local/cookie.txt`，其次旧 `cookie.txt` |
| `--out` | 输出根目录；`--post` 指定已有 Wiki 目录 | `out/wiki` |
| `--formats` | 逗号分隔 `md,html,pdf`，可单选 | `md` |
| `--concurrency` | 并发文档数，范围 1–3 | `2` |
| `--only` | 逗号分隔的 Wiki token | 全部 |
| `--list` | 只输出目录 JSON | 关闭 |
| `--force` | 重新处理已存在文件 | 关闭 |
| `--post` | 修复已有 Markdown 的资源与 HTML | 关闭 |
| `--serial` | 输出目录与日志的流水号 | 当前时间 |

## 产物

公共结构见[项目说明](../../README.md#导出结果)。本地版还生成：

- `md/_tree.json`：目录清单，合并脚本依赖它。
- `_failed.json`：有失败时写入本次 Wiki 根目录的失败清单，已脱敏。

合并文件为 `md/全部文档.md`、`html/index.html`、`pdf/全部文档.pdf`。合并命令的 `--out` 指向具体 Wiki 目录，默认值为 `out`；`--src` 默认读取该目录下的 `md/`，也可显式指定其他 Markdown 源目录，但仍需 `_tree.json`。扩展产物缺少该清单，不能直接交给本地合并脚本。

网页在分篇全部成功后自动合并。CLI 导出后需自行执行合并命令。合并不需要 Cookie，但生成 PDF 仍需要本机 Chrome。

## 限制与排查

- 目录读取直接请求接口；完整导出使用本机 Chrome。禁止导出时尝试页面提取。
- 登录失效：点击“登录飞书”重新完成认证；若登录窗口打不开，确认本机 Chrome 可启动且没有被其他进程锁定登录配置。
- CLI 拒绝空格式、未知格式和缺值的 `--only`。导出全部时请省略 `--only`。
- 分篇重试仍失败时，CLI 返回非零退出码，网页不再自动合并。查看 `_failed.json` 后重试。`--post` 只处理 Markdown 和 HTML，保留未重试的 PDF 失败记录。旧失败记录按标题和格式匹配，有同名文档时请逐篇核对。
- 合并标题统一为“飞书 Wiki”。清单为空、正文缺失或全为空白时，合并在写入前停止，保留旧版合并文件。
- 标题和附件名中的空格、括号、`#` 和 `%` 只在链接中编码。指定不同的 `--src` 和 `--out` 时，合并文件仍引用源目录的 `assets/`，请保留源目录。
- 超过 99 篇时应按数值编号排序，不依赖文件名字典序。
- 重复导出会新建目录，不会自动清理历史产物。

## 凭据与反馈

`.local/cookie.txt` 与 `.local/feishu-login-profile/` 含登录信息，不要提交或分享。`.local/` 统一收纳凭据、登录配置、日志和临时截图，整个目录不入库；默认 `out/wiki/` 仍保持原位置并忽略。自定义 Cookie 文件或输出目录须自行检查。

旧根目录 `cookie.txt`、`.feishu-login-profile/` 继续兼容。关闭登录窗口后运行 `npm run migrate-local` 收纳旧数据；目标已存在时不覆盖，文件占用或移动失败时保留旧路径供继续使用。显式使用旧 `--cookie cookie.txt` 的命令在迁移后仍可读取新位置，不要手动合并浏览器配置。

反馈问题时提供 Node.js、Chrome 和系统版本、所用入口、脱敏错误与复现步骤；不要上传 Cookie、完整浏览器配置或未经检查的私有文档。
