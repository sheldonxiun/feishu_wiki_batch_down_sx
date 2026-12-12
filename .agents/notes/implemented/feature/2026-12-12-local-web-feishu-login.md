# Agent Note: 本地网页复用飞书登录窗口

Status: implemented

> 登录与身份验证决定继续有效；当前源码入口见[唯一应用目录](../architecture/2026-12-13-single-app-source-layout.md)，凭据位置及旧路径回退见[本机数据收纳](../architecture/2026-12-13-local-runtime-data-directory.md)。

## Problem

本地网页原先要求用户从浏览器 Network 面板复制完整 Cookie，再手动保存到 `cookie.txt`。这与 Chrome 扩展直接引导飞书登录的操作不一致，也容易把会话凭据粘贴到错误位置。网页端还需要明确只有“开始导出”入口，不能让用户在页面上单独发起合并。

## Decision

本地服务通过 `apps/local-tool/lib/feishu-login.js` 管理登录流程。用户填写有效的飞书 Wiki 链接并点击“登录飞书”后，服务默认使用独立的持久化 Chrome 配置 `.local/feishu-login-profile/` 打开云文档登录入口（`app_id=2`、`query_scope=all`，回跳目标 Wiki）。启动前尝试安全迁移旧配置，迁移失败时保留旧路径。服务每 2.5 秒读取登录窗口对目标 Wiki 生效的 Cookie，并带 `_csrf_token` 调用 `/space/api/user/`；只有接口确认非匿名身份时才把 Cookie 写入仓库的 `.local/cookie.txt`。登录等待最多十分钟，用户可取消，窗口关闭或服务退出会结束流程；Cookie 值不返回前端、不写入日志。

网页移除手动粘贴 Cookie、Cookie 文件路径和独立合并控件，保留登录入口、输出根目录、文档选择、开始导出与停止；登录状态位于配置区上方。导出服务仍在分篇完成后自动执行既有合并阶段；CLI 的 `--cookie` 与服务端 `/api/bundle` 保留给脚本和已有产物维护，不作为网页按钮展示。

服务在 `/api/state` 与 `/api/logs` 请求中限频检查当前 Wiki 的已保存会话，同一目标最短间隔十秒；身份接口确认失效（如 `code 5`）时显示未登录，网络故障或无法判断时保留原状态。旧校验响应不能覆盖新登录结果。

下载统计只显示本次发起或接续的运行任务，初始全部为 0，不混入历史目录。失败明细仍由导出流程写入 `_failed.json`。

## Alternatives considered

- 继续要求手动复制 Cookie：改动最小，但操作与扩展不一致，且用户容易泄露或粘贴错误凭据。
- 复用用户当前 Chrome 的默认配置：可以直接看到已有登录态，但可能与用户正在运行的 Chrome 实例锁冲突，也无法隔离本地工具的会话；因此使用项目内独立持久化配置。
- 仅检测 Cookie 存在就判定登录成功：响应更快，但残留或半建立的会话可能误报；因此必须通过云文档身份接口确认非匿名用户。
- 删除 CLI 合并接口：可以彻底收窄入口，但会破坏已有脚本和历史产物修复；因此只从网页隐藏独立入口。

## Consequences

网页端首次使用需要在独立窗口完成一次飞书认证，认证成功后不再需要复制 Cookie。`.local/` 下的登录配置和 `cookie.txt` 都是本机文件，不入库；服务重启后仍可复用已保存 Cookie，登录失效时用户重新点击按钮即可。Chrome 无法启动、登录窗口被关闭、身份接口不可达或超过十分钟时，页面显示失败状态，不能开始依赖该会话的导出。CLI 与扩展的既有鉴权方式保持兼容。

## Verification

- 初次实现时，旧路径 `tool/tests/feishu-login.test.cjs` 的 4 项测试通过，覆盖目标链接、身份判定、Cookie 验证、保存时机、取消与超时；Chrome 扩展当时的 11 项回归通过。当前本地登录测试入口为 `node --test apps/local-tool/tests/feishu-login.test.cjs`，完整回归使用根命令 `npm test`；历史数量不代表当前测试总数。
- 本地页面脚本与服务端语法检查通过；Playwright 打开运行中的页面无脚本异常，页面不存在手动 Cookie 控件或独立合并按钮。
- HTTP 检查确认页面返回 200、缺少本地来源标记的登录请求返回 403，Chrome 配置目录静态请求返回 404；`git diff --check` 通过。真实账号认证仍需在本机 Chrome 窗口中手动验收。

- 文档复核（2026-12-13）：以上会话重验与统计事实由当前代码确认。原文件三段文字已损坏为问号，无法恢复原文或历史验证细节，不据此补写测试结论。
