# UI Studio 插件 · 构建契约（唯一权威）

版本：v1 · 2026-11-01 · 由 Lead 维护。所有作者以本文件为准；与本文件冲突的实现视为不合格。

## 1. 要解决什么

已装的 `open-design-skills-dsh` 0.26.1 提供了**广度**（16 个页面模板、20 套品牌设计系统、工艺库），
但缺少两件事：

1. **判断的可判定依据**：为什么这里难看、间距该取哪个值、层级该怎么修；
2. **真实画面取证闭环**：把"我觉得好看"变成"截图 + 自动检查 + 独立评审者打出的证据"。

本插件只补这两层，**不重复造模板**。用户要页面模板/品牌 tokens 时，路由到已装的 open-design。

## 2. 交付物形态

一个 DSH skill 插件包：`ui-studio-skill-dsh` v0.4.1，MIT。
装进 `~/.dsh/profiles/desktop`，注册 7 个 skill（6 个自研 + 1 个 vendored 第三方原样副本）+ 3 个零模型命令。

**不做**：桌面 UI 面板、daemon、任何联网服务、任何付费/推广内容。

## 3. 目录与归属（写作用域，互不重叠）

```
ui-studio-skill-dsh/
├── package.json                     [scaffold]
├── cordis.patch.yml                 [scaffold]
├── lib/index.js                     [scaffold]  三个命令的实现
├── LICENSE                          [scaffold]  MIT（本项目代码）
├── THIRD_PARTY_NOTICES.md           [scaffold]  第三方来源与许可证
├── PROVENANCE.json                  [scaffold]  每个文件的来源与哈希口径
├── README.md / README.zh.md         [scaffold]
├── .gitignore                       [scaffold]
├── docs/SPEC.md                     [Lead]     本文件，作者只读
├── tests/smoke.mjs                  [scaffold]  结构自检，见 §9
├── skills/
│   ├── ui-design/
│   │   ├── SKILL.md                 [flow]
│   │   ├── references/direction.md          [flow]
│   │   ├── references/structure.md          [flow]
│   │   ├── references/evidence.md           [flow]
│   │   ├── references/review-protocol.md    [flow]
│   │   ├── references/visual-language.md    [oilrefs]
│   │   ├── references/motion.md             [oilrefs]
│   │   ├── references/scroll-narrative.md   [oilrefs]
│   │   ├── references/media.md              [oilrefs]
│   │   ├── references/layout-and-viewport.md[oilrefs]
│   │   ├── references/benchmark.md          [flow]     标杆对照：把「好看」锚到真实产品
│   │   ├── references/ugly-signals.md       [flow]     15 条可判定的丑症，命中 ≥3 返工
│   │   ├── references/creative.md           [flow]     创意门禁：记忆点 / 差异化，不许平庸
│   │   ├── scripts/shoot.mjs                [oilrefs] 改编自 oil-ui（MIT）
│   │   └── scripts/chrome.mjs               [oilrefs] 改编自 oil-ui（MIT）
│   ├── ui-review/
│   │   ├── SKILL.md                 [review]
│   │   └── references/scoring.md / report-template.md  [review]
│   ├── ui-copy/
│   │   ├── SKILL.md                 [copy]
│   │   └── references/patterns.md   [copy]      七类界面文案写法 + 坏→好对照
│   ├── ui-craft/
│   │   ├── SKILL.md                 [craft]
│   │   └── references/{hierarchy,spacing,typography,color,depth,
│   │                   imagery,polish,anti-slop,a11y,desktop}.md [craft]
│   ├── ui-native/
│   │   ├── SKILL.md                 [native]
│   │   └── references/{m3-visual,android-density,
│   │                   components-craft,compose-pitfalls}.md [native]
│   ├── ui-assembly/
│   │   ├── SKILL.md                 [assembly] 装配一致性 8 条检查 + 三档门禁
│   │   └── references/{assembly-ledger,measure-recipes,gate-pattern}.md [assembly]
│   └── apple-design/                [vendored] 第三方原样副本，MIT（dickwu/apple-design-skill）
│       ├── SKILL.md                 29,357 B（上游原文，不改）
│       ├── README.md / AGENTS.md / LICENSE
│       ├── references/**            128 个文件（53 篇 > 8 KB），其中 hig/** 是 HIG 正文
│       └── scripts/pull-hig.mjs     34,935 B
```

