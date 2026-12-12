# Agent Note: 扩展用 DNR 注入 Referer 才能调导出接口

Status: implemented

## Problem

扩展里 `fetch` 无法设置 `Referer`（浏览器禁止的请求头），而飞书的 `/space/api/export/create/` 会校验来源，直接返回 `403 referer check fail`。实测同一请求用 Playwright 的 APIRequestContext 带上 referer 就返回 `code 0` 与 ticket，说明 cookie 与账号都正常，缺的只是这个头——扩展因此完全无法导出。

## Decision

- `manifest.json` 增加 `declarativeNetRequestWithHostAccess` 权限。
- 在读取目录树/开始导出前注册会话级规则（id 9001）：条件为当前飞书域名、资源类型 `xmlhttprequest`，动作为把 `referer` 设为当前 wiki 页地址、`origin` 设为该域名。
- 规则随扩展会话存在，切换域名时按新 session 重新注册；`fetch` 里仍保留 referer 字段，浏览器会忽略，真正生效的是 DNR。

## Alternatives considered

- **手动设置 Cookie 请求头** — Cookie 同样是 forbidden header，无法写。
- **把请求放到飞书页面上下文执行** — 需要为用户每篇文档打开标签页，且受 CORS 与页面生命周期影响，成本远高于一条 DNR 规则。
- **改用 chrome.downloads 直接下载** — 下载同样走浏览器网络栈，仍缺 referer；而导出创建接口必须先成功。
- **依赖飞书放宽校验** — 不可控，且今天不校验不代表明天不校验。

## Consequences

- **收益**：扩展能正常创建导出任务，完整跑通 1 篇含附件（30MB）的导出；规则只作用于该域名的 XHR，不影响浏览其他站点。
- **代价与已知上限**：多一项权限，安装时提示会变长；当前每次读取树/开始导出时按当前目标刷新会话级规则，不能把 Service Worker 重启视为规则失效；若飞书后续改为校验其他头（如 `x-request-id`），需要同步补充。

## Verification

- 对照实验：同一 `export/create` 请求，APIRequestContext（带 referer）返回 200 与 ticket；扩展页 `fetch` 在加规则前返回 403 `referer check fail`，加规则后返回 200。
- 端到端：Chromium 加载扩展，勾选 1 篇「Day01-作业」，导出 md、4 张图片、3 个附件（`mp3.zip` 26.3MB、`mp4.zip` 3.7MB、`img.zip` 0.2MB）、分篇 html 与合并 md/html，日志「完成：文档 1，文件 7，图片 4，失败 0」。
- 产物链接：分篇与合并 html 的附件 `href` 均为 `../md/assets/...`，图片在分篇 html 中为 `data:image/png;base64`。
