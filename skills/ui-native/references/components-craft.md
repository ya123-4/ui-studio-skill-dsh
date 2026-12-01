# 组件形态：什么时候用哪一种

**什么时候读这篇**
- 顶部栏高度不对、滚动行为不一致。
- 底部导航越加越多、放不下。
- 不确定该用 FAB、Card、BottomSheet 还是 Snackbar。

## R1 TopAppBar 四型，按页面层级选

判据（容器高度，material3 1.3.1 常量）：small 64dp、center-aligned 64dp、medium 112dp、large 152dp。
选择：二级页 / 单层页面用 small；标题需要居中且只有一个动作时用 center-aligned；首页、内容流用 medium 或 large，并配滚动收起。
滚动行为二选一并在全 App 统一：`exitUntilCollapsed`（滚回顶部才展开）适合长列表；`enterAlways`（一上滑就展开）适合频繁切页。同一 App 混用两种会造成"顶栏忽隐忽现"。
反例：每个页面都用 large，152dp 吃掉近 1/5 屏；列表页与详情页用不同滚动行为。
动作：量顶栏高度与滚动后的残留高度；同 App 内数滚动行为的种类（应为 1）。

## R2 底部导航 3–5 项，超了换形态

判据：NavigationBar 只放 3–5 个一级目的地（M3 导航规范）；容器高 80dp、选中指示器 64×32dp、图标 24dp（常量核对）。
反例：6 项底部导航——每项被压到 60dp，选中指示器 64dp 已经大于单元格（本仓库判例，实测见 SKILL.md）；把「设置」塞进底部栏。
动作：数一级目的地；>5 先合并（如「材料」并入「学习」或「我的」），合并后仍 >5 改 Rail / Drawer / 「更多」。

## R3 Rail 与 Drawer 按密度档切换

判据：NavigationRail 容器宽 80dp（选中指示器 56×32dp）；NavigationDrawer 宽 360dp。medium（600–839dp）用 Rail；expanded（≥840dp）用 Drawer 或常驻 Rail；compact 用底部栏。
反例：平板上仍用横跨全屏的底部栏；抽屉里只有 2 项（该用底部栏）。
动作：在 600 / 840 两个宽度点截图，确认形态切换；数抽屉项数，<3 项不该用抽屉。

## R4 FAB 只在"一个压倒性创建动作"时用

判据：一屏最多 1 个 FAB，且它必须是该页最高频的创建动作。尺寸：常规 56×56dp、small 40dp、large 96dp、extended 高 56dp（常量核对）。
多个平级动作 → 用 extended FAB 明确动词，或改成页面内按钮；没有创建动作 → 不放。
反例：每个列表页都放 FAB 但点开只有「新建笔记」一个入口，且与顶部「+」重复；FAB 盖住列表最后一项。
动作：问「这页唯一的创建动作是什么」，答不出就删；检查列表 bottom padding ≥ FAB 高度 + 16dp。

## R5 Card 三型选型，以及什么时候根本不该用 Card

判据：elevated（带 1dp 阴影，用于需要浮起的独立内容）、filled（默认，用 container 色）、outlined（用 outlineVariant 描边，用于边界要清楚但不需要浮起）。三者不要混着用在同一列表。
不该用 Card：表单、设置项、同质列表行——这些用 ListItem + 分割线/间距即可。
反例：每个列表项套一张 Card（阴影噪声 + 卡间距与内边距叠加，一屏塞不下 5 条）；设置页做成卡片墙。
动作：数一屏 Card 数；设置页应为 0 张；同一列表只允许一种 Card 变体。

## R6 BottomSheet：modal 还是 standard

判据：modal 有 scrim、阻止背景交互、适合"必须先处理"的选择；standard 与内容并存、不遮挡，适合筛选/详情辅助。拖拽把手 32×4dp。高度用档位（half / expanded），不要写死像素。
反例：用 modal sheet 做设置页（遮住内容、不能边看边改）；没有把手却要求拖拽。
动作：判"是否需要同时看背景内容"，需要→standard，否则 modal；检查把手与高度档。

## R7 Snackbar / Toast / 内联提示怎么选

判据：可撤销或需要确认结果的动作用 Snackbar（单行 48dp、双行 68dp，常量核对），带 1 个动作、自动消失；与界面无关的系统级反馈用 Toast，且不带操作；字段级错误内联在字段下方，不用浮层。
反例：表单校验失败弹 Toast——用户不知道是哪个字段错；用 Snackbar 报"网络错误"却不给重试动作。
动作：把全部反馈列出来，按"是否指向字段 / 是否需要操作 / 是否与界面无关"三问分派。

## R8 Dialog 与菜单的尺寸边界

判据：对话框宽度 280–560dp、圆角 extra-large 28dp、最多 2 个动作（主/取消）；菜单圆角 extra-small 4dp，项数 ≤7，超过改用 BottomSheet。
反例：确认框里塞 4 个按钮；菜单 12 项靠滚动。
动作：量对话框宽度与动作数；数菜单项。

## 数值来源表

| 值 | 来源 |
|---|---|
| TopAppBar 64 / 112 / 152dp | material3 1.3.1 AAR `TopAppBarSmallTokens` / `Medium` / `Large` 的 ContainerHeight（本机字节码核对）；官方 https://m3.material.io/components/top-app-bar/specs |
| NavigationBar 80dp、指示器 64×32、图标 24 | AAR `NavigationBarTokens`（本机核对） |
| NavigationRail 80dp、指示器 56×32 | AAR `NavigationRailTokens`（本机核对） |
| NavigationDrawer 360dp | AAR `NavigationDrawerTokens`（本机核对） |
| FAB 56 / 40 / 96、extended 56 | AAR `FabPrimaryTokens` / `Small` / `Large` / `ExtendedFabPrimaryTokens`（本机核对） |
| Snackbar 48 / 68dp | AAR `SnackbarTokens.SingleLineContainerHeight` / `TwoLinesContainerHeight`（本机核对） |
| 3–5 个底部目的地 | M3 导航规范（m3.material.io/components/navigation-bar/guidelines）；本会话无法联网复核原文，按稳定公开规范记录 |
| Card 三型、Dialog 280–560/28、Menu 圆角 4dp | M3 组件规格（m3.material.io/components/cards、dialogs、menus）；同上，按稳定公开规范记录 |
| 菜单 ≤7 项 | 本项目取值，理由：超过 7 项在手机上要滚，改用 BottomSheet 更快找到目标 |
| 拖拽把手 32×4dp | M3 BottomSheet 规格；同上 |
| "一屏 1 个 FAB""同列表一种 Card 变体""全 App 一种滚动行为" | 本项目取值，理由：这三条都是"一致性"约束，官方给的是单组件规格，跨页面的一致性需要项目自己定 |
