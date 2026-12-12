# Agent Note: 失败清单脱敏，避免 Cookie 落盘

Status: implemented

## Problem

导出失败时，Playwright 的异常信息会带上完整请求头，CLI 把 `e.message` 原样写进产物根目录的 `_failed.json`，也打进控制台与界面日志。错误文本里的 `cookie:` 行包含 `session`、`_csrf_token`、`passport_app_access_token` 等凭据；该文件既不在 `.gitignore` 中，也不随产物清理，提交、备份或转发都会等同泄露账号。

## Decision

- `apps/local-tool/lib/redact.js` 逐行把 `cookie` / `set-cookie` / `authorization` 头的值替换为 `[已隐藏]`，清除 ANSI 转义，再兜底替换 `session`、`session_list`、`passport_app_access_token`、`_csrf_token`、`swp_csrf_token` 的键值；`referer` 与 URL 保留，便于定位。
- `feishu-wiki-dl.js` 在写 `_failed.json` 与打印失败汇总前统一调用 `redact`，控制台与界面日志同样得到脱敏结果。
- 附件下载、Markdown 下载、正文提取和格式转换的中间错误日志也经过 `redact`，不能仅在最终汇总时处理；[功能回归](../testing/2026-12-13-engineering-gates-and-functional-regression.md)使用带凭据的下载异常验证标准输出与失败清单均不包含原值。
- 已存在的 `_failed.json` 就地脱敏，保留失败标题与错误首行，去掉请求头细节。
- `.gitignore` 通过忽略整个 `out/wiki/` 排除默认产物内的失败清单；自定义输出目录仍需单独检查是否入库。脱敏不依赖忽略规则。

## Alternatives considered

- **只把文件加入 `.gitignore`** — 实现最小。但明文凭据仍在本机，截图、备份、压缩包都可能带出去，且不影响日志打印。
- **失败时不写文件、只在日志提示** — 彻底断开落盘。但用户无法在导出结束后回看哪些文档失败，重试需要自己数目录。
- **整段错误替换成固定文案** — 最安全。丢失错误类型与下载 URL，无法区分网络抖动、权限不足还是超时。
- **在 Playwright 层关闭请求头日志** — 依赖上游行为，版本升级可能失效，且无法覆盖其他异常路径。

## Consequences

- **收益**：失败记录不再包含已知凭据字段，可随产物目录归档；错误类型、下载 URL、referer 仍可用于定位，本机 `_failed.json` 从约 12 KB 降到 2 KB。
- **代价与已知上限**：排查看不到请求头细节，鉴权类问题只能靠复现；脱敏基于头名与已知凭据键，若将来引入新的自定义鉴权头，需要同步补进 `redact.js` 的列表。

## Verification

- `redact` 样例：含 ANSI 的 `- cookie: session=…` 行被替换为 `- cookie: [已隐藏]`，无 ANSI 残留，`referer` 行保留。
- 真实 `_failed.json`：`session=`、`_csrf_token=`、`passport_app_access_token=` 均不再出现，文件体积 12543 → 2130 字节。
- 初次验证的 `git check-ignore` 命中失败清单专用规则；当前由覆盖整个 `out/wiki/` 的规则承接。
