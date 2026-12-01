#!/usr/bin/env node
// 对比度门槛回归 —— 锁死 skills/ui-design/scripts/shoot.mjs 的 lint 判据。
//
// 判据来源：skills/ui-craft/references/a11y.md R1 = WCAG 2.1 AA
//   正文（< 24px，或 < 18.66px 且非加粗）≥ 4.5:1；大字（≥ 24px，或 ≥ 18.66px 加粗）≥ 3.0:1。
//
// 用法：
//   node tests/contrast-threshold.mjs
//
// 做法：每个用例自己写一份临时 HTML（os.tmpdir()），跑一次真实 shoot.mjs，
// 读 report.json 的 lint 数组，按元素 id 区分「被测元素」与「探针」，任一不符退出码 1。
//
// 每页都带一个固定探针（#999999 白底 16px = 2.85:1，见 PROBE）：
//   它必须被报出来。探针不在 examples 里 = 这一页压根没进入可测状态，
//   此时用例不算通过（也不是被测分支的结论），自动重试一次并打印告警。
//   这样「没扫到」不会被当成「没有问题」。
//
// 覆盖的分支（对应 shoot.mjs L817-889）：
//   A. 纯色底 + 真低对比度            → 必须报（deep-low / mid-low / plate-miss / plate-mid）
//   B. 纯色底 + 刚好过线              → 不得报（body-pass / large-edge）
//   C. hasOverlayPlate 抑制           → 计算底 < 1.5:1 且中心压在兄弟节点底板上时不得报
//                                       （slider-plate / chip-plate）
//   D. overMedia / background-image 跳过 → 底色不可知时整段跳过、不得报
//                                       （hero-media / hero-bg-image）
//
// 关键反例（必须能变红，否则本测试是假的；每条都已实测）：
//   1) shoot.mjs L886 `if (!(contrast < 1.5 && hasOverlayPlate(el, r))) {`
//      临时改成 `if (!(false && hasOverlayPlate(el, r))) {`（关掉抑制）
//      → slider-plate / chip-plate 必须 FAIL，其余全绿。
//   2) backdrop() 里 `if (s.backgroundImage !== "none") return null;` 改成 `if (false && …)`
//      → hero-bg-image 必须 FAIL。
//   3) `const bg = overMedia(r) ? null : backdrop(el);` 改成 `const bg = backdrop(el);`
//      → hero-media 必须 FAIL。
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SHOOT = join(HERE, '..', 'skills', 'ui-design', 'scripts', 'shoot.mjs')

/** 正文门槛（a11y.md R1）。 */
const BODY_MIN = 4.5
/** 大字门槛（a11y.md R1）。 */
const LARGE_MIN = 3.0
/** shoot.mjs 的大字判据：≥ 24px，或 ≥ 18.66px 且字重 ≥ 700。 */
const isLargeText = (size, weight) => size >= 24 || (size >= 18.66 && weight >= 700)
/** shoot.mjs 的抑制门槛：计算对比度低于此值且中心压在底板上才抑制误报。 */
const PLATE_MIN = 1.5
/** shoot 报出的读数与本地独立计算值的允许偏差。 */
const READING_TOLERANCE = 0.06

/** 页面级正对照：白底 #999999 16px 正文 = 2.85:1，每页都必须被报出来。 */
const PROBE = { id: 'contrast-probe', color: '#999999', size: 16, weight: 400 }
const PROBE_EXPECTED = 2.849
const PROBE_HTML = `  <div class="probe-slab">
    <span id="${PROBE.id}" class="probe">对比度探针</span>
  </div>`
const PROBE_CSS = `  .probe-slab { margin: 24px 40px; padding: 16px 20px; background: #ffffff; }
  .probe { color: ${PROBE.color}; font-size: ${PROBE.size}px; font-weight: ${PROBE.weight}; }`

