---
name: ui-native
description: 用于 Android / Compose 界面的设计判断：Material 3 参数取哪一档（tonal surface 层级、type scale 只用 5–7 档、shape 与 elevation 分档）、组件形态怎么选（TopAppBar 四型、导航 3–5 项与 Rail / Drawer、FAB 与 Card）、Android 独有约束（48dp 触摸目标而非 44px、inset 与手势区、密度档、200% 字体缩放）以及设计视角的 Compose 陷阱。不用于 Compose API 写法与重组性能（走 adaptive、jetpack-compose-performance、navigation-3、edge-to-edge），不用于设计流程或评审（走 ui-design、ui-review）；通用数值判据引用 ui-craft。
---

# ui-native：Android / Compose 的设计判断层

本 skill 只回答三类问题：**该取哪一档值**、**该用哪种形态**、**哪里会破**。不教 Compose API，不写重组优化，不替代设计流程。

## 与已有 skill 的分工（先看这张表再决定读不读）

| 问题 | 用哪个 |
|---|---|
| 窗口尺寸档、多窗格、列表列数、MediaQuery、Navigation3 Scene 怎么写 | `adaptive` |
| 重组次数、稳定性、性能剖析、掉帧 | `jetpack-compose-performance` |
| 导航图、返回栈、深链、Scene 策略 | `navigation-3` |
| inset 具体怎么消费、`WindowInsets` API、系统栏适配代码 | `edge-to-edge` |
| 通用判据：对比度、间距阶梯、字号档、阴影层数、空态清单 | `ui-craft`（本 skill 引用，不重写） |
| 完整设计流程、截图取证、两轮收敛 / 五维评审打分 | `ui-design` / `ui-review` |
| 中文界面文案 | `ui-copy` |
| **M3 参数取哪档、组件形态怎么选、Android 约束、设计视角的 Compose 陷阱** | **本 skill** |

## 使用纪律

1. **先判档再取数**：先确定 compact / medium / expanded，再选导航形态与列数，最后才取间距字号。顺序反了会把手机版式硬拉到平板。
2. **能复用就引用**：对比度、间距比例、字号档、阴影层数沿用 `ui-craft`（如 `spacing.md R3`、`color.md R3`）。只在 Android 有差异时覆盖，并写明差异。
3. **官方值与项目值分开写**：每个数字标注来源；查不到官方出处的写「本项目取值，理由：…」，不许伪装成规范。
4. **量了再说**：说「不合格」必须给出实测值（dp / 对比度 / 项数 / fontScale）。形容词不算判据。
5. **不越界**：不写「用哪个 Composable 能实现」，只写「这里应该是什么形态、什么尺寸、什么层级」。

## 路由表

| 症状 | 读这篇 | 第一个动作 |
|---|---|---|
| 全站一个白底，卡片靠阴影分层 | `references/m3-visual.md` | 数一屏 surface 角色个数 |
| 字号一大堆，层级反而乱 | `references/m3-visual.md` | 列出全部 textStyle 去重，砍到 ≤7 |
| 所有圆角都是 16dp | `references/m3-visual.md` | 按元素尺寸重新映射 shape 档 |
| 通篇阴影、界面发灰 | `references/m3-visual.md` | 数带 shadow 元素，改成 container 色 |
| 文字发灰、读不清 | `references/m3-visual.md` | 实测 5 对对比度 |
| 按钮点不准、手指老点错 | `references/android-density.md` | 量每个可点元素 bounds ≥48×48dp |
| 底部内容被导航条盖住 / 顶到状态栏 | `references/android-density.md` | 查 inset 消费与 24dp 手势区 |
| 平板上一行拉太长、手机版式硬拉伸 | `references/android-density.md` | 判密度档，定列数与内容 max width |
| 系统字号调大后文字被裁 | `references/android-density.md` | fontScale 2.0 截图复验 |
| 顶部栏太高 / 滚动后不收 | `references/components-craft.md` | 按页面层级选 TopAppBar 四型 |
| 底部导航放不下、越加越多 | `references/components-craft.md` | 数项数，>5 改 Rail / Drawer |
| 每个页面都放 FAB | `references/components-craft.md` | 判「是否只有一个压倒性创建动作」 |
| 列表项全套 Card、设置页像卡片墙 | `references/components-craft.md` | 按 Card 选型表降级为列表行 |
| 确认框/菜单/提示层级混乱 | `references/components-craft.md` | 按 BottomSheet / Snackbar / Dialog 选择表 |
| 点击区比看起来小、点不到 | `references/compose-pitfalls.md` | 查 Modifier 顺序 |
| 滚动后状态串行、输入框内容错位 | `references/compose-pitfalls.md` | 查 LazyColumn key |
| 读屏读不出按钮、读成「按钮」 | `references/compose-pitfalls.md` | 查 contentDescription / semantics |
| 动画抖动、旋转后状态没了 | `references/compose-pitfalls.md` | 查 remember / rememberSaveable |