**只写自己的行**。需要改别人的文件，回头报 Lead，不要直接动。

## 4. 七个 skill 的触发边界（必须写进 description）

| skill | 用于 | **不用于** |
|---|---|---|
| `ui-design` | 新建界面、整体改版、组件打磨到极致、存量页面优化、截图还原 | 纯业务逻辑、接口、无界面变化的代码整理、改法已完全明确的日常修改（改文案/删元素/复用现成样式） |
| `ui-review` | 只读评审既有界面、出评分与修复清单、交付前质检 | 顺带改文件（本 skill 只读）；从零做界面 |
| `ui-craft` | 查具体规则：间距取哪个值、层级怎么修、颜色怎么配、AI 味怎么去 | 需要走完整流程时（那是 ui-design） |
| `ui-copy` | 写或改中文软件界面文案：按钮、菜单、空态、错误提示、加载等待、确认对话框、设置项与引导气泡 | 营销长文与落地页文案、学术写作与论文润色、代码注释与接口文档；只改文字，不改布局与交互结构 |
| `ui-native` | Android / Compose 界面的设计判断：M3 参数取哪一档（tonal surface 层级、type scale 只用 5–7 档、shape 与 elevation 分档）、组件形态怎么选（TopAppBar 四型、导航 3–5 项与 Rail / Drawer、FAB 与 Card）、Android 独有约束（48dp 触摸目标而非 44px、inset 与手势区、密度档、200% 字体缩放）、设计视角的 Compose 陷阱 | Compose API 写法与重组性能（走 adaptive、jetpack-compose-performance、navigation-3、edge-to-edge）、设计流程或评审（走 ui-design、ui-review）；通用数值判据引用 ui-craft |
| `apple-design` | iOS / macOS / 跨端界面（HIG 口径）的评审与改进：可访问性、排版、配色、布局、导航、组件、暗色模式、Liquid Glass、视觉一致性；输入可以是截图、Figma、线框稿或源码 | 写业务代码、Android / Compose 专有参数（走 `ui-native`）；从零定界面方向与流程（走 `ui-design`）；中文界面文案（走 `ui-copy`） |
| `ui-assembly` | 多屏界面逐屏实现后的装配一致性检查：跨屏同类元素是否取同一 token、灰阶用途分级与对比度、危险语义是否唯一、对外素材与构建是否同代、渐变动效有无叙事依据、同层项外观与行为是否同层、固定区留白、一行信息件数；产出形态账本与 FAIL/WARN/WAIVER 三档结论 | 单页视觉质量与取值查表（走 `ui-craft`）、从零定方向与整体改版流程（走 `ui-design`）、只读五维评分与出报告（走 `ui-review`）、Android/Compose 参数与组件形态（走 `ui-native`）；不改代码、不判功能对错 |

与已装 skill 的区分必须写在 description 里：
- `ui-review` 要区别于 open-design 的 `critique`（那个偏单文件 HTML 报告与五维打分，不强制截图取证）；
- `ui-design` 要区别于 `web-prototype` / `saas-landing`（那些是套模板出页面）。

## 5. 统一写作规范（硬性）

1. **语言**：简体中文正文。专有名词、代码标识、文件名保留英文。
2. **frontmatter**：只有 `name` 与 `description`（可加 `license`）。`name` 必须等于所在目录名。
   `description` 200–400 字，必须是"什么时候用 + 不用于什么"，不要形容词堆砌。