/** 中文段落：≥ 30 字才会进 shoot 的正文检查分支，同时保证折成多行。 */
const PARAGRAPH =
  '这是一段用来验证对比度门槛的中文正文，长度超过三十个汉字才会进入正文检查分支，' +
  '再长一些是为了让它在窄栏里折成三行以上，从而同时走到正文行高与字号判定。'

// ---------------------------------------------------------------------------
// 用例表
//   color      被测文字的前景色
//   backdrop   本测试独立假定的「文字背后实际底色」；不给就是 #ffffff。
//              它不一定等于 shoot 的计算底：C 组用例正是靠这个差值触发抑制。
//   kind       HTML 构造器，缺省 text
//   expectFlag 期望被测元素是否出现在 contrastLow 的 examples 里
// ---------------------------------------------------------------------------
const CASES = [
  // ---- A. 纯色底真低对比度：必须报 ----
  {
    id: 'deep-low',
    title: '#999 白底 16px 正文',
    color: '#999999',
    size: 16,
    weight: 400,
    expectFlag: true,
    note: '2.85:1，远低于正文 4.5:1，新旧门槛都应报',
  },
  {
    id: 'mid-low',
    title: '#888 白底 16px 正文',
    color: '#888888',
    size: 16,
    weight: 400,
    expectFlag: true,
    note: '3.54:1，旧门槛 3.0:1 放行 → 这是本次修复的核心反例，修复前必失败',
  },

  // ---- B. 刚好过线：不得误报 ----
  {
    id: 'body-pass',
    title: '#767676 白底 16px 正文',
    color: '#767676',
    size: 16,
    weight: 400,
    expectFlag: false,
    note: '4.54:1，刚过正文 4.5:1，不得误报',
  },
  {
    id: 'large-edge',
    title: '#949494 白底 32px 大字',
    color: '#949494',
    size: 32,
    weight: 400,
    expectFlag: false,
    note: '约 3.0:1，按大字档（3.0:1）恰好通过，不得误报',
  },

  // ---- C. hasOverlayPlate 抑制：计算底 < 1.5:1 且有底板 → 不得报 ----
  {
    id: 'slider-plate',
    kind: 'slider',
    title: '深色页 + 半透明白 thumb 压 track，深色数值文字',
    // 浏览器外预计算（WCAG 相对亮度）：
    //   backdrop() 只沿祖先叠色，看到 body #23262d，看不到兄弟节点的 thumb
    //   → 计算对比 #23262d : #23262d = 1.00:1（< 1.5）
    //   实际渲染：rgba(255,255,255,.88) 压在 #16181d 的 track 上 ≈ #e5e5e6，
    //   #23262d 文字对它 = 12.01:1 —— 真实观感没问题，属于典型误报。
    color: '#23262d',
    backdrop: '#23262d',
    size: 16,
    weight: 400,
    expectFlag: false,
    note: '计算 1.00:1（兄弟 thumb 当底板）→ 走 hasOverlayPlate 抑制，不得报；关掉抑制时必须变红',
  },
  {
    id: 'chip-plate',
    kind: 'chip',
    title: '绝对定位胶囊底 + 浅灰文字压在胶囊上',
    // 浏览器外预计算：胶囊是兄弟节点（#23262d），backdrop() 看到白底
    //   → #e9e9e9 : #ffffff = 1.21:1（< 1.5）
    //   实际：#e9e9e9 : #23262d = 12.47:1，真实可读。
    color: '#e9e9e9',
    backdrop: '#ffffff',
    size: 15,
    weight: 400,
    expectFlag: false,
    note: '计算 1.21:1（绝对定位胶囊当底板）→ 抑制分支，不得报；关掉抑制时必须变红',
  },

  // ---- D. 底色不可知（媒体 / 背景图）：整段跳过，不得报 ----
  {
    id: 'hero-media',
    kind: 'media',
    title: '文字压在 canvas 媒体上（overMedia → bg = null）',
    // 浏览器外预计算：若 overMedia 守卫失效、退回白底，则 #f0f0f0 : #ffffff = 1.14:1
    //   → 会跌破正文 4.5:1 而被报；实际画面 #f0f0f0 压在 #1a1f29 上 = 14.4:1。
    color: '#f0f0f0',
    backdrop: '#ffffff',
    size: 16,
    weight: 400,
    expectFlag: false,
    note: 'bg 被 overMedia 置 null 整段跳过，不得报；去掉 overMedia 守卫时必须变红',
  },
  {
    id: 'hero-bg-image',
    kind: 'bgimage',
    title: '文字压在 CSS background-image 上（backdrop 返回 null）',
    // 浏览器外预计算：若 backdrop 的 backgroundImage 守卫失效、退回白底，
    //   则 #f0f0f0 : #ffffff = 1.14:1 → 会被报；实际画面 #f0f0f0 压在深色图上 = 14.4:1。
    color: '#f0f0f0',
    backdrop: '#ffffff',
    size: 16,
    weight: 400,
    expectFlag: false,
    note: '底色含背景图 → backdrop 返回 null，不得报；去掉 backgroundImage 守卫时必须变红',
  },

  // ---- E. 抑制必须窄：底板不压在字下 / 对比度在 1.5~4.5 之间 → 仍要报 ----
  {
    id: 'plate-miss',
    kind: 'plate-miss',
    title: '2.85:1 纯色正文，色块在下方未压住文字',
    color: '#999999',
    backdrop: '#ffffff',
    size: 16,
    weight: 400,
    expectFlag: true,
    note: '2.85:1，底板存在但不覆盖文字中心 → hasOverlayPlate 必须为 false，照常报',
  },
  {
    id: 'plate-mid',
    kind: 'chip-mid',
    title: '3.45:1 文字压在有底的胶囊上（未到 1.5 抑制线）',
    color: '#8a8a8a',
    backdrop: '#ffffff',
    size: 16,
    weight: 400,
    expectFlag: true,
    note: '3.45:1 > 1.5:1，抑制只对 < 1.5 生效，因此仍须报 contrastLow —— 防止抑制被改宽',
  },
]