## 四篇一览

| 文件 | 管什么 | 最关键的三个阈值 |
|---|---|---|
| `m3-visual.md` | 色彩层级、字阶、形状、高度、对比度 | surface 6 角色；type 只用 5–7 档；正文 4.5:1 |
| `android-density.md` | 触摸目标、inset、密度档、字体缩放 | 48×48dp；手势区 24dp；fontScale 2.0 不裁 |
| `components-craft.md` | 顶栏、导航、FAB、Card、Sheet、提示 | 底部导航 3–5 项；TopAppBar 64/112/152；FAB 56 |
| `compose-pitfalls.md` | 会改变视觉/交互的 7 个坑 | 点击区差 2×padding；列表必须有 key |

## Android 与 Web 的三个关键差异（别抄错）

1. **触摸目标 48×48dp**，不是 Web 的 44px。Material3 默认强制最小交互尺寸 48dp（`LocalMinimumInteractiveComponentSize`）。
2. **字号只用 sp**，用 dp 写字号会让系统字体缩放失效；200% 缩放是验收项，不是边角场景。
3. **屏幕不是矩形画布**：状态栏 42dp、导航条 18dp、左右手势区各 24dp（本机实测·某 6.7 英寸机型，密度 3.5），必须按 inset 留白。

## 判例：6 项底部导航（某国产学习类 App）

设备：某 6.7 英寸机型，1260×2800px，密度 560dpi（3.5 px/dp，360×800dp），fontScale 1.0。实测：
- 底部导航 **6 项**（会话 / 今日 / 学习 / 题库 / 我的 / 材料）→ 违反 `components-craft.md R2`「3–5 项」；每项单元格被压到 1260/6 = 210px = **60dp**。
- 导航容器白色区 2541–2736px = **56dp**，低于 M3 NavigationBar 的 80dp；加手势区共 74dp。因触摸目标仍有 60×56dp（≥48dp），记为「规范偏离」而非硬缺陷。
- 选中指示器 32dp 高（112px，符合），宽 205px ≈ **58.6dp**，小于 M3 的 64dp。
- 未选中图标/文字 #6A727E 对比度 **4.86:1**（过），选中项 **10.07:1**（过）——说明本次问题在结构，不在对比度。
判定：不合格，主因是 6 个一级目的地；应先合并到 ≤5（材料并入学习或我的），再按 80dp 容器重排。

## 判例二：对比度硬伤（某大模型对话 App）

另一台设备，1440×2560px，密度 640dpi（4.0 px/dp），fontScale 1.0。采样字形最暗 20% 像素：
- 输入框占位「发消息或按住说话」#B9BABB / #FFFFFF = **1.94:1**（正文门槛 4.5，硬伤）。
- 底部「回答由 AI 生成，仅供参考」#DDDDDD / #F7F7F7 = **1.27:1**（12sp 免责声明几乎不可读）。
- 「已思考（用时 1 秒）」与思考正文 #7D7F85 / #FFFFFF = **4.00:1**（14sp 正文，低于 4.5）。
判定：不合格（`m3-visual.md R5`）。修法是把灰阶降一档 tone（如 #5F6368 一类，白底约 6.0:1），不要靠加粗补；占位与免责声明也应按正文门槛处理。

## 引用格式

`m3-visual.md R1`、`android-density.md R1`、`components-craft.md R2`、`compose-pitfalls.md R1`。

## 数值来源与核对方法

本 skill 的每个数字都在对应篇末的「数值来源表」里标了出处，分四类：

1. **库常量**：从 material3 1.3.1 AAR 的字节码直接取（`TypeScaleTokens`、`ShapeTokens`、`ElevationTokens`、`ColorLight/DarkTokens`、`*AppBar*Tokens`、`Navigation*Tokens`、`Fab*Tokens`、`SnackbarTokens`、`InteractiveComponentSizeKt`）。这类值可复现：解包 AAR → `javap -c` 读 `<clinit>` 常量。
2. **真机实测**：某 6.7 英寸机型（1260×2800px、560dpi、fontScale 1.0）的 inset、导航项数、对比度采样。
3. **官方文档口径**：m3.material.io 与 developer.android.com 的稳定规范值（3–5 项、24dp 手势区、200% 缩放、密度档界）。本会话网络不可达这两个站的正文，URL 只作出处指引，不声称"已复核原文"。
4. **本项目取值**：跨页面一致性约束（≤7 档字号、shadow ≤2、一屏 1 个 FAB、全 App 一种滚动行为等），理由已写在各表末行。

## 边界与待裁决

- 要代码写法 / 系统 API → `adaptive`、`edge-to-edge`；要性能 → `jetpack-compose-performance`。
- 待裁决：动态取色的自动对比度校验是否要做成脚本门禁；200% 字体缩放的截图基线是否纳入 CI。
- 来源纪律：本 skill 数值以 Material3 1.3.1 AAR 字节码常量与官方文档为准，逐篇末尾列来源表。
