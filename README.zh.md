# ui-studio-skill-dsh

给 DeepSeek Harness（DSH）加两层能力的 skill 插件包：**可判定的设计判断**与**真实画面取证闭环**。

MIT · v0.4.1 · 7 个 skill + 3 个零模型斜杠命令。

---

## 为什么做

已装的 `open-design-skills-dsh` 提供了广度：页面模板、品牌设计系统、工艺库。
但它缺两件事：

1. **判断的可判定依据** —— 为什么这里难看、间距该取哪个值、层级该怎么修；
2. **真实画面取证闭环** —— 把"我觉得好看"变成"截图 + 自动检查 + 独立评审者打出的证据"。

本插件只补这两层，**不重复造模板**。

## 与 open-design 的分工

| 你要的东西 | 用哪个 |
|---|---|
| 某个页面的骨架模板（landing / dashboard / pricing / docs…） | open-design 的模板类 skill |
| 品牌设计 token、成套视觉识别 | open-design 的设计系统 skill |
| 从零设计或整体改版，要走完方向→结构→实现→取证→评审 | 本包的 `ui-design` |
| 已有界面只读评审、打分与修复清单 | 本包的 `ui-review` |
| 查一条确切规则（间距取哪档、对比度阈值） | 本包的 `ui-craft` |
| 需要好看的自包含 HTML 评审报告 | open-design 的 `critique`（本包的 `ui-review` 要求先有截图取证） |

## 装了什么

### 七个 skill

| skill | 用于 | 不用于 |
|---|---|---|
| `ui-design` | 新建界面、整体改版、单个组件打磨到极致、存量页面优化、按截图还原 | 纯业务逻辑与接口、无界面变化的代码整理、改法已完全明确的日常修改（改文案/删元素/复用现成样式） |
| `ui-review` | 只读评审既有界面、出五维分数与修复清单、交付前质检 | 顺带改文件（本 skill 只读）、从零做界面、功能验收与缺陷定位（走测试） |
| `ui-craft` | 查具体规则：间距取哪个值、层级怎么修、颜色怎么配、AI 味怎么去 | 需要走完整流程时（那是 `ui-design`）、只读评审打分（那是 `ui-review`） |
| `ui-copy` | 写或改中文软件界面文案：按钮、菜单、空态、错误提示、加载等待、确认对话框、设置项与引导气泡 | 营销长文与落地页文案、学术写作与论文润色、代码注释与接口文档；只改文字，不改布局与交互结构 |
| `ui-native` | Android / Compose 界面的设计判断：M3 参数取哪一档（tonal surface 层级、type scale 只用 5–7 档、shape 与 elevation 分档）、组件形态怎么选（TopAppBar 四型、导航 3–5 项与 Rail / Drawer、FAB 与 Card）、Android 独有约束（48dp 触摸目标而非 44px、inset 与手势区、密度档、200% 字体缩放）、设计视角的 Compose 陷阱 | Compose API 写法与重组性能、设计流程或评审（那是 `ui-design` / `ui-review`）；通用数值判据引用 `ui-craft` |
| `apple-design` | iOS / macOS / 跨端界面（HIG 口径）的评审与改进：可访问性、排版、配色、布局、导航、组件、暗色模式、Liquid Glass、视觉一致性；截图、Figma、线框稿、源码都能作为输入 | 写业务代码、Android / Compose 专有参数（那是 `ui-native`）、从零定方向与流程（那是 `ui-design`）。**它是第三方原样副本**：dickwu/apple-design-skill（MIT），正文为英文，不做中文改写 |
| `ui-assembly` | 多屏界面逐屏实现后的**装配一致性**检查：跨屏同类元素是否取同一 token、灰阶用途分级与对比度、危险语义是否唯一、对外素材与构建是否同代、渐变动效有无叙事依据、同层项外观与行为是否同层、固定区留白、一行信息件数；产出形态账本与 FAIL/WARN/WAIVER 三档结论 | 单页视觉质量与取值查表（那是 `ui-craft`）、从零定方向与整体改版流程（那是 `ui-design`）、只读五维评分与出报告（那是 `ui-review`）、Android / Compose 参数与组件形态（那是 `ui-native`）；不改代码、不判功能对错 |

触发边界的完整描述写在每个 `SKILL.md` 的 `description` 里。