3. **长度上限**：`SKILL.md` ≤ 12 KB；任意 `references/*.md` ≤ 8 KB。
   超了就拆成两篇或删内容——**宁可少写，不许灌水**。
   （`skills/apple-design/**` 是 vendored 原样副本，整目录豁免本条，见 §9 末注；自研 skill 不适用该豁免。）
4. **每条规则必须可判定**：给阈值、给反例、给检查动作。禁止"要有呼吸感""注意留白"这类无法执行的句子。
5. **禁止 Claude Code 专有语法**：`${CLAUDE_SKILL_DIR}`、`allowed-tools`、`!` 反引号命令注入、`OIL_*` 环境变量。
6. **禁止推广内容**：pro 版广告、购买链接、`recommend_once`、联网版本检查。
7. **命令一律给 Windows PowerShell 可直接执行的写法**。脚本路径不要硬编码绝对路径，
   统一写作"本 skill 目录下的 `scripts/shoot.mjs`"，并在首次出现处说明如何定位该目录（见 §7）。
8. **内部链接**：从 `SKILL.md` 所在目录算起的相对路径，例如 `references/evidence.md`。
   所有被引用的文件必须真实存在（smoke 会检查）。
9. **第三方原文**：任何来源不得超过 20 个连续字符的照抄。全部自写提炼，并在文末用一行标注来源
   （仓库名 + 许可证）。**refactoring-ui-zh 是非官方个人译文，只提炼思想，不得引用其译文句子。**
10. **不写"我"**。技能正文是给执行者的指令，用祈使句。

## 6. 各文件职责与验收标准

> 本节 `references/...` 与 `scripts/...` 路径均相对被描述 skill 的目录（§6.1–§6.7 为 `skills/ui-design/`，§6.8 为 `skills/ui-review/`，§6.9 为 `skills/ui-craft/`）。

### 6.1 `skills/ui-design/SKILL.md`［flow］
主流程骨架，必须包含且只有这些段落的实质内容（顺序可调）：

1. **先判范围** —— 一张表：小改动 / 新界面 / 显式要求比较方向 / 已选定方向继续深化 / 单个组件打磨 /
   存量项目优化 / 截图还原 / 纯评审。每行给"走哪条路、跳过什么"。小改动行必须写明"不盘点现状、不开方向、不启动评审"。
2. **产品事实 → 北极星** —— 用户、品牌、任务、真实内容、设备、资产与技术限制；产品参考与交互参考分开拆。
   一次只问会改变核心方向的问题；能推断的自己定并说明假设。
3. **主角 / 主动作** —— 每屏一个主角一个主动作；同权重的次要动作先合并或降级。
4. **方向** —— 默认只出一个推荐方向（三到四行：什么感觉、首屏什么样、核心动作怎么完成、字体/色彩/主视觉），
   附推荐理由；**用户明确要求比较时才做 3 个**。动笔前必须做"差异检验"：和拆过的标杆并排比，确认不撞脸。
5. **灰度结构** —— 先主视口灰度线框（层级、对象、主动作、状态），结构不通就退回，不许用颜色/字体/主视觉遮过去。
6. **实现** —— 先做代表性页面或核心流程；颜色/字号/间距/圆角先定成少量 CSS 变量；不引入构建链（除非项目已有）。
7. **真实画面取证** —— 在目标视口运行、亲自看图；引 `references/evidence.md`；未看真实画面不算视觉验收。
8. **独立评审** —— 引 `references/review-protocol.md`；有隔离执行者就派全新上下文的评审者，没有就自检并**标明未独立评审**。
9. **两轮收敛** —— 每轮只改最影响效果的 1–3 处，改完重截图，用同一框架复核；两轮不收敛就报剩余差距，不无限追分。
10. **交付说明** —— 方向与理由、改了什么/没做什么、动了哪些效、是否独立评审、证据文件在哪、哪些未验证。

