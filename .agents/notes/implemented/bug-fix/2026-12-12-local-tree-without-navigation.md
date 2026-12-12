# Agent Note: 本地目录读取解除页面导航依赖

Status: implemented

## Problem

本地「读取目录树」通过 CLI 启动 Chrome，等待 Wiki 页面 `domcontentloaded`，再嗅探目录请求取得空间信息。页面导航失败会使本可独立调用的目录接口不可用；服务端截取 stderr 最后两行，又把真正的异常替换成带 ANSI 的 `Call log`。

## Decision

本地以 Chrome 插件已验证的接口调用方式为基准：从 HTTPS 飞书 Wiki 链接提取域名和 token，直接请求 `tree/get_info?wiki_token=...`，保留已有递归展开、排序、编号及清单 JSON。`--list` 仅创建携带 Cookie 的 Playwright APIRequestContext，不启动 Chrome；完整导出使用浏览器上下文的请求客户端读取同一目录，后续本地导出能力保持原有实现。请求单次超时 30 秒，读取结束或失败都释放上下文。

CLI 继续使用用户指定的 Cookie 文件，网页端则由本地登录窗口自动保存该文件；插件继续使用浏览器登录态。本次不把插件的侧边栏、目录授权与导出实现移植到本地。服务端优先显示 CLI 的 `ERROR:` 首行，清除 ANSI、隐藏凭据，并为子进程总超时提供中文提示。CLI 顶层异常同样使用 `redact`，避免直接验证时输出请求凭据。

## Related notes

- [扩展复用产物契约](../architecture/2026-12-12-chrome-extension-shares-output-contract.md)：部分重叠，复用其已验证的无 `space_id` 目录请求方式，保留原架构决定。
- [按目录树勾选导出](../feature/2026-12-12-selective-export-by-tree.md)：部分重叠，清单字段及勾选规则沿用原决定。
- [失败信息脱敏](2026-12-12-redact-failed-export-cookies.md)：部分重叠，复用脱敏函数并扩展到 CLI 顶层与目录错误提示。
- 活跃笔记检索未发现需要废弃的页面导航提案；扩展侧边栏与无权限导出笔记属于其他流程。

## Alternatives considered

- 延长页面导航超时或遇错继续嗅探：改动较小，但依然依赖页面渲染和请求时机；目录接口已在扩展中验证可直接调用，因此不保留导航前置条件。
- 仅修改错误提示：能显示真正根因，但无法恢复用户的目录读取。

## Consequences

目录读取不再受页面导航或 Chrome 启动影响，完整导出的目录发现也使用同一调用方式。仍需有效 Cookie、目录访问权限和可达网络；直接调用并不继承用户正在使用的 Chrome 配置。现有子节点读取失败时继续处理的策略保持原状，局部目录接口故障仍可能造成清单不完整。

## Verification

- 真实测试 Wiki 链接返回测试知识库的 249 个节点；公开记录省略租户、文档地址及知识库名称。沙箱内请求被 EACCES 阻止，经授权在沙箱外验证成功。
- 回归检查覆盖目录递归、无 Chrome 启动、上下文释放、接口错误和服务端多行异常的根因显示。
- 本地服务在 7789 端口通过 `POST /api/tree` 实测成功，返回 249 个节点，耗时 19.6 秒；无效域名返回可读的 Wiki 链接提示，不含 ANSI 或 `Call log`。旧 7788 服务因进程终止被自动审批策略拒绝而保留，新端口运行修复版本。