/** WCAG 2.x 相对亮度（独立实现，不 import shoot.mjs 的内部函数）。 */
function luminance(hex) {
  const value = hex.replace('#', '')
  const channels = [0, 2, 4].map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
  const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

function contrastRatio(hex, background = '#ffffff') {
  const a = luminance(hex)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** 统一页面外壳：白底 body + 用例自己的样式 + body 末尾的探针。 */
function pageShell(title, style, body, { bodyBackground = '#ffffff' } = {}) {
  return `<!doctype html>
<html lang="zh">
<head>
<meta charset="utf-8">
<title>${title}</title>
<style>
  html, body { margin: 0; background: ${bodyBackground}; }
  body { font-family: "Microsoft YaHei", "PingFang SC", sans-serif; }
${style}
${PROBE_CSS}
</style>
</head>
<body>
${body}
${PROBE_HTML}
</body>
</html>
`
}

function buildTextHtml({ color, size, weight }) {
  return pageShell(
    'contrast case',
    `  p {
    margin: 0;
    padding: 24px 32px;
    max-width: 32em;
    line-height: 1.7;
    color: ${color};
    font-size: ${size}px;
    font-weight: ${weight};
  }`,
    `  <p id="target">${PARAGRAPH}</p>`,
  )
}

/**
 * 滑块：深色页 + 深色 track，thumb 是 88% 白的圆点压在 track 上，
 * 数值文字用与页面同色的深色、正好落在 thumb 中心。
 * 几何：thumb 156..204 × 4..52（中心 180,28）；track 0..360 × 22..34（被 thumb 压住）；
 *       文字盒 156..204 × 14..42（中心 180,28，落在 thumb 与 track 内部）。
 */
function buildSliderHtml({ color, size, weight }) {
  return pageShell(
    'slider overlay plate',
    `  .slider { position: relative; width: 360px; height: 56px; margin: 48px 40px 0; }
  .track {
    position: absolute; left: 0; right: 0; top: 22px; height: 12px;
    border-radius: 6px; background: #16181d;
  }
  .thumb {
    position: absolute; left: 156px; top: 4px; width: 48px; height: 48px;
    border-radius: 50%; background: rgba(255, 255, 255, 0.88);
    box-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
  }
  .thumb-value {
    position: absolute; left: 156px; top: 14px; width: 48px; height: 28px;
    line-height: 28px; text-align: center;
    color: ${color}; font-size: ${size}px; font-weight: ${weight};
  }`,
    `  <div class="slider">
    <div class="track"></div>
    <div class="thumb"></div>
    <span id="target" class="thumb-value">60</span>
  </div>`,
    { bodyBackground: '#23262d' },
  )
}

/** 绝对定位胶囊：底板是兄弟节点，文字压在胶囊中心。 */
function buildChipHtml({ color, size, weight }) {
  return pageShell(
    'chip overlay plate',
    `  .chip-wrap { position: relative; width: 220px; height: 56px; margin: 48px 40px 0; }
  .chip-plate { position: absolute; left: 0; top: 0; width: 220px; height: 56px; border-radius: 28px; background: #23262d; }
  .chip-label {
    position: absolute; left: 0; top: 16px; width: 220px; height: 24px; line-height: 24px;
    text-align: center; color: ${color}; font-size: ${size}px; font-weight: ${weight};
  }`,
    `  <div class="chip-wrap">
    <div class="chip-plate"></div>
    <span id="target" class="chip-label">进行中</span>
  </div>`,
  )
}

/** 对比度在 1.5~4.5 之间、但同样压在胶囊中心：抑制条件不成立，仍须报。 */
function buildChipMidHtml({ color, size, weight }) {
  return pageShell(
    'chip mid contrast',
    `  .chip-wrap { position: relative; width: 360px; height: 96px; margin: 40px 40px 0; }
  .chip-plate { position: absolute; left: 0; top: 0; width: 360px; height: 96px; border-radius: 16px; background: #23262d; }
  .chip-label {
    position: absolute; left: 0; top: 32px; width: 360px; height: 32px; line-height: 32px;
    text-align: center; color: ${color}; font-size: ${size}px; font-weight: ${weight};
  }`,
    `  <div class="chip-wrap">
    <div class="chip-plate"></div>
    <span id="target" class="chip-label">进行中</span>
  </div>`,
  )
}

/** 文字压在 canvas 媒体上：media 列表命中 → overMedia(r) 为真 → bg = null。 */
function buildMediaHtml({ color, size, weight }) {
  return pageShell(
    'text over canvas media',
    `  .hero { position: relative; width: 640px; height: 260px; margin: 40px 40px 0; border-radius: 12px; overflow: hidden; }
  .hero-media { position: absolute; left: 0; top: 0; width: 640px; height: 260px; display: block; }
  .hero-copy {
    position: absolute; left: 32px; top: 92px; width: 460px;
    margin: 0; line-height: 1.7;
    color: ${color}; font-size: ${size}px; font-weight: ${weight};
  }`,
    `  <div class="hero">
    <canvas class="hero-media" width="1280" height="520"></canvas>
    <p id="target" class="hero-copy">${PARAGRAPH}</p>
  </div>
  <script>
    const ctx = document.querySelector('.hero-media').getContext('2d');
    ctx.fillStyle = '#1a1f29';
    ctx.fillRect(0, 0, 1280, 520);
  </script>`,
  )
}

/** 文字压在 CSS background-image 上：backdrop() 读到 backgroundImage != none 就返回 null。 */
function buildBgImageHtml({ color, size, weight }) {
  const svg =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='1280' height='520'%3E" +
    "%3Crect width='1280' height='520' fill='%231a1f29'/%3E%3Ccircle cx='1040' cy='120' r='180' fill='%232b3444'/%3E" +
    '%3C/svg%3E'
  return pageShell(
    'text over css background image',
    `  .hero {
    position: relative; width: 640px; height: 260px; margin: 40px 40px 0; border-radius: 12px;
    background-image: url("${svg}"); background-size: cover; background-position: center;
  }
  .hero-copy {
    position: absolute; left: 32px; top: 92px; width: 460px;
    margin: 0; line-height: 1.7;
    color: ${color}; font-size: ${size}px; font-weight: ${weight};
  }`,
    `  <div class="hero">
    <p id="target" class="hero-copy">${PARAGRAPH}</p>
  </div>`,
  )
}

/** 低对比度正文 + 一块不覆盖文字的深色底板：hasOverlayPlate 必须为 false。 */
function buildPlateMissHtml({ color, size, weight }) {
  return pageShell(
    'plate not covering text',
    `  .stack { position: relative; width: 520px; margin: 40px 40px 0; }
  .plain {
    position: relative; margin: 0; padding: 24px 32px; max-width: 32em;
    line-height: 1.7; color: ${color}; font-size: ${size}px; font-weight: ${weight};
  }
  .side-plate {
    position: absolute; left: 320px; top: calc(100% + 20px); width: 160px; height: 96px;
    border-radius: 12px; background: #23262d;
  }`,
    `  <div class="stack">
    <p id="target" class="plain">${PARAGRAPH}</p>
    <div class="side-plate"></div>
  </div>`,
  )
}

const BUILDERS = {
  text: buildTextHtml,
  slider: buildSliderHtml,
  chip: buildChipHtml,
  'chip-mid': buildChipMidHtml,
  media: buildMediaHtml,
  bgimage: buildBgImageHtml,
  'plate-miss': buildPlateMissHtml,
}

function buildHtml(testCase) {
  const build = BUILDERS[testCase.kind ?? 'text']
  if (!build) throw new Error(`未知用例类型：${testCase.kind}`)
  return build(testCase)
}

/** 跑一次 shoot.mjs，返回该次 report.json 里的 lint 条目（扁平化）。 */
function runShoot(htmlPath, outDir) {
  const result = spawnSync(process.execPath, [SHOOT, htmlPath, '--size', 'desktop', '--out', outDir], {
    encoding: 'utf8',
    timeout: 180_000,
  })
  if (result.error) throw new Error(`shoot.mjs 启动失败：${result.error.message}`)
  let report
  try {
    report = JSON.parse(readFileSync(join(outDir, 'report.json'), 'utf8'))
  } catch (error) {
    const detail = [result.stdout, result.stderr].filter(Boolean).join('\n').trim()
    throw new Error(`读不到 report.json（${error.message}）；shoot 退出码 ${result.status}\n${detail}`)
  }
  if (!Array.isArray(report)) throw new Error('report.json 最外层不是数组')
  return report.flatMap((entry) => (Array.isArray(entry.lint) ? entry.lint : []))
}

/** shoot 的 examples 形如 `p#target「文字」（2.85:1）`；按 id 取该元素那一行。 */
const lineOf = (hit, id) => (hit?.examples ?? []).find((line) => typeof line === 'string' && line.includes(`#${id}`)) ?? null
const readingOf = (line) => (line ? (line.match(/([\d.]+):1/)?.[1] ?? null) : null)

/**
 * 跑一次并解析；探针没出现说明这一页没进入可测状态（不是被测分支的结论），
 * 返回 { unmeasured: true }，由调用方重试一次。
 */
function probe(htmlPath, outDir) {
  const lint = runShoot(htmlPath, outDir)
  const hit = lint.find((item) => item && item.rule === 'contrastLow') ?? null
  const probeLine = lineOf(hit, PROBE.id)
  return {
    hit,
    unmeasured: !probeLine,
    targetLine: lineOf(hit, 'target'),
    probeReading: readingOf(probeLine),
    targetReading: readingOf(lineOf(hit, 'target')),
    count: hit?.count ?? 0,
  }
}

const root = mkdtempSync(join(tmpdir(), 'ui-contrast-'))
console.log(`对比度门槛回归 · shoot: ${SHOOT}`)
console.log(`临时目录：${root}`)
console.log(`门槛：正文 ${BODY_MIN}:1 / 大字 ${LARGE_MIN}:1（a11y.md R1）· 抑制线 < ${PLATE_MIN}:1`)
console.log(`每页正对照探针：#${PROBE.id} ${PROBE_EXPECTED.toFixed(2)}:1（必须被报出来）\n`)

let pass = 0
let fail = 0

for (const testCase of CASES) {
  const htmlPath = join(root, `${testCase.id}.html`)
  writeFileSync(htmlPath, buildHtml(testCase), 'utf8')

  const expected = contrastRatio(testCase.color, testCase.backdrop)
  const tier = isLargeText(testCase.size, testCase.weight) ? '大字' : '正文'
  const threshold = tier === '大字' ? LARGE_MIN : BODY_MIN
  const suppressed = expected < PLATE_MIN && !testCase.expectFlag
  const problems = []
  let state = null

  try {
    state = probe(htmlPath, join(root, `out-${testCase.id}`))
    if (state.unmeasured) {
      console.log(`    ! [${testCase.id}] 探针没出现：这一页没进入可测状态，重试一次`)
      state = probe(htmlPath, join(root, `out-${testCase.id}-retry`))
    }
    if (state.unmeasured) {
      problems.push('页面没进入可测状态：连固定探针 #contrast-probe 都没出现在 contrastLow 里，本用例不作结论')
    } else {
      const targetFlagged = Boolean(state.targetLine)
      const probeOk = state.probeReading !== null && Math.abs(Number(state.probeReading) - PROBE_EXPECTED) <= READING_TOLERANCE
      const expectCount = testCase.expectFlag ? 2 : 1
      if (targetFlagged !== testCase.expectFlag) {
        problems.push(
          testCase.expectFlag
            ? `漏报：${expected.toFixed(2)}:1 低于${tier}门槛 ${threshold}:1，但 #target 不在 contrastLow 里`
            : `误报：${expected.toFixed(2)}:1 按分支不应报，但 #target 出现在 contrastLow 里`,
        )
      }
      if (state.count !== expectCount) {
        problems.push(`计数不符：contrastLow.count = ${state.count}，期望 ${expectCount}（探针${testCase.expectFlag ? ' + 被测元素' : ''}）`)
      }
      if (!probeOk) {
        problems.push(`正对照失效：探针读 ${state.probeReading ?? '无'}，期望 ${PROBE_EXPECTED.toFixed(2)}（容差 ${READING_TOLERANCE}）`)
      }
      if (targetFlagged && state.targetReading !== null && Math.abs(Number(state.targetReading) - expected) > READING_TOLERANCE) {
        problems.push(`读数对不上：shoot 报 ${state.targetReading}:1，本测试独立算 ${expected.toFixed(2)}:1（容差 ${READING_TOLERANCE}）`)
      }
    }
  } catch (error) {
    problems.push(error.message)
  }

  const ok = problems.length === 0
  const flagged = Boolean(state?.targetLine)
  const measured = state?.targetLine ? `shoot 读数 ${state.targetReading}:1` : 'shoot 未报（无读数）'
  const branch = suppressed ? '抑制/跳过分支' : '照常判定'
  console.log(
    `${ok ? '✓' : '✗'} [${testCase.id}] ${testCase.title}（${tier}档，门槛 ${threshold}:1，${branch}）`,
  )
  console.log(`    本测试独立计算：${expected.toFixed(2)}:1 · ${measured} · 探针 ${state?.probeReading ?? '无'}:1`)
  console.log(`    判定：${flagged ? '报 contrastLow' : '不报'} · 期望：${testCase.expectFlag ? '报' : '不报'} → ${ok ? 'PASS' : 'FAIL'}`)
  console.log(`    说明：${testCase.note}`)
  for (const problem of problems) console.log(`    ✗ ${problem}`)
  console.log('')

  if (ok) pass += 1
  else fail += 1
}

console.log(`CONTRAST ${fail === 0 ? 'PASS' : 'FAIL'} · PASS ${pass} / FAIL ${fail}`)
process.exit(fail === 0 ? 0 : 1)