### 三个零模型命令

命令结果只进 UI 与会话日志，**不进模型上下文**，不花 token。

```text
/ui-shot                     打印用法 + 解析出的 shoot.mjs 路径 + 可用视口
/ui-shot <页面> [参数...]     原样透传给 skills/ui-design/scripts/shoot.mjs
/ui-craft                    列出 10 篇规则：一句话用途 + 绝对路径
/ui-craft <topic>            校验 topic，打印该篇绝对路径 + 前 80 行
/ui-native                   列出 4 篇 Android / Compose 规则：一句话用途 + 绝对路径
/ui-native <topic>           校验 topic，打印该篇绝对路径 + 前 80 行
```

- `/ui-shot` 参数**原样透传**（不解析、不改写），避免和 shoot.mjs 自己的参数打架；
  唯一例外是**单独出现**的 `help` / `-h` / `--help` 打印本命令用法（要看 shoot.mjs 完整帮助就直接跑脚本 `node <shoot.mjs> --help`）；
  **工作目录 = 当前会话工作区**（`invocation.agent.session.header.cwd`，拿不到才回退宿主进程 cwd），
  所以 `index.html` 这类相对路径按会话目录解析，而不是按 DSH 安装目录；`windowsHide`，**180 秒超时**，收到取消信号就杀子进程；
  回给 UI 的是"状态 + 输出目录 + 最近产物 + stdout 末尾 40 行（失败时附 stderr 末尾 12 行）"。
- `/ui-craft` 的 topic 白名单：`hierarchy spacing typography color depth imagery polish anti-slop a11y desktop`。
  传白名单外的值返回**错误 + 白名单**，不会去猜相近的篇名。
- `/ui-native` 的 topic 白名单：`m3-visual android-density components-craft compose-pitfalls`，
  同样逐字匹配、非法值返回**错误 + 白名单**；篇数与白名单在文案里都是派生值，不写死。

三个命令的解析规则一致：本包 `skills/` 目录按 `createRequire(锚点).resolve('ui-studio-skill-dsh/package.json')`
定位（与 `cordis.patch.yml` 里 `bundledSkillDir` 用的表达式同源），**不用 `process.cwd()` 找脚本**。
锚点有优先级，逐个尝试直到解析成功：

| 顺序 | 锚点 | 为什么要它 |
|---|---|---|
| 1 | 本模块自身目录（`import.meta.url` 上推） | 模块就是从本包加载的，一定在包内；**装没装进 profile、宿主给不给 baseUrl 都成立** |
| 2 | 命令配置的 `baseUrl` | 测试或非标准挂载时钉住某个 profile 目录 |
| 3–5 | 宿主 ctx 上可能出现的那几个 `baseUrl` 字段 | 正常安装时以 profile 为准；拿不到就自动回落到 1 |

命令配置：

```yaml
- id: ui-studio-commands
  name: ui-studio-skill-dsh
  config:
    baseUrl: ''      # 空 = 用 Loader 锚点；测试时可显式钉住某个 profile 目录
    scriptsPath: ''  # 空 = 用本包 skills/ui-design/scripts/shoot.mjs；也可指向别处的 shoot.mjs
```

## 安装

前提：DSH 桌面端 ≥ 支持 bundle patch 的版本；本机有 Node ≥ 20 与 Chrome / Chromium / Edge 之一（截图用）。

```powershell
# 1) 让 profile 能解析到这个包（二选一，看你的 profile 怎么管理本地包）
# <仓库根> = 本包的检出目录或解包后的根目录（package.json 所在的那一层）
cd $env:USERPROFILE\.dsh\profiles\desktop
pnpm add link:<仓库根>
# 或
pnpm add file:<仓库根>

# 2) 在 profile 的 package.json 里把 "ui-studio-skill-dsh" 加进 dsh.profile.bundles

# 3) 完全退出并重启 DSH（不是刷新窗口）

# 4) 自检三个命令
/ui-craft      # 应打印 10 个绝对路径，且每篇都「存在」
/ui-native     # 应打印 4 个绝对路径，且每篇都「存在」
/ui-shot       # 应打印解析出的 shoot.mjs 路径与「存在：是」
```

`cordis.patch.yml` 一次装两条 loader 行：