另需一段**能力边界**：看不到图就写"未验证实际视觉"，不给视觉打分；没有可运行环境就不说交互已通过。
另需一段**与其他 skill 的衔接**：要页面模板/品牌 tokens 去用 open-design 的模板 skill；文案打磨另找文案 skill。

验收：≤12 KB；每个阶段都有"没过门槛不许往后走"的明确断点；至少 3 处指向 references 的具体文件。

### 6.2 `references/direction.md`［flow］
方向怎么形成与收敛：产品事实清单、删减法（留下最有力量的选择）、内部概念候选取法（含"用真实随机源取种子再解读节奏/分组/对比"的探索法）、
差异检验的具体做法、反模板清单（哪些"默认审美"会让人一眼看出是 AI 做的，以及替代做法）、说服型页面与产品工作区的骨架差异。
验收：≤8KB；候选数与收敛规则明确；至少 5 条可判定的反模板条目。

### 6.3 `references/structure.md`［flow］
灰度结构与信息架构：层级的三段（主/次/三级）、单屏对象数量上限的经验值、状态盘点表（空/加载/错误/成功/禁用/超长/权限不足/离线）、
响应式断点的取舍（先窄后宽、内容决定断点而非设备名）、布局选择（固定宽 vs 弹性 vs 分栏）与"栅格不是宗教"的判据。
验收：≤8KB；给出可直接照做的盘点清单；至少 3 个"结构错了但被视觉掩盖"的识别信号。

### 6.4 `references/evidence.md`［flow］
截图与取证的**操作手册**：什么时候截（看一眼 vs 取证，别混用）、截多少（桌面 + 手机标准视口；只在送评审与交付时取全套）、
怎么截（命令清单，见 §7）、怎么读 `report.json` 的 `lint`（对比度不达标 / 正文小于 11px / 多行正文行高过紧 / 首屏停在透明态）、
`--steps` 验证交互状态、`--frames` 看动效、`--mark` 给用户圈问题、`--stitch` 做前后对比、100%/200% 缩放检查。
必须写明：截图保存成功 ≠ 已经看过；lint 清零 ≠ 好看。
验收：≤8KB；命令全部为 PowerShell 可执行；有"证据文件放哪、怎么命名"的约定（`.ui-studio/<任务名>/`）。

### 6.5 `references/review-protocol.md`［flow］
派发独立评审者的协议：给子代理什么（只给截图 + 任务 + brief + 必要参考图）、
**不给**什么（代码、实现难度、历史解释、此前分数、期望分数）、用什么评分框架（指向 `skills/ui-review/references/scoring.md`）、
两轮预算怎么花、主 Agent 与评审者的职责边界、没有隔离执行者时怎么降级为自检并标注。
验收：≤8KB；包含一段可直接粘贴的子代理派发提示词模板。

### 6.6 `references/{visual-language,motion,scroll-narrative,media,layout-and-viewport}.md`［oilrefs］
改编自 oil-ui 的对应文件（MIT，见 §8）。**不是翻译全文**，是提炼成中文可执行手册：
- `visual-language.md`：视觉层级（尺寸/颜色/字重/留白四种手段怎么选）、字体系统、色彩系统、空间系统、图标与风格统一、减法精修清单。
- `references/motion.md`：三处基本动效（首次进入、动作反馈、状态过渡）、时长与缓动取值、减少动态效果、动效不该掩盖什么。
- `scroll-narrative.md`：落地/品牌/发布/展览页的滚动叙事（区块出场、滑动驱动叙事、一镜到底的判据与代价）。
- `media.md`：图从哪来、图承担什么（主信息 vs 情绪）、生成配图提示词要点、裁切与背景融合、实时 3D 与视频的取舍。
- `layout-and-viewport.md`：视口清单、安全区、100%/200% 缩放、中文多行标题与窄屏换行、截图还原的精准对齐做法。
每篇验收：≤8KB；改编自哪篇原文写在文首；方法为本团队可执行版本，删除原版里的推广、联网检查与 Claude Code 语法。

