# 取证：怎么截、怎么读、放在哪

读这篇的时机：要证明"画面真的对了"。视觉验收只认真实画面：没看截图不许宣称通过，也不许给视觉打分。

## 0. 先定位脚本

下面所有命令都调用**本 skill 目录下的 `scripts/shoot.mjs`**（本 skill 目录＝含本 SKILL.md 的那个目录）。省事的定位办法：运行一次不带参数的宿主命令 `/ui-shot`，它会把解析出的脚本绝对路径打印出来，复制到 `$shoot`：

```powershell
$shoot = "<粘贴 /ui-shot 打印出的 shoot.mjs 绝对路径>"
node $shoot --help
```

不要把这行绝对路径写进项目脚本。宿主没有该命令时，直接到本 skill 目录里找 `scripts\shoot.mjs`。

## 1. 两种用途，别混在一起

| 用途 | 什么时候 | 截多少 |
| :--- | --- | --- |
| **看一眼** | 改完一批改动，想看效果 | 只截当前这一屏。攒一批改动再截，不是每改一处截一次；页面没变不重复截 |
| **取证** | 送评审前、交付前 | 桌面 + 手机两个标准视口，加 1–2 个代表交互状态；每轮只补这一轮改动影响到的证据 |

方向阶段每个方向只截一张首屏，不取整套。没有动过的状态沿用上一轮文件，交接时注明哪些沿用；改共享样式这类说不准的，重取那一项。

## 2. 视口清单

| 视口 | 尺寸 | 用途 |
| :--- | --- | --- |
| desktop | 1440×900 | 主判据，工作区与后台必须在这个尺寸下成立 |
| mobile | 390×844 | 窄屏与中文换行 |
| 缩放 100% / 200% | 同上 | 文字实际阅读尺寸；200% 检查放大后是否崩 |

只在送评审与交付时取全套；平时看效果只截当前视口。

## 3. 命令（PowerShell 可直接执行）

```powershell
# 一次截桌面与手机两个标准视口
node $shoot index.html --out .ui-studio\invite\shots --size "desktop,mobile"

# 只看改过的局部区域
node $shoot index.html --out .ui-studio\invite\shots --selector ".invite-card"

# 操作几步再截，验证交互状态
node $shoot index.html --out .ui-studio\invite\shots --steps "click .panel; wait 300; fill #email user@example.com"

# 动效：出带时间的序列图
node $shoot index.html --out .ui-studio\invite\shots --frames 10 --steps "click .dialog"

# 给用户圈问题：在元素上画框并编号
node $shoot index.html --out .ui-studio\invite\shots --mark "1=.topbar .save; 2=.filter-row"

# 前后对比：两张图拼一张
node $shoot --stitch .ui-studio\invite\shots\before.png --label "修改前" --stitch .ui-studio\invite\shots\after.png --label "修改后" --out .ui-studio\invite\shots
```

规则：命令报错时照它给出的写法重跑；拿不准参数就先加 `--dry-run`（不启动浏览器）。交互状态用 `--steps` 触发，不要在页面代码里为截图专门加 `?state=` 路由。带 sticky 顶栏或监听 `resize` 的页面不加 `--full`，否则会出现空白拼接伪影。

## 4. 读懂 `report.json` 里的 `lint`

每次截图会在 `--out` 目录写出 `report.json`，其中 `lint` 列出四项可读性与渲染硬问题：

| lint 项 | 含义 | 不改代码也要先判断 |
| :--- | --- | --- |
| 对比度不达标 | 正文与背景对比低于 4.5:1，大字低于 3:1 | 在浅色照片上压字的区域，改成压暗底或换位置 |
| 正文小于 11px | 有正文的字号小于 11px | 缩小屏或降一档次要信息，不整体缩字号 |
| 多行正文行高过紧 | 行高小于字号的 1.4 倍 | 加到 1.5–1.7，长文可到 1.8 |
| 首屏停在透明态 | 入场动画让首屏元素以透明状态出现在截图里 | 等状态稳定再截，或检查是否真的没显示 |

```powershell
Get-Content .ui-studio\invite\shots\report.json -Raw | ConvertFrom-Json | Select-Object -ExpandProperty lint
```

`lint` 只查上面四类硬问题，它不管层级、构图、配色是否成立。

## 5. 三条必须记住的判据

- **截图保存成功 ≠ 已经看过**。命令退出码为 0 只说明文件写出来了；必须自己打开图看。
- **`lint` 清零 ≠ 好看**。四项清零只说明没有硬性可读性缺陷，画面可能仍然平庸、层级仍然不清。
- **只看代码 ≠ 视觉验收**。看不到图就写"未验证实际视觉"，不给视觉评分。

## 6. 证据放哪、怎么命名

统一放在项目下的 `.ui-studio\<任务名>\`，不放进 skill 安装目录，也不提交进正式交付：

```
.ui-studio\<任务名>\
├── shots\            截图与序列图
│   ├── login-desktop-round1.png
│   ├── login-mobile-round1.png
│   └── login-desktop-round2.png
├── report.json       工具输出（lint 在这里）
└── review-1.md       评审报告（由 ui-review 或评审者写）
```

命名规则：`<页面>-<视口>-round<轮次>.<png>`。轮次只增不改名，方便两轮前后对比；同一轮重截就在末尾加 `-b`。任务名用简短可辨认的词，重名时加后缀，不覆盖别人的目录。项目已有截图目录约定时沿用，不另建 `.ui-studio`。

## 7. 收尾自检

交付前逐条过：桌面与手机两个视口都在；这一轮改动的状态都截了；`lint` 已读并逐项判断过；截图自己看过一遍；证据目录里有 `report.json`；评审报告里引用的图路径真实存在。

来源：截图命令与 `lint` 四项、`--steps`/`--frames`/`--mark`/`--stitch` 的用法改编自 oil-oil/oil-ui 的 tools 与 workdir（MIT），本文件改写为中文执行手册并换了目录约定。
