# 飞书 Wiki 批量下载

勾选知识库文档，批量导出 Markdown、HTML、PDF，保存图片和附件，并自动合并文档。

支持飞书国内版 `*.feishu.cn`，需要能访问目标 Wiki 的账号。

## 选择使用方式

两种方式任选其一：

| 方式 | 需要准备 | 适合谁 |
| --- | --- | --- |
| **Chrome 扩展（推荐）** | 桌面 Chrome 114+，建议最新版 | 想在浏览器中直接导出 |
| **本地网页** | Node.js 20+、npm、Google Chrome | 想在本机运行网页工具 |

命令行用法见[本地工具说明](apps/local-tool/README.md#cli)。

## 快速开始

先点击本仓库页面的 **Code → Download ZIP**，下载并解压。

### 方式一：Chrome 扩展

1. 在 Chrome 地址栏输入 `chrome://extensions`，开启「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择解压目录中的 `apps/chrome-extension` 文件夹，不要选择 ZIP 或整个项目目录。
3. 打开要导出的飞书 Wiki 页面，从浏览器右上角扩展菜单打开「飞书 Wiki 批量导出」。
4. 如未登录，点击「登录飞书」完成登录。
5. 等待目录加载，勾选文档、选择格式，点击「选择目录」设置保存位置，再点击「开始导出」。

**未勾选时会导出全部文档。** 默认只导出 Markdown，HTML/PDF 需自行勾选。建议先选一两篇试用，导出期间保持侧边栏打开。

更新代码后，在扩展管理页重新加载，再关闭并重开侧边栏。[详细说明与常见问题](apps/chrome-extension/README.md)

### 方式二：本地网页

1. 安装 Node.js 20+ 和 Google Chrome。
2. 在解压后的项目根目录（包含 `package.json` 的文件夹）打开终端，执行：

   ```bash
   npm run setup
   npm run ui
   ```

3. 浏览器会自动打开；也可手动访问 `http://127.0.0.1:7788`。
4. 填写 Wiki 链接，点击「登录飞书」，在弹出的 Chrome 窗口完成登录。
5. 读取目录并至少勾选一篇，设置格式和输出目录，点击「开始导出」。默认格式为 Markdown，默认输出位置为项目内的 `out/wiki/`。

保持终端运行，按 `Ctrl+C` 关闭服务。Windows PowerShell 若无法运行 `npm`，改用 `npm.cmd`。[详细说明与常见问题](apps/local-tool/README.md)

从旧版本更新后，请重新运行一次 `npm run setup`。旧 `tool/` 命令改用根 npm 命令或 `apps/local-tool/` 下的脚本；已有扩展需在 Chrome 中移除旧加载项，重新加载 `apps/chrome-extension/` 并确认登录和目录授权。运行 `npm run migrate-local` 可将根目录旧凭据、登录配置、日志和临时截图收纳到 `.local/`，已有文件不覆盖。

## 界面预览

<details>
<summary>展开查看扩展与本地网页（示例数据）</summary>

<img src="docs/images/chrome-extension-ui.png" alt="Chrome 扩展界面" width="400">

![本地网页界面](docs/images/local-ui.png)

</details>

## 导出结果

每次导出新建 `wiki-<流水号>-<名称>/` 文件夹，流水号默认取当前时间；本地 CLI 可通过 `--serial` 指定。文档按知识库顺序编号，历史目录不覆盖。

| 文件夹 | 内容 |
| --- | --- |
| `md/` | Markdown 分篇、`全部文档.md`、图片和附件 |
| `html/` | HTML 分篇和合并文件 `index.html` |
| `pdf/` | PDF 分篇和合并文件 `全部文档.pdf` |

分篇文件取决于所选格式。扩展选择 PDF 时才生成合并 PDF，本地网页在分篇全部成功后自动合并三种格式。移动 HTML 时，请将 `md/` 和 `html/` 一起移动。

## 使用前了解

- 扩展生成的兜底 PDF 和合并 PDF 是图像版，不能搜索或复制文字。
- 复杂排版或受限内容可能无法完整导出，先用少量文档检查结果。
- 分篇失败时，扩展仅合并成功项。本地网页保留已写文件，失败明细见[本地工具说明](apps/local-tool/README.md#限制与排查)。
- 不要分享 Cookie、浏览器登录配置或未经检查的私有文档。

## 更多信息

- [开发指南](docs/development.md) · [架构与路径边界](docs/architecture.md) · [功能测试](docs/testing.md) · [待办与验收](TODO.md) · [协作约定](AGENTS.md) · [维护说明](CLAUDE.md) · [决策笔记](.agents/notes/)
- 当前设计依据：[唯一应用目录](.agents/notes/implemented/architecture/2026-12-13-single-app-source-layout.md) · [本机数据收纳](.agents/notes/implemented/architecture/2026-12-13-local-runtime-data-directory.md) · [工程门禁与功能回归](.agents/notes/implemented/testing/2026-12-13-engineering-gates-and-functional-regression.md)。
- [反馈问题](https://github.com/sheldonxiun/feishu_wiki_batch_down_sx/issues)：请附所用入口、系统与浏览器版本、复现步骤及脱敏日志。
- 许可证：[MIT](LICENSE)。第三方依赖遵循各自许可证。