### 6.7 `scripts/shoot.mjs` + `scripts/chrome.mjs`［oilrefs］
从 oil-ui 原样复制（MIT），仅在文件头加 3 行注释说明来源、版本与许可证，**不改逻辑**。
必须实测跑通（见 §7 自检），并把实测命令与输出摘要写进回报。

### 6.8 `skills/ui-review/SKILL.md` + `references/scoring.md` + `references/report-template.md`［review］
只读评审。要点：
- 入口三选一：项目里的 HTML / 用户粘贴的代码 / 刚生成的产物（同回合禁自评，除非用户明确要求）。
- **先要证据再打分**：没有截图的评审必须先让主流程出截图，或明确标注"未做画面取证"。
- 五维：理念一致性 / 视觉层级 / 细节执行 / 功能性 / 创新性，各 0–10，给分必须点名元素（选择器、文件、行号、页面号）。
- 评分带：0–4 坏、5–6 可用、7–8 强、9–10 例外；**不做平均美化**，分数取"最差持续档"；**不许通胀**（均值 >8 可疑）。
- 输出：Markdown 报告（默认落 `.ui-studio/<任务名>/review-<轮次>.md`），含 Keep / Fix(P0,P1) / Quick wins 三清单；
  用户要好看的单文件 HTML 版时才生成 HTML 版。
- 明确"这是设计质量的评审，不是功能验收证据"；功能与缺陷走测试。
验收：SKILL.md ≤12KB；`scoring.md` ≤8KB 且五维各有 0–4/5–6/7–8/9–10 四档的判据与一个正例一个反例；
`report-template.md` ≤6KB，可直接复制填空。

### 6.9 `skills/ui-craft/SKILL.md` + 10 篇 references［craft］
规则库索引。SKILL.md 是一张路由表（"遇到什么症状读哪篇"）+ 使用纪律（写作时就应用，不要事后补审；
与用户明确指令冲突时用户优先，并说明放弃了哪条规则）。

10 篇内容（9 篇从 Refactoring UI 的**思想**提炼，`desktop.md` 为团队自定的桌面窗口口径；全部自写中文，含可判定阈值）：

| 文件 | 必须覆盖的可判定规则（举例，作者可增补） |
|---|---|
| `hierarchy.md` | 层级不只靠字号；颜色/字重/留白三种手段的适用场合；"去强调"优先于"加强调"；每屏一个主视觉；弱化次要信息的具体做法（降对比、降字号、缩图、去边框） |
| `spacing.md` | 间距阶梯相邻档差 ≥25%；16px 基准；小尺寸端更密、大尺寸端更疏；**组内间距 < 组间间距**；留白"先给多再减"；不要用随手编的数值 |
| `references/typography.md` | 字号关系随屏变化（大屏大字号，小屏收紧，差距不能等比）；行长 45–75 字符；行高取值区间；字重最多 2 档；长文本不做全大写/居中；数字对齐 |
| `references/color.md` | 先定 8–10 档灰阶再上色；主色相 ≤2 个；对比度正文 ≥4.5:1、大字 ≥3:1；语义色（成功/警告/危险）不与品牌色混用；暗色模式不是反色 |
| `depth.md` | 阴影 vs 边框只选一种主要手段；光源统一在上方；阴影用两层（环境 + 接触）；层数 ≤3；不要用发光代替层级 |
| `imagery.md` | 图承担主信息还是情绪；裁切要保住"焦点"；背景与页面融合的三种做法；贴图/纹理的克制用法；不要用图填满空白 |
| `polish.md` | 对齐（左对齐成一条线）、孤立标点、空状态、加载与骨架、错误与重试、焦点环、悬停/按下、表格数字对齐、圆角与描边一致性、暗色下的对比 |
| `anti-slop.md` | 一眼看出 AI 做的 N 个具体特征（紫蓝渐变、居中大标题 + 双按钮、无意义 emoji 图标、卡片网格堆叠、玻璃拟态滥用、对称无重点的 hero），每个给替代做法 |
| `a11y.md` | 对比度、焦点可见、键盘可达、语义标签与 alt、reduced-motion、字号缩放 200% 不崩、表单错误可读 |
| `desktop.md` | 桌面窗口口径：列表行高 32/40/48 三档；表格单元格内边距；元数据字号 ≥12px、工具条 40 / 状态栏 24；焦点环 2px + 1px 间隙、对比 ≥3:1；Tab 顺序 = 视觉顺序、Esc/Enter 语义；快捷键表与 Ctrl+K 命令面板；三栏宽（列表 240–320 / 详情 ≥480 / 检查器 280–360，三栏同开 ≥1200）；窗口尺寸与位置记忆；设置页即时生效与危险操作撤销；长任务进度与可取消；暗色不做纯反色 |

