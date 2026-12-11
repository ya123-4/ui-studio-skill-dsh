# 第三方来源与许可证声明

本包代码（`lib/`、`tests/`、根配置文件）以 MIT 发布，版权人：ui-studio-skill-dsh contributors，全文见 `LICENSE`。

skill 正文分三类来源。**每个文件的实际来源以 `PROVENANCE.json` 为准**，本文件按来源逐条说明。

---

## 1. oil-oil/oil-ui

- 仓库：`oil-oil/oil-ui`（v0.29.1）
- 许可证：MIT，`Copyright (c) 2026 oil-oil`
- 允许：复制 `shoot.mjs` / `chrome.mjs` 并保留版权头；把 references 改编成中文可执行手册
- 禁止：复制其 pro 版推广内容、联网版本检查、推荐弹窗与环境变量开关

### 原样复制（verbatim，未改逻辑，仅加来源注释头）

| 本包文件 | 上游文件 |
|---|---|
| `skills/ui-design/scripts/shoot.mjs` | `scripts/shoot.mjs` |
| `skills/ui-design/scripts/chrome.mjs` | `scripts/chrome.mjs` |

两个文件头部保留了上游仓库名、版本、许可证与版权人。脚本内的 CLI 与行为未改动；本包的 `/ui-shot` 命令只是原样透传参数。

### 提炼改编（adapted，中文重写，非逐段翻译）

| 本包文件 | 上游文件 |
|---|---|
| `skills/ui-design/references/visual-language.md` | `references/visual-language.md` |
| `skills/ui-design/references/motion.md` | `references/motion.md` |
| `skills/ui-design/references/scroll-narrative.md` | `references/scroll-narrative.md` |
| `skills/ui-design/references/media.md` | `references/media.md` |
| `skills/ui-design/references/layout-and-viewport.md` | `references/layout-and-viewport.md` |

改编时删掉了原版里的推广段落、联网检查与 Claude Code 专有语法，只保留可判定的方法与阈值。

---

## 2. dickwu/apple-design-skill

- 仓库：`dickwu/apple-design-skill`（README 里的安装命令是 `npx skills add dickwu/apple-design-skill`）
- 许可证：MIT，`Copyright (c) 2026 Peilin Wu`
- 并入范围：`skills/apple-design/**` 共 **133 个文件、1,296,263 B**，**原样复制、一个字节未改**（`PROVENANCE.json` 里逐条记为 `method: verbatim`）：

| 内容 | 数据 |
|---|---|
| `skills/apple-design/SKILL.md` | 29,357 B |
| `skills/apple-design/README.md` / `skills/apple-design/AGENTS.md` / `skills/apple-design/LICENSE` | 11,879 B / 7,205 B / 1,087 B |
| `skills/apple-design/references/**` | 128 个文件（其中 53 篇 > 8 KB） |
| `skills/apple-design/references/hig/**` | Apple HIG 正文的本地副本 |
| `skills/apple-design/scripts/pull-hig.mjs` | 34,935 B |

- **为什么不改写成中文**：verbatim 是这次并入的前提——改一个字就不再是原样副本，上游更新也无法再用哈希比对。代价是本文件里那些 `SKILL.md ≤ 12 KB`、`references/*.md ≤ 8 KB` 的篇幅上限对 `skills/apple-design/**` 整目录豁免（见 `docs/SPEC.md` §9），自研 skill 仍按原阈值。
- **HIG 正文版权归 Apple**：`skills/apple-design/references/hig/**` 只是按需查阅的本地副本，**不得再分发**；本包不因此对 Apple 的文档主张任何许可，也没有把它们当作 MIT 内容再授权。
- 上游 `AGENTS.md` / `skills/apple-design/README.md` 里提到的 **GEMINI.md**、**.cursorrules**、**.github/FUNDING.yml** 属上游**仓库级**文件，安装后的 skill 目录本身不含它们；本次按源目录 133 个文件全量并入，所以这些名字在本包内没有对应文件（`tests/smoke.mjs` 第 8 项把它们作为「已知上游仓级引用」单独列出，不做存在性判定）。

---

## 3. 《Refactoring UI》思想来源（read-x/refactoring-ui-zh）

- 原书：《Refactoring UI》，作者 **Adam Wathan & Steve Schoger**，版权属原作者。
- 参考物：`read-x/refactoring-ui-zh` —— **非官方个人译文，没有 LICENSE 文件**。
- 因此本包的处理方式是：**只提炼思想，自己组织语言写成可判定规则，不复制任何译文句子，也不使用其图片资产**。
- 逐字重合校验：这 9 篇正文由作者以 20-gram（20 个连续字符）比对自证与原译文 0 重合；本包因此把它们标记为 `adapted` 而不是 `verbatim`。第 10 篇 `desktop.md` 为团队自写的桌面窗口口径（`original`），不在此列。

| 本包文件 | 来源性质 |
|---|---|
| `skills/ui-craft/references/hierarchy.md` | 思想提炼 |
| `skills/ui-craft/references/spacing.md` | 思想提炼 |
| `skills/ui-craft/references/typography.md` | 思想提炼 |
| `skills/ui-craft/references/color.md` | 思想提炼（对比度阈值同时是 WCAG 公开标准） |
| `skills/ui-craft/references/depth.md` | 思想提炼 |
| `skills/ui-craft/references/imagery.md` | 思想提炼 |
| `skills/ui-craft/references/polish.md` | 思想提炼 |

### 两篇例外，不能当作"全部提炼自原书"

- `skills/ui-craft/references/anti-slop.md` —— 约**一半**条目是本团队对常见生成模板的观察（紫蓝渐变、居中大标题加双按钮、无意义 emoji 图标、卡片网格堆叠、玻璃拟态滥用、对称无重点的 hero 等），**不是原书观点**。
- `skills/ui-craft/references/a11y.md` —— 4.5:1 / 3:1 / 触控 44px / 200% 缩放等**数值取自 W3C WCAG 2.1 AA 公开标准**，**不是原书观点**；其余检查动作由本团队整理。

---

## 4. houxin0010/distinctive-ai-design

- 许可证：**无 LICENSE 文件**。
- 处理方式：只借鉴其公开描述的**流程思想**——"默认给 3 个方向比较"与"两轮收敛、每轮只改 1–3 处"。
- **未复制任何文件，未整段翻译其 SKILL.md**，也未引用其图片或示例。
- 落到本包的痕迹：`skills/ui-design/SKILL.md` 与 `skills/ui-design/references/direction.md` 里"用户明确要求比较时才做 3 个方向""每轮只改最影响效果的 1–3 处"这两条节奏约束。

---

## 5. nexu-io/open-design（Apache-2.0）

- 处理方式：**不复制任何文件**。
- 只在正文里按 skill 名做路由指引：要页面模板、品牌 tokens 时用已装的 open-design 模板类 skill；评审时说明本包 `ui-review` 与它的 `critique` 的区别（`critique` 产出自包含 HTML 报告、不强制截图取证）。
- 引用 skill 名属于事实性说明，不构成对 Apache-2.0 代码的复制。

---

## 6. 标准与工具

- 对比度、焦点可见、键盘可达、reduced-motion、200% 缩放等数值依据 **W3C WCAG 2.1 AA** 公开标准（公开文档，可自由引用其数值）。
- 截图脚本依赖本机已安装的 Chrome / Chromium / Edge；本包不分发浏览器。
