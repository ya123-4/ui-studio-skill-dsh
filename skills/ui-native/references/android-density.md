# Android 密度与交互尺寸

**什么时候读这篇**
- 按钮点不准、手指老点错。
- 内容被状态栏 / 导航条 / 手势条挡住。
- 手机版式在平板或折叠屏上被硬拉伸。
- 用户把系统字号调大后文字被裁。

## R1 触摸目标 48×48dp，不是 Web 的 44px

判据：每个可点元素最终 bounds ≥48×48dp；视觉尺寸可以更小，但 hit area 必须补齐。Material3 默认注入 48dp 最小交互尺寸（本机 material3 1.3.1 的 `LocalMinimumInteractiveComponentSize` 默认值即 48dp，字节码核对）。Web 的 44×44px 来自 WCAG 2.5.5，Android 按 Material 取 48dp，两边不要互相抄。

反例：24dp 图标直接当按钮；两个 32dp chip 上下相邻只留 4dp。
动作：Layout Inspector 或开发者选项「显示布局边界」量 bounds；不足 48 的补 padding，而不是放大图标。

## R2 相邻可点元素间距 ≥8dp

判据：两个独立可点目标的边缘距离 ≥8dp（Material 无障碍基线）；同组内的 icon 按钮可紧凑，但 hit area 不能重叠。
反例：底部导航塞 6 项，每项只剩 60dp 宽，标签几乎贴边（见 SKILL.md 判例）。
动作：在截图上量相邻 target 的 gap；<8dp 就合并目的地或换形态（Rail / Drawer / 「更多」）。

## R3 字号只用 sp

判据：字号、行高、字距用 sp；图标、间距、容器尺寸用 dp。用 dp 写字号，用户调系统字号时不会变，等于关掉了无障碍。
反例：`fontSize = 14.dp`；在 `TextStyle` 里用 dp 构造 `TextUnit`。
动作：全局搜 `fontSize` / `lineHeight` / `letterSpacing` 是否出现 `.dp`。

## R4 字体缩放 200% 不裁切

判据：系统 fontScale 2.0 下文本不裁切、不重叠、不丢关键信息；容器高度随内容增长（用 minHeight 而不是 height），列表行允许换行。Android 14 起字体缩放支持到 200%（非线性缩放），Compose 1.6+ 默认按非线性曲线换算（官方文档口径）。
反例：48dp 固定行高 + 单行 label，200% 时文字被切掉一半。
动作：`adb shell settings put system font_scale 2.0` 后逐屏截图（验完改回 1.0）；查固定 `height`、`maxLines = 1`、`softWrap = false`。

## R5 密度档决定导航形态与列数

判据（窗口宽度）：compact <600dp、medium 600–839、expanded 840–1199、large 1200–1599、extra-large ≥1600。600 这个界在本地 navigation-3 文档镜像里以 `WIDTH_DP_MEDIUM_LOWER_BOUND` 出现；其余按 androidx.window 官方口径。
每档的形态：compact 用底部 NavigationBar + 单列；medium 用 NavigationRail + 2 列；expanded 用 NavigationDrawer（或 rail）+ 2–3 列；正文内容区 max width 600–720dp（与 ui-craft `spacing.md R7` 同口径）。
反例：固定 360dp 宽的布局在大屏上等比放大；手机版底部栏在 840dp 上仍横跨全屏。
动作：改窗口宽度（开发者选项或 `wm size`）分别过 600 / 840 / 1200 三个点截图，核对导航形态与列数真的切换。

## R6 edge-to-edge：inset 三类，按 safeDrawing 留白

判据：至少消费 statusBars、navigationBars、systemGestures 三类 inset（另加 ime、displayCutout）；可点、可拖元素不要落进左右手势区。本机实测（某 6.7 英寸机型，1260×2800px，560dpi）：statusBars 42dp、navigationBars 18dp、systemGestures 左右各 24dp、displayCutout 顶部 35.7dp。
反例：底部按钮贴屏幕底被手势条盖住；横向滑动的卡片压进左边缘 24dp 手势区，一滑就返回。
动作：`adb shell dumpsys window displays` 里找 `InsetsSource ... type=systemGestures`，拿真机值；三键导航与手势导航各截一张。

## R7 最后一行与系统栏

判据：滚动容器底部 padding = navigationBars inset；顶部 app bar 从 statusBars 下开始；IME 弹出时输入框在 ime inset 之上。
反例：列表最后一条被导航条遮掉半个字高；键盘弹起后输入框被压到键盘后面。
动作：滚到底截图；打开键盘再截一张。

## 数值来源表

| 值 | 来源 |
|---|---|
| 48×48dp 最小交互尺寸 | material3 1.3.1 AAR `InteractiveComponentSizeKt$LocalMinimumInteractiveComponentSize$1` 默认值 48dp（本机字节码核对）；官方 https://developer.android.com/develop/ui/compose/accessibility |
| 44×44px（仅作对比） | WCAG 2.5.5 Target Size |
| 相邻目标 ≥8dp | Material 无障碍基线（m3.material.io/foundations/accessible-design/accessibility-basics）；本项目按"边缘距离"落地，理由：hit area 补齐后视觉间距仍需 ≥8dp 才不误触 |
| sp / dp 分工 | Android 官方资源体系；Compose 文档 https://developer.android.com/develop/ui/compose/text |
| 200% 字体缩放 | 官方口径 https://developer.android.com/develop/ui/compose/text/fonts#non-linear-font-scaling（本会话无法联网复核原文；Android 14 非线性缩放为公开事实） |
| 600 / 840 / 1200 / 1600 界 | 600 见本机 navigation-3 文档镜像 `WIDTH_DP_MEDIUM_LOWER_BOUND`；其余按 https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes |
| 各档导航形态与列数 | 本项目取值，理由：M3 只给"何时换形态"的原则，列数需按内容密度定；本表给默认值，允许按内容加一列但不得超过 3 列 |
| 本机 inset 实测值 | `adb -s "$ANDROID_SERIAL" shell dumpsys window displays`（2026-11-29 实测） |