每篇验收：≤8KB；开头 3 行说明"什么时候读这篇"；至少 6 条带数值或可观察判据的规则；末尾一行来源标注。

### 6.10 根文件［scaffold］
- `package.json`：name `ui-studio-skill-dsh`、version `0.4.1`、MIT、`type: module`、`main: ./lib/index.js`、
  exports 含 `.` 与 `./package.json`、`files` 列全、`dsh.bundle.patch: ./cordis.patch.yml`、`engines.node >= 20`。
- `cordis.patch.yml`：**两条 insert**——(1) `@deepseek-ai/dsh-skill-filesystem`，`includeDefaultRoots: false`，
  `bundledSkillDir` 用与 humanizer/open-design 相同的 `!!js` 表达式从 `baseUrl` 解析本包 `skills` 目录；
  (2) 本包自身（`ui-studio-skill-dsh`），提供命令。
- `lib/index.js`：导出 `name`、`inject = ['commands']`、`Config`（`~standard` 校验，坏配置退回默认）、`apply(ctx, config)`。
  解析 `skillsRoot` 的方式与 bundledSkillDir 一致（`createRequire(baseUrl).resolve('ui-studio-skill-dsh/package.json')`），
  **不要**依赖 `process.cwd()` 找脚本；允许 config 覆盖 `scriptsPath`。
  三个命令（见 §7）。所有失败返回 `{kind:'error', text}`，绝不抛到注册表。
- `./README.md`（英文摘要）/ `README.zh.md`（主）：为什么做、与 open-design 的分工、装了什么、命令用法、
  怎么卸载、许可证与第三方声明。
- `THIRD_PARTY_NOTICES.md`：oil-ui（MIT, Copyright (c) 2026 oil-oil）逐文件列出改编/复制关系；
  refactoring-ui-zh（只提炼思想，无译文复制，《Refactoring UI》版权属原作者 Adam Wathan & Steve Schoger）；
  distinctive-ai-design（**无 LICENSE，仅借鉴其公开描述的流程思想，未复制文件**）。
- `PROVENANCE.json`：每个上架文件一行 `path → {source, license, method(verbatim|adapted|original)}`。
- `tests/smoke.mjs`：见 §9。

## 7. 命令契约

路径解析：`skillsRoot` = 本包 `skills/`；脚本 = `skills/ui-design/scripts/shoot.mjs`。

### `/ui-shot`
```
/ui-shot                     用法 + 解析出的脚本路径 + 可用视口
/ui-shot <页面> [参数...]     原样透传给 shoot.mjs，cwd 用宿主进程 cwd
```
行为：`spawn(process.execPath, [script, ...args], {cwd, windowsHide:true})`，超时 180 秒，
把 stdout 末尾 40 行 + 输出目录回给 UI；`marker` 参数不做特殊解析（保持透传，避免和 shoot 的参数打架）。
零模型：命令结果只进 UI 与会话日志，不进模型上下文。

