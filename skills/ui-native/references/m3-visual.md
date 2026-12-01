# M3 视觉参数：取哪一档

**什么时候读这篇**
- 界面能跑，但看着"平、灰、没层次"。
- 要定字号、圆角、底色、阴影，拿不准取哪一档。
- 用了动态取色，怀疑某些文字对比度不够。

## R1 底色是 tonal surface 体系，不是"主色 + 灰"

判据：层级用 6 个 surface 角色表达。亮色下层越高、底色越深：container-lowest 100 → low 96 → container 94 → high 92 → highest 90；页面底 surface 98；比页面更暗的区域用 surface-dim 87。暗色反序：surface 6、lowest 4、low 10、container 12、high 17、highest 22。tone 即 L*：实测 Neutral98 L*=98.0、Neutral94 L*=94.5。

反例：全站 #FFFFFF 底 + 卡片加阴影分层；或反过来给每个区块换一个近似白。

动作：数一屏用了几个 surface 角色，>3 个说明层级过多。相邻两层实测对比度只有 1.07–1.23:1（high/container 1.07、highest/surface 1.23），所以底色不能单独承担分层，必须配合间距、圆角、描边或字重。

## R2 Type scale 15 档，界面只用 5–7 档

判据：M3 共 15 个 textStyle（display / headline / title / body / label × large / medium / small）。字号/行高（sp）：display 57/64、45/52、36/44；headline 32/40、28/36、24/32；title 22/28、16/24、14/20；body 16/24、14/20、12/16；label 14/20、12/16、11/16。

选择规则（每屏）：
- 屏幕名 1 档：headlineSmall 24 或 titleLarge 22；大屏首页可用 headlineMedium 28。
- 区块标题 1 档：titleMedium 16。
- 正文 1 档：bodyLarge 16；高密度列表用 bodyMedium 14。
- 辅助/元信息 1 档：bodySmall 12。
- 按钮/标签 1 档：labelLarge 14；底部导航 labelMedium 12。

合计 ≤7 档。出现第 8 档先合并相邻档（差 2sp 的两档只留一档）。

反例：把 15 档全配成组件默认值，一屏出现 6 种字号却分不出主次。
动作：列出屏幕全部 textStyle 去重，>7 合并；检查相邻档差 ≥2sp。

## R3 Shape 按元素尺寸映射，不是一套圆角

判据：none 0（通栏列表、分区）、extra-small 4（输入框、chip 内嵌）、small 8（小卡片、菜单）、medium 12（卡片、列表面板）、large 16（FAB、大卡片）、extra-large 28（对话框、bottom sheet）、full 50%（按钮、头像、badge）。

反例：所有圆角 16dp；或卡片 16、里面按钮也 16、再里面 chip 还 16。
动作：同一屏圆角去重 ≤3 档；嵌套时内圆角 = 外圆角 − 内边距（≥0），避免"圆角套圆角"。

## R4 Elevation 是 tonal + 阴影双轨

判据：高度档 0/1/3/6/8/12dp。默认用 surface 角色表达高度（R1）；需要 elevation 时先 tonal（surfaceTint 叠加），阴影只给真正悬浮的元素：FAB、菜单、snackbar、bottom sheet、dialog。每屏带 shadow 的元素 ≤2。

反例：列表项、卡片、按钮全加 shadow；暗色下继续靠阴影分层（几乎看不见）。
动作：数带 shadow 的元素，其余改成 container 色 + outlineVariant 描边。

## R5 对比度 4.5:1 / 3:1，动态取色必须实测

判据：正文 ≥4.5:1；大字（≥18sp 或 14sp 粗体）≥3:1；图标、描边、控件边界 ≥3:1。
基线实测量（material3 1.3.1 基线色，亮色）：onSurface/surface 16.23、onSurfaceVariant/surface 8.88、primary/surface 6.12、onPrimary/primary 6.44、error/surface 6.21；outline/surface 4.33（只能当控件边界，不能当正文）、outlineVariant/surface 1.62（只能当分割线）。
动态取色：同一角色在不同 seed 下会掉到 4.5 以下，尤其 primary 上的 onPrimary、container 上的 on*Container，必须逐对实测。

反例：用 outline 当次要说明文字（4.33 不合格）；把 container 色块当"分隔线"（1.07–1.23 看不见）。
动作：抽 5 对（正文、次要、按钮、错误、选中）跑对比度；<4.5 换 on* 角色或加深一档 tone，不靠加粗硬凑。

## R6 彩色只给"一个主动作 + 一个选中态"

判据：primary 只出现在 1 个主按钮 + 当前选中项；container 色给低强调块；error 只给破坏性动作与错误态；tertiary 每屏 ≤1 处点缀。
反例：每个卡片标题都 primary 色、所有图标 tint primary。
动作：数一屏 primary 元素，>3 减到 1–2。

## R7 暗色不是反色

判据：暗色底用 Neutral6（#141218）而不是 #000；正文用 Neutral90（#E6E0E9）而不是 #FFF；分层改用 surface 12/17/22 + outlineVariant 30 描边，阴影只留给悬浮组件。
反例：亮色直接反相，纯白字 + 纯黑底。
动作：暗色截图查三处：大面积是否纯黑、正文是否纯白、阴影是否还在当分层手段。

## 数值来源表

| 值 | 来源 |
|---|---|
| surface 6 角色 tone（100/96/94/92/90，98、87；暗色 4/10/12/17/22，6、24） | Material3 1.3.1 AAR `ColorLightTokens`/`ColorDarkTokens` 的角色→PaletteTokens tone 映射（本机字节码提取）；官方 https://m3.material.io/styles/color/roles |
| tone = L* | 用 AAR 基线 Neutral 色按 CIELAB 复算（98→98.0、94→94.5、90→89.9） |
| 15 档字号/行高 | 同 AAR `TypeScaleTokens` 常量；官方 https://m3.material.io/styles/typography/type-scale-tokens |
| shape 0/4/8/12/16/28/full | 同 AAR `ShapeTokens` 常量（full 即 `CircleShape`，50%）；官方 https://m3.material.io/styles/shape/corner-radius-scale |
| elevation 0/1/3/6/8/12dp | 同 AAR `ElevationTokens.Level0..Level5`；官方 https://m3.material.io/styles/elevation/tokens |
| 4.5:1 / 3:1 | WCAG 2.1 AA（1.4.3 / 1.4.11）；与 ui-craft `a11y.md R2` 同口径 |
| 基线对比度数值 | 用 AAR `PaletteTokens` 色值按 WCAG 公式实算（本机） |
| 只用 5–7 档、surface ≤3、shadow ≤2、primary ≤3 | 本项目取值，理由：M3 给的是全量 token，界面需要可分辨的层次；超过后层次不再增加、只增加噪声 |
