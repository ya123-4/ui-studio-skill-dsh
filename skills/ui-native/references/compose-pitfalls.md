# Compose 陷阱：会改变视觉与交互结果的那些

**什么时候读这篇**
- 点击区比看起来小、手点不到边。
- 列表滚动后状态串行，或删一项后状态"跳"到别处。
- 读屏读不出按钮，或只读成「按钮」。
- 动画抖、旋转后输入内容没了。

只列会改变**用户看到/摸到**的结果的坑；纯性能问题（重组次数、稳定性）走 `jetpack-compose-performance`。

## R1 Modifier 顺序改变点击区

判据：`Modifier.clickable().padding(12.dp)` 的点击区 = 内容 + padding（48dp 内容 → 72×72dp）；`Modifier.padding(12.dp).clickable()` 的点击区 = 内容（48×48dp），padding 不吃点击。设计判据：点击区 ≥ 可见区，且 ≥48×48dp（`android-density.md R1`）。
反例：卡片 `padding(16.dp).clickable()`，卡片看着 88dp 高，实际只有中间内容区能点，四边 16dp 全是"死区"。
动作：开发者选项「显示布局边界」或 Layout Inspector 看 clickable 之后的 bounds，量它与可见边界的差。

## R2 LazyColumn 无 key：滚动回收后状态错配

判据：列表项含内部状态（展开、输入框、动画、选中）或会被插入/删除/重排时，必须给稳定 key；否则状态按"位置"而不是"数据"保存，滚动回收后错位。纯展示列表可以不给。
反例：待办列表勾选后删除一项，下面一行的输入框内容被"上移"；滚到底再滚回，展开的行变成另一行展开。
动作：滚到底再滚回、删中间一项，看状态是否跟着数据走；检查 `items(...)` 是否带 key。

## R3 remember 丢状态：重建后用户输入消失

判据：用户输入、滚动位置、展开态、筛选条件要用能在配置变更后恢复的 rememberSaveable；`remember` 只在重组间有效，旋转、字体缩放、进程恢复都会丢。
反例：旋转屏幕后搜索框清空、列表回到顶部；切到后台被回收，回来表单空白。
动作：旋转一次、改系统字体一次，前后截图对比；查 `remember { mutableStateOf(...) }` 是否该升级。

## R4 动画抖动与重复触发

判据：一次交互内动画目标值应单调变化；目标值由滚动位置派生时，快速滚动会来回抖。可测判据：60fps 录屏逐帧看同一元素 top 值是否单调、是否重复播放。
反例：顶栏折叠动画跟着每个滚动像素来回弹；列表项每次重组重放入场动画。
动作：录屏逐帧看边界；把动画触发条件收敛到"状态切换"而不是"每帧数值"。

## R5 语义缺失：读屏读不出是什么

判据：只有图标的按钮必须有内容描述；纯装饰图标描述置空；自绘区域（Canvas、手势区）要补角色与点击语义；选中/勾选/禁用状态要能被读出。
反例：底部导航只有图标，TalkBack 读「按钮」；自绘评分星星读不出「3 星」；自定义开关读不出开/关。
动作：开 TalkBack 走一遍主流程；用 Accessibility Scanner 扫一遍。每个可点元素的朗读必须包含「是什么 + 当前状态」。

## R6 固定高度 + 字体放大 = 裁切

判据：文本容器用最小高度或随内容撑开；固定高度在 fontScale 2.0 下必裁。列表行 56/72dp 是"最小高度"，不是"固定高度"（配合 `android-density.md R4`）。
反例：48dp 高的单行 item 放两行中文，200% 时第二行被切掉。
动作：`fontScale 2.0` 截图；查 `height(`、`maxLines = 1`、`softWrap = false`。

## R7 系统栏与 IME 遮挡

判据：键盘弹出后输入框与提交按钮都在可见区；底部固定操作条随键盘上移；横屏优先切两栏，而不是把输入区压到 40dp。
反例：聊天输入框被键盘盖住一半；横屏后输入区只剩一条缝。
动作：弹出键盘截一张、横屏截一张，对照 `android-density.md R6`。

## 数值来源表

| 值 | 来源 |
|---|---|
| 点击区 = 内容 + padding（72×72dp vs 48×48dp） | 本项目按 Compose 布局语义推导（Modifier 链从外到内依次包裹，padding 在 clickable 之后会缩小可点区域）；示例值用于说明差值，不是官方文档数字 |
| 点击区 ≥48×48dp | `android-density.md R1`（material3 默认最小交互尺寸） |
| 列表项 key 的必要条件 | Compose 列表文档 https://developer.android.com/develop/ui/compose/lists（稳定 key 与状态保持） |
| rememberSaveable 与配置变更 | Compose 状态文档 https://developer.android.com/develop/ui/compose/state |
| 语义与读屏 | Compose 无障碍文档 https://developer.android.com/develop/ui/compose/accessibility/semantics |
| 200% 字体缩放 | https://developer.android.com/develop/ui/compose/text/fonts#non-linear-font-scaling（官方口径） |
| 56/72dp 行高（最小） | Material 列表规范；本项目按「最小高度」使用，理由：固定高度与字体缩放冲突 |
| 动画单调性判据、读屏「是什么+状态」判据 | 本项目取值，理由：官方只要求「有描述」，可验收的颗粒度需要项目自己定 |
