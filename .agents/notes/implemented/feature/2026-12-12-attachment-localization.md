# Agent Note: 文档附件本地化

Status: implemented

## Problem

飞书导出的 md 把附件（zip、pdf 等 file 块）降级成纯文本 `\[mp3.zip\]`，既没有 URL 也没有 token；即使拿到链接，飞书附件也是带签名的临时地址，过期后无法下载。结果归档里只有文件名，附件实际丢失，而附件恰恰常是课程资料、素材包的主体。

## Decision

- **识别**：md 中出现 `\[` 转义占位时才进入附件流程，避免每篇都额外请求页面。
- **取 token**：请求文档页 HTML（`https://<host>/wiki/<wiki_token>`），解析 SSR 数据里的 `"file":{"token":...}`，取 `token/mimeType/size/name`；跳过 `image/*`，图片仍走图片本地化。
- **下载**：`/space/api/box/stream/download/all/<token>/?mount_node_token=<obj>&mount_point=docx_file`，带 cookie 与 referer，复用下载重试；实测返回 `206 application/zip`，文件头为 `PK\x03\x04`。
- **落盘**：`md/assets/<编号-标题>/files/<文件名>`，同名冲突追加 `-2`；已存在且大小一致则跳过。
- **改写**：把 `\[文件名\]` 占位替换为链接，目标路径为 `assets/<编号-标题>/files/文件名`。占位解析用字符串扫描而不是正则——正则 `(?:[^\]|\\.)+` 会把连续两个占位吞成一个（实测）。
- **html**：分篇与合并 html 中的附件链接统一改成 `../md/assets/...`，与图片的相对路径规则一致。
- 文件名写入链接时一次性编码空格、括号、`#` 和 `%` 等字符，避免链接被截断或将字面 `%20` 读为空格。两端只调整 `assets/` 目标的相对前缀，合并时保留远程链接与内联图，不能按文件名猜测本地路径。独立合并根据 `--src` 分别计算到两种产物的相对路径。
- 扩展同步实现：fetch 文档页 HTML 取 token，下载走 `fetchBinary`，写入同一路径。

## Alternatives considered

- **调用 docx blocks 接口拿 file_token** — 最正规。实测 `/space/api/docx/v{1,2,3}/documents/<obj>/blocks` 都返回 HTML 页面而不是 JSON，内部路由不可用。
- **保留远程附件链接** — 实现最省。链接是签名临时地址，归档后会失效，等于没存。
- **从页面 window.DATA 读取** — 数据完整，但 CLI 导出不打开页面，需要为每篇启动一次浏览器页面，成本高；SSR HTML 含同一份数据且能直接 fetch。
- **用正则替换占位** — 代码更短。跨条目误匹配已实测复现，改用逐字符扫描。
- **只处理 md，不改 html** — html 是常用阅读入口，附件链接必须可用。

## Consequences

- **收益**：附件随归档落地，md 与 html 都能直接打开；合并文档里的附件链接同样有效；单篇「Day01-作业」补齐了 31MB 的 3 个压缩包。
- **代价与已知上限**：含附件的文档多一次页面请求（约 1MB）；附件体积直接进入产物（大附件会让归档显著变大）；同名附件会加序号，与原文名略有差异；只处理非图片附件，图片附件仍按图片处理。

## Verification

- CLI 单篇导出「Day01-作业」：下载 `mp3.zip 26.3MB`、`mp4.zip 3.7MB`、`img.zip 0.2MB`，md 中三处占位全部变成 `assets/01-Day01-作业/files/...`。
- 分篇 html：三个附件 href 均为 `../md/assets/01-Day01-作业/files/...`。
- 合并产物：`md/全部文档.md` 保留 `assets/...` 相对链接，`html/index.html` 为 `../md/assets/...`。
- 扩展 `assemble` 单测：分篇与合并的附件链接都重写为 `../md/assets/01-x/files/x.zip`。