### `/ui-craft`
```
/ui-craft                    列出 10 篇规则 + 一句话用途 + 绝对路径
/ui-craft <topic>            校验 topic 在 10 篇内，打印该篇绝对路径与前 80 行
```
topic 只接受白名单：`hierarchy spacing typography color depth imagery polish anti-slop a11y desktop`。非法 topic 返回错误 + 白名单。

### `/ui-native`
```
/ui-native                   列出 4 篇 Android / Compose 规则 + 一句话用途 + 绝对路径
/ui-native <topic>           校验 topic 在 4 篇内，打印该篇绝对路径与前 80 行
```
topic 只接受白名单：`m3-visual android-density components-craft compose-pitfalls`。非法 topic 返回错误 + 白名单。
实现与 `/ui-craft` 同构（白名单数组 + 逐字匹配 + `${数组.length}` 派生文案，不写死篇数）。

## 8. 来源与许可证处理（硬性）

| 来源 | 许可证 | 允许做什么 | 禁止 |
|---|---|---|---|
| oil-oil/oil-ui | MIT | 复制 `shoot.mjs`/`chrome.mjs` 并保留版权头；改编 references 为中文提炼版 | 复制 pro 广告、联网检查、`recommend_once`、`OIL_*` |
| read-x/refactoring-ui-zh | 无（个人非官方译文，原书版权属作者） | 只提炼思想、自己组织语言写成规则 | 复制任何译文句子；引用图片资产 |
| houxin0010/distinctive-ai-design | 无 LICENSE | 只借鉴"3 个方向 / 两轮各改 1–3 处"这类流程思想 | 复制其文件、整段翻译其 SKILL.md |
| nexu-io/open-design | Apache-2.0 | 不复制；引用其 skill 名做路由 | 复制其 craft 全文 |
| dickwu/apple-design-skill | MIT（`Copyright (c) 2026 Peilin Wu`） | 整棵 133 文件、1,296,263 B 原样复制进 `skills/apple-design/**`，一个字节不改（`method: verbatim`） | 改写或翻译其正文（一改就不再是 verbatim）；再分发 `references/hig/**` 的 HIG 正文（版权归 Apple） |

## 9. 自检（scaffold 负责写，Lead 负责跑）

`tests/smoke.mjs` 必须检查并逐条打印：

1. 必填文件存在（§3 全清单）。
2. 每个 `SKILL.md`：有 frontmatter；`name` 等于目录名；`description` 长度 200–400 字；含"用于"与"不用于"。
   `apple-design` 是 vendored 原样副本：只跳过"含用于/不用于"这一条（英文原文，加词即破坏 verbatim），其余照常校验。
