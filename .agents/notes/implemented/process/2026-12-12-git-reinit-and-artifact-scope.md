# Agent Note: 重建 Git 仓库并限定产物入库范围

Status: implemented

> 历史记录：本文保留当时的仓库重建原因和验证结果，不代表当前入库或推送规则。当前 `.gitignore` 忽略整个 `out/wiki/`，Git 操作遵循根目录 `AGENTS.md`，不得沿用下文历史强推命令。

## Problem

旧仓库 `.git` 达 757 MB。历史里包含每次导出生成的 PDF（76 MB 起）与合并 html，一次 PDF 重建就产生整文件 diff，仓库无法快速克隆，也让后续任何历史操作成本失控。

## Decision

2026-12-12 将仓库重置为单条初始提交，并明确产物入库边界：

- 历史重建方式：`git checkout --orphan initial` → `git add -A` → `git commit` → 删除旧 `main` → 重命名分支 → `git reflog expire --expire=now --all` → `git gc --prune=now`。直接移动或删除 `.git` 因文件被占用失败，orphan + gc 是等效手段。
- 入库范围：只收 `out/wiki/*/md/`（含 `assets/` 的 1016 张图片，共约 148 MB）与代码、文档；`html/`、`pdf/` 由 `.gitignore` 的 `out/wiki/*/html/`、`out/wiki/*/pdf/` 忽略。
- 当时状态：基线提交 `b3766e2`（1087 个文件），随后的笔记提交 `924310a` 只新增 `.agents/` 与文档，产物范围不变；`.git` 152 MB，`git fsck --strict --full` 通过。
- 旧历史以 `git bundle` 备份于仓库外，经确认后已删除，不保留第二份历史。

## Alternatives considered

- **保留历史、仅删除大文件** — 需要 `git filter-repo` 重写全部提交，且远端若已存在旧对象，克隆体积不会立刻下降。历史里没有需要保留的代码演进，重写成本高于收益。
- **全量产物入库** — 便于从仓库直接取产物。但 html 与 pdf 每次重建都是数百 MB 的二进制 diff，与"仓库可克隆"直接冲突。
- **`out/` 完全移出版本控制** — 仓库最小。但 md 与图片是唯一可长期复用的产物，完全移出会让"代码对应哪版文档"无法回溯；图片总量 148 MB 仍可接受。
- **继续维持旧仓库并加 `.gitignore`** — 新文件不再入库，但 757 MB 历史仍在，克隆成本不变。

## Consequences

- **收益**：仓库从 757 MB 降到 152 MB；html/pdf 重建不再进入 diff；提交边界清晰，只有约定内的文件会被跟踪。
- **代价与已知上限**：远端 `origin` 仍指向 GitHub 的旧历史，同步需要 `git push -f`，且未执行；md 中的 148 MB 图片仍使克隆偏重；重新导出会整体替换 md 与图片，git 无法按文档粒度展示差异。触发重访的信号：需要按文档粒度追踪变更，或需要把产物托管到对象存储时。

## Verification

- `git log --oneline` 只有 `b3766e2`；`git status --porcelain` 为空。
- `git fsck --strict --full` 退出码 0，`git count-objects -vH` 显示 pack 143.49 MiB。
- `git check-ignore -v` 对 `out/wiki/*/html/index.html`、`out/wiki/*/pdf/全部文档.pdf` 命中 `.gitignore` 第 6、7 行。
