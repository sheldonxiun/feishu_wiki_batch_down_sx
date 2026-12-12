# Agent Note: 产物按格式分目录并按树先序编号平铺

Status: implemented

## Problem

导出产物在旧结构里把 md、html、pdf 三种格式混放在同一层，并按 wiki 树建子目录。三个问题随文档量放大：

- 找一篇文档要先记住它在树里的路径，目录层级随标题变化而漂移，脚本、界面、迁移工具各自拼路径，容易不一致。
- 同名文档出现在不同父目录时文件名会重复，按扩展名批量处理必须带目录上下文。
- 三种格式无法独立打包分发；图片在 `assets/` 与内嵌 html 中各存一份，来源不唯一。

## Decision

每个 wiki 目录固定三个格式目录，文件按 wiki 树先序加全局编号后平铺：

```
wiki-<流水号>-<名称>/
  html/   index.html（合并版）+ 01-概述.html … 52-xxx.html
  md/     全部文档.md（合并版）+ 01-概述.md … + assets/ + _tree.json
  pdf/    全部文档.pdf（合并版）+ 01-概述.pdf …
```

关键契约：

- **编号**：`flattenTree` 按先序遍历发号，`String(++seq).padStart(2, '0')`，目录与文档不再共用编号；`base = 编号-标题`，因此 `base` 全局唯一，文件名全局唯一。
- **平铺**：文件系统不再表达层级；层级只由编号顺序和 `_tree.json` 的 `depth` 表达。合并版标题层级与侧栏缩进仍读 `depth`。
- **图片唯一源**：`md/assets/<base>/image-NN.png`。分篇 md 引用 `assets/<base>/<name>`；合并 md 同在 `md/` 根，引用不变；合并 html 在 `html/`，引用 `../md/assets/<base>/<name>`。
- **`_tree.json` 位置**：`md/_tree.json`，`build-bundle.js` 默认 `--src=<out>/md`，合并产物分别写回 `md/`、`html/`、`pdf/`。
- **目录清单与格式选择**：CLI 无论选择哪种格式，都在写清单前创建 `md/`。仅选 HTML 或 PDF 时，`md/` 可只有清单和所需资源，不代表已保存 Markdown 正文；合并脚本仍需要 Markdown 分篇作为来源。
- **本地界面契约**：服务端从本次任务目录扫描 `md/`、`html/`、`pdf/` 与资源，页面显示分类统计并提供打开目录；无历史目录下拉或 HTML 预览。CLI `--post` 仍校验 `md/_tree.json`。扩展复用目录与编号，但不写该清单，见[扩展产物契约](2026-12-12-chrome-extension-shares-output-contract.md)。
- **PDF 打印**：`Page.printToPDF` 打开 `html/index.html`，相对路径依赖 `../md/assets`，因此 `md/` 与 `html/` 必须同层。

## Alternatives considered

- **保留树形子目录、只加编号前缀** — 让路径仍能体现层级，人工浏览直观。但目录名随标题改名而漂移，深层路径超过 Windows 260 字符风险，且编号已经全局唯一，目录层级对脚本没有增量信息。
- **每层独立编号（01、02 重新开始）** — 同级排序更短。但跨目录出现大量重号，无法只凭文件名定位，也无法用排序还原整棵树的顺序。
- **只给文件编号、目录名保持原样** — 兼顾层级与唯一性。但目录与文件仍要维护两套命名，迁移与引用路径更复杂，收益不足以抵消。
- **保持单目录混放（旧 `分篇/`）** — 改动最小。但三种格式无法独立打包，按格式清理或分发必须带整棵树。

## Consequences

- **收益**：文件名全局唯一，可直接 `ls`、排序、grep 定位；可按格式浏览和清理；分发合并 HTML 时仍需携带 `md/assets/`；图片与目录清单集中在 `md/`，合并与补图脚本只认一个源。
- **代价与已知上限**：标题自带的编号会叠加成 `04-01-前端Web开发…`；重新导出时编号按树顺序整体重算，不保证与旧目录同名，历史产物无法逐文件对比；`md/` 与 `html/` 分离后，单独拷走 `html/` 会失去图片（合并 html 用相对路径）。编号按 `padStart(2, '0')` 补零，文档超过 99 篇时 `100-` 与 `99-` 的字典序会倒置，遍历脚本必须按编号数值排序而不是直接 `sort`（原验证样本 52 篇不受影响）。

## Verification

- 52 篇分篇编号 01–52 连续无重复，`md/` 下除 `assets/` 外无子目录。
- 53 个 md（52 分篇 + 合并版）共 2034 个图片链接全部可解析，`md/assets` 实存 1016 张。
- 清理前实测：`html/index.html` 用 Chrome 打开时 1016 张图片全部 `naturalWidth > 0`；合并 PDF 918 页、132.7 MB。`html/` 与 `pdf/` 已于 2026-12-12 删除，当时仅保留本机 `md/`（当前整个 `out/wiki/` 不入库），需要时用 `tool/build-bundle.js --out <wiki目录>` 重建。
- 复核命令：`node tool/build-bundle.js --out '<wiki目录>'`，再用 `md-images.js` 的 `mapImageLinks` 解析各 md 校验绝对路径存在。