3. 每个 `references/*.md` ≤ 8KB；`SKILL.md` ≤ 12KB。
4. 全文禁词扫描：`CLAUDE_SKILL_DIR`、`allowed-tools`、`oilloil.org`、`recommend_once`、`OIL_UPDATE_CHECK`。
5. `SKILL.md` 里所有 `references/...md` 相对链接真实存在。
6. `node --check` 通过所有 `.mjs`（`lib/index.js`、`tests/smoke.mjs`、`scripts/*.mjs`）。
7. `package.json` 的 `files` 覆盖全部上架文件。
8. 上架 skill 内容的引用边（G1）：扫描 skills 下的全部 .md，markdown 链接与反引号里的相对路径必须真实存在；裸名按「同目录 → 同级 references → 全仓同名」兜底，基名多义只 WARN；`>` 出处行（改编自/摘自）指上游路径，只 WARN 不做存在性判定。围栏代码块（``` / ~~~）里的内容按示例跳过；`references/**` 内层再写 `references/...` 时按 skill 根口径补一次探测；上游**仓库级**文件（上游仓库根有、安装后的 skill 目录不含，如 apple-design 的 GEMINI.md）逐条白名单，并以通过项打印，不静默吞掉。
9. 根文档的引用边（G2）：四个根文档 README.md、README.zh.md、THIRD_PARTY_NOTICES.md、docs/SPEC.md（显式清单，不 glob docs/）。边分四类：A 路径型 / B 名称型 / C 模式型 / N 非仓库引用；路径基准按序探测：`fileDir` → `repoRoot` → 补 `skills/` 前缀 → 被描述 skill 的标题主语 → 全 skill 唯一命中；大小写逐段精确比对；A/B 类 `miss` = FAIL，C/N 只 skip；补前缀与裸名多义只 WARN。
10. 宿主调用契约：smoke 以子进程方式跑 tests/host-load.mjs（UTF-8 解码，超时 30 秒），覆盖 import 契约（入口可加载、name / inject / apply 导出面）、假 ctx 下 apply() 注册 3 个命令（ui-shot / ui-craft / ui-native）、坏配置回退（~standard 校验把非法配置收成默认值，绝不抛到注册表）、以及 cordis.patch.yml 的结构与插入项。这一项不复制断言（tests/host-load.mjs 是单一事实源，可单独跑）；子进程末行不是 PASS 且 FAIL 0，或退出码非 0，即整项 FAIL，并把其 stdout / stderr 末尾若干行写进 detail，以便直接看出哪条断言挂了。

注（审计面口径，不属于 smoke 断言，但收尾同样要跑）：vendored 文件的豁免只压**尺寸指标**，不整文件豁免。
豁免写在 `.auditrules.yml` 的 `rules` 段：`over-long-file` / `over-long-line` / `deep-nesting` 三条规则各带一条
`exclude: [skills/ui-design/scripts/shoot.mjs]`，其余规则（含全部安全规则）照旧逐行扫这份文件。
**不要**把它写进 `ignore` 段——`ignore` 在审计引擎的 walker 层逐文件生效，一个条目就让该文件退出
全部规则，连安全扫描一起关掉。2026-12-02 实测：整文件 ignore 时给该文件注入
`const AWS_ACCESS_KEY_ID = "AKIA…"` 仍报 0 条 high；改成规则层 exclude 后同一条注入报
`aws-access-key-id` / high。豁免只适用于「原样复制且 `PROVENANCE.json` 记为 `method: verbatim`」的文件
（当前仅 `skills/ui-design/scripts/shoot.mjs`，上游 oil-oil/oil-ui v0.29.1，MIT）；任何规则字段的本地改写
都要在 `tests/auditrules-sync.mjs` 的 `LOCAL_OVERRIDES` 登记，且只允许追加条目。
自研代码（`lib/**`、`tests/**` 及 `skills/**` 其余文件）不适用，超阈值照旧靠拆分解决，不靠豁免。

`skills/apple-design/**` 是 **vendored**（上游 dickwu/apple-design-skill，MIT，Copyright (c) 2026 Peilin Wu）：§5.3 的体积上限对它**整目录豁免**（`SKILL.md` 29,357 B；`references/**` 128 篇里 53 篇 > 8 KB；`references/hig/**` 是 HIG 正文的本地副本，版权归 Apple，**不得再分发**）。
自研 skill（`ui-design`、`ui-review`、`ui-craft`、`ui-copy`、`ui-native`、`ui-assembly`）仍按原阈值，超了照旧拆篇。

输出 `PASS n / FAIL n` 明细，任一 FAIL 退出码 1。
**必须能用反例证明它真的会失败**（Lead 会人为造一个坏文件跑一次，期望非 0 退出）。

## 10. 回报格式（每个作者交回给我）

```
## 交付
- 写了哪些文件（路径 + KB）
## 自检
- 跑了什么命令、真实输出摘要（不许写"应该没问题"）
## 取舍
- 删掉了什么、为什么（尤其：哪些 oil-ui / refactoring-ui 内容因为版权或篇幅没进来）
## 待裁决
- 需要 Lead 拍板的事（不要直接问用户）
```
