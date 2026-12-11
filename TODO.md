# 开发任务

## 可视化界面

- [x] 新增 `tool/ui-server.js`：本地 HTTP 服务，封装导出与合并任务、日志流、cookie 管理
- [x] 新增 `tool/ui/index.html`：配置表单、进度条、实时日志、产物预览
- [x] 增加 `tool/start-ui.bat` 与 npm 脚本，更新 README
- [x] 本地启动验证界面与任务流
- [x] 补充界面截图与使用说明
- [x] 运行流水号（日期时间）用于目录、日志与备份命名
- [x] 每个 wiki 独立目录 `wiki-<流水号>-<名称>`，产物不共用
- [x] 迁移现有产物到独立目录并同步文档、截图
- [x] 更新 README 目录结构说明与文档索引

## 产物按格式分目录

- [x] `feishu-wiki-dl.js` 输出改为 `html/`、`md/`、`pdf/`，assets 与 _tree.json 归入 `md/`
- [x] `build-bundle.js` 从 `md/` 读取，合并件分别写入三个目录，图片相对路径按各自目录计算
- [x] 界面与服务端适配新路径：下拉目录、`--post` 校验、产物统计、预览入口
- [x] 迁移现有 wiki 产物并重新生成合并文档，验证图片与 PDF
- [x] 更新 README 与 tool/README 的目录结构与参数说明
- [x] 验证：新目录下 md 1016 个图片链接全部存在，html 1016 张全部加载，PDF 918 页

## 分篇顺序编号

- [x] `flattenTree` 按 wiki 树先序给目录与文件加全局编号（01-、02-…）
- [x] 迁移现有产物：重命名 md/html/pdf/assets，重写 md 图片路径与 _tree.json
- [x] 重新生成合并件并验证图片、PDF
- [x] 更新 README / tool/README 的命名与结构示例
- [x] 验证：编号后 52 篇分篇文件齐全，md 2034 个链接全部存在，html 1016 张全部加载，PDF 918 页

## 分篇扁平化

- [x] `flattenTree` 用全局编号做 base，不再按树建子目录
- [x] 迁移现有产物：md/html/pdf 展平到各自根目录，assets 改为 `assets/<编号-标题>/`
- [x] 重写分篇 md 的图片相对路径并更新 _tree.json
- [x] 重新生成合并件并验证图片、PDF
- [x] 更新 README / tool/README 的结构示例
- [x] 验证：扁平后 52 篇分篇齐全，md 2034 个链接全部存在，html 1016 张全部加载，PDF 918 页
- [x] 按新命名重建 `html/index-单文件.html`：1016 张图片内嵌，侧栏 52 项
- [x] 单文件校验：1016 张与源文件 sha256 全一致，无外部引用
- [x] 统计产物体积（834.7MB，同一批图片存 5 份），确定清理方案
- [x] 清理产物：删除 `html/`、`pdf/`，释放约 685MB，保留 `md/`

## Chrome 扩展

- [x] 新增 `extension/`：MV3 清单、控制台页、background 打开标签
- [x] 复用编号命名与产物结构：`lib/naming.js`、`lib/assemble.js`、分篇 html 图片内嵌
- [x] 浏览器登录态鉴权：读取 `_csrf_token`/`session`，目录树接口仅需 wiki_token
- [x] File System Access 目录写入：`lib/writer.js`
- [x] 逻辑与页面验证：编号、图片链接、合并 nav/路径、资源加载
- [ ] 手动验证真实导出、图片下载与目录写入，确认 403/Referer 行为
- [x] 控制台样式对齐 voice-clone 设计 token（深色暖灰、吸顶栏、橙色主按钮），未改逻辑

## 勾选导出与主题统一

- [x] CLI 新增 `--list`（输出清单 JSON）与 `--only`（按 wiki_token 过滤并对选中项重排编号）
- [x] 本地界面新增「读取目录树」面板：级联勾选、全选/清空、未读取默认全部
- [x] 扩展新增同款面板，复用 `loadTree` 与 `renumber`
- [x] 两端主题对齐 voice-clone：深色暖灰、橙色主操作、吸顶头、8px 圆角
- [x] 验证：`--only` 导出 2 篇编号 01/02；本地树 52 节点级联；扩展 mock 3 节点级联
- [x] 目录树读取后默认不勾选，两端一致；验证读取 52 节点为 0、全选 52
- [x] 失败清单脱敏：新增 `tool/redact.js`，`_failed.json` 与控制台日志隐藏 cookie/authorization，旧文件已清理
- [x] 默认并发降为 2；导出文件与图片下载各加 3 次退避重试；单篇失败整篇重试一次
- [x] 并发上限统一为 3（CLI/界面/扩展/服务端 clamp），启动日志打印实际并发
- [x] 导出格式默认只勾选 Markdown（两端 + CLI 默认），验证界面与 CLI 产物
- [x] 界面隐藏「强制重导」「仅补图片」两个开关（CLI 保留 --force/--post），文档同步
- [x] 附件本地化：从 SSR 数据取 token，下载到 `md/assets/<base>/files/`，md/html/合并链接改写（CLI + 扩展）
- [x] 全面校对根 README / tool README / extension README，核对扩展可加载（manifest 与引用文件齐全）