| 行 id | 作用 |
|---|---|
| `ui-studio-skill-filesystem` | `@deepseek-ai/dsh-skill-filesystem`，`includeDefaultRoots: false`，`bundledSkillDir` = 本包 `skills/` |
| `ui-studio-commands` | 本包自身，注册 `/ui-shot`、`/ui-craft` 与 `/ui-native` |

## 卸载

1. 从 profile 的 `package.json` 里把 `ui-studio-skill-dsh` 从 `dsh.profile.bundles` 删掉；
2. 在 profile 目录 `pnpm remove ui-studio-skill-dsh`；
3. 完全退出并重启 DSH —— 三个命令与七个 skill 一起消失；
4. 可选：删掉各项目下的 `.ui-studio/`（里面只有截图与评审报告，属运行时产物，已写进 `.gitignore`）。

## 自检

**只在源码仓库里跑**：本节的命令依赖仓库内的开发文件，`tests/` 与 `docs/` 都**不随包发布**，
所以装进 profile 之后没有 `tests/smoke.mjs` 可跑（这是预期，不是缺件）。也不要照抄到安装目录去执行。

```powershell
# 在仓库根目录（含 tests/ 与 docs/SPEC.md）执行
node tests/smoke.mjs                 # SPEC §9 的全部检查项，逐条打印 PASS n / FAIL n，任一失败退出码 1
node tests/smoke.mjs --root <目录>    # 检查任意目录；用来证明坏输入真的会 FAIL
```

SPEC §9 的检查项，编号与 docs/SPEC.md 第 9 节一一对应：
1. 必填文件存在；
2. `SKILL.md` frontmatter、`name` 等于目录名、`description` 200–400 字符、含「用于/不用于」；
3. 篇幅上限（`SKILL.md` ≤ 12KB、`references/*.md` ≤ 8KB）；
4. 全文禁词扫描；
5. `SKILL.md` 里的 references 相对链接真实存在；
6. `node --check` 通过全部脚本模块；
7. package.json 的 files 字段覆盖全部上架文件（打包产物与 `tests/`、`docs/` 除外）；
8. G1 引用边：skill 内 .md 的 markdown 链接与反引号相对路径必须真实存在；
9. G2 引用边：根文档（两份 README、第三方声明、本规格）的引用按基准顺序探测，miss 即 FAIL；
10. 宿主调用契约：以子进程验证入口加载、命令注册与坏配置回退。

## 许可证与第三方

- 本包代码（`lib/`、`tests/`、根配置）MIT，版权人 `ui-studio-skill-dsh contributors`。
- `skills/ui-design/scripts/shoot.mjs` 与 `chrome.mjs` 是 `oil-oil/oil-ui`（MIT，Copyright (c) 2026 oil-oil）的**原样复制**，只加了来源注释头。
- `skills/ui-design/references/` 里 5 篇是同一项目的**中文提炼改编**。
- `skills/ui-craft/references/` 10 篇均本团队自写：其中 9 篇提炼《Refactoring UI》(Adam Wathan & Steve Schoger) 的**思想**，无译文句子复制（`anti-slop.md` 约一半条目是本团队观察，`a11y.md` 的数值取自 W3C WCAG 2.1 AA 公开标准）；`desktop.md` 为桌面窗口口径，非原书内容。
- `skills/ui-native/references/` 4 篇均本团队自写：M3 数值从 material3 1.3.1 AAR 字节码常量取（`TypeScaleTokens` / `ShapeTokens` / `ElevationTokens` / `ColorLight|DarkTokens` / 各组件 Tokens），其余为真机实测与项目级取值，逐篇末尾有「数值来源表」。
- `skills/apple-design/**` 共 133 个文件、1,296,263 B，是 `dickwu/apple-design-skill`（MIT，Copyright (c) 2026 Peilin Wu）的**原样副本，一个字节未改**（含它自己的 README / AGENTS / LICENSE）；其中 `references/hig/**` 是 Apple HIG 正文的本地副本，**版权归 Apple，不得再分发**。因此篇幅上限对它整目录豁免，见 `docs/SPEC.md` §9。
- 逐文件来源与 `method`（verbatim / adapted / original）见 `PROVENANCE.json`，逐条版权说明见 `THIRD_PARTY_NOTICES.md`。
