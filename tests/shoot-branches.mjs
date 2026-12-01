#!/usr/bin/env node
// frames / stitch / motion 三分支回归 —— 锁死 skills/ui-design/scripts/shoot.mjs 除对比度之外的三条高频分支。
//
// 判据来源：`node skills/ui-design/scripts/shoot.mjs --help`（实测 2026-11-29）+ 源码：
//   --frames <帧数>    只出 motion[-组名]-sequence.png：均匀取 2–120 帧并标时间，不编码视频；
//                      默认最多 4 列，--columns 可改（help L54-55；采样 sequenceFrames L1560-1569；
//                      拼序列 composeImages L1336-1415；校验 L377「--frames 需要 2–120 的整数」）
//   --stitch <图片>    可多次，每张后可接 --label；输出 stitch.png，--columns 默认 2（help L50-53；
//                      列数/尺寸 composeImages L1363-1413；互斥与补全校验 L372-376）
//   --motion           探测首次进入 / 动作反馈 / 首屏滚动 / 从头滚到底，单屏跳过滚动（help L43、
//                      L126-128；probeMotion L1795-1845；报告条目 motion-probe L1985-1995）
//
// 用法：
//   node tests/shoot-branches.mjs
//
// 做法：真跑 CLI（spawnSync），读 --out 里的产物与 report.json，逐例断言；任一不符退出码 1。
//   产物断言不只看「文件存在」：读文件头 89 50 4E 47、解 IHDR 宽高，并与 report.json 的几何、
//   本测试独立重算的版面（predictLayout）三方对齐。
//
// 关键反例（必须能变红，否则本测试是假的）：
//   1) shoot.mjs L377 `+opt.frames > 120` 临时改成 `> 1`
//      → B1-1 / B1-2 / B1-3（frames 6 / 2 / 120 三个正向例）必须 FAIL，B1-4/5 仍绿。
//   2) shoot.mjs L1367 `columns = Math.min(columns, images.length)` 临时改成 `Math.min(1, images.length)`
//      → B2-1 / B2-3 / B2-4 / B2-5（默认 2 列的拼图例）必须 FAIL，B2-2（--columns 1）仍绿。
//   两条反例都要求还原后用 SHA-256 证明文件逐字节复原。
//
// 环境依赖：本机 Chrome / Edge（与 shoot.mjs 相同），单例给 240 秒；跑完清一次 shoot 专用 profile 的 Chrome。
// Chrome 连接中断这类传输层抖动会整次重跑一次并在收尾打印（业务拒绝不重试，避免把反例掩盖成偶发）。
//
// 用例：B1-1 frames 6 / B1-2 frames 2+columns / B1-3 frames 120 / B1-4 frames 1 被拒 /
//       B1-5 frames 200 被拒 / B2-1 默认两列 / B2-2 label+单列 / B2-3 match-width /
//       B2-4 crop / B2-5 scale / B2-6 混用被拒 / B2-7 match-width 缺一张被拒 /
//       B3-1 单屏跳过滚动 / B3-2 长页走滚动分支。
// 已知未覆盖（留给后续卡片）：--record 视频编码（要 ffmpeg、慢）、--entry 首次出场录屏、
//   --hold、--evidence 总装、--mask/--mark/--compare/--sheet 截图变体、--selector/--thumb/--zoom/--states、
//   --steps 的「动作反馈」相位、--crop 超出图片报错、--match-width 超出原图宽报错、--scale 的 4/5 分数写法、
//   --columns 大于图片数时的夹取、同名文件自动加编号、report.json 的 warnings/consistency。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const SHOOT = join(HERE, '..', 'skills', 'ui-design', 'scripts', 'shoot.mjs')

/** 单个 shoot 调用的上限：帧序列 / 拼图 / 动效探测都要起 Chrome（对比度测试用 180s）。 */
const RUN_TIMEOUT = 240_000
/**
 * 传输层抖动的重试判据：Chrome 连接/CDP 出错时整次重跑一次。
 * 只认传输层报错，不认业务拒绝（--frames 区间、--match-width 互斥之类的提示不重试），
 * 否则反例会被重试掩盖成「偶发」。
 */
const TRANSPORT_FAILURE = /连接浏览器|已停止执行|CDP|协议|超时|意外断开/
/** composeImages 的版面常数（L1351）。 */
const MARGIN = 24
const GAP = 16
const LINE_HEIGHT = 24
/** --frames 的合法区间（help L54、校验 L377）。 */
const FRAMES_MIN = 2
const FRAMES_MAX = 120
/** PNG 文件头（signature）。 */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

// ---------------------------------------------------------------------------
// 页面素材
// ---------------------------------------------------------------------------

/**
 * 进入动画用 JS 逐帧写 style：headless 里纯 compositor 的 CSS 动画常常拿不到足够多的
 * requestAnimationFrame 采样（实测 CSS 版 --motion 报「首次进入 0 个元素」），
 * 主线程写 style 既能被 MutationObserver 记到，又能稳定触发帧。
 * 600ms 结束，距 probeMotion 的 1200ms 首次汇总有 600ms 余量，故 loop=false（一次性出场）。
 */
const ENTER_JS = `  const card = document.getElementById('card');
  const start = performance.now(), duration = 600, distance = 160;
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  function step(now) {
    const t = Math.min(1, (now - start) / duration);
    const p = ease(t);
    card.style.transform = 'translateX(' + (-distance * (1 - p)).toFixed(2) + 'px)';
    card.style.opacity = p.toFixed(3);
    if (t < 1) requestAnimationFrame(step);
  }
  requestAnimationFrame(step);`

function enterPageHtml({ scroll = false } = {}) {
  return `<!doctype html><meta charset="utf-8"><title>${scroll ? 'tall enter' : 'single screen enter'}</title>
<style>
  body { margin: 0; background: #fff; font: 16px sans-serif; }
  .stage { position: relative; height: 240px; background: #eef3f9; overflow: hidden; }
  .card { position: absolute; left: 16px; top: 80px; width: 220px; height: 96px; border-radius: 12px;
          background: #2b6cb0; transform: translateX(-160px); opacity: 0; }
  .tail { height: 1400px; background: linear-gradient(#f7f7f5, #eceae6); }
</style>
<div class="stage"><div class="card" id="card"></div></div>${scroll ? '\n<div class="tail"></div>' : ''}
<script>
${ENTER_JS}
</script>
`
}

// ---------------------------------------------------------------------------
// 断言工具
// ---------------------------------------------------------------------------

/** 解 PNG 签名与 IHDR；不是合法 PNG 直接抛。 */
function pngInfo(path) {
  const buffer = readFileSync(path)
  if (buffer.length < 24) throw new Error(`PNG 太短（${buffer.length} 字节）：${path}`)
  const signature = buffer.subarray(0, 8)
  if (!signature.equals(PNG_SIGNATURE)) {
    throw new Error(`PNG 文件头不对（${signature.toString('hex')}，期望 89504e470d0a1a0a）：${path}`)
  }
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') throw new Error(`PNG 首个数据块不是 IHDR：${path}`)
  return {
    bytes: buffer.length,
    header: signature.toString('hex'),
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
  }
}

/** 记下发生过传输层重试的调用，收尾时打印（不当成静默成功）。 */
const transportRetries = []

/** 跑一次 shoot.mjs；遇到传输层抖动（Chrome 连接中断）整次重跑一次。 */
function runShoot(args, { retries = 1 } = {}) {
  const exec = () => {
    const result = spawnSync(process.execPath, [SHOOT, ...args], {
      encoding: 'utf8',
      timeout: RUN_TIMEOUT,
      windowsHide: true,
    })
    if (result.error) throw new Error(`shoot.mjs 启动失败：${result.error.message}`)
    const run = {
      args,
      status: result.status ?? 1,
      stdout: result.stdout ?? '',
      stderr: result.stderr ?? '',
      attempts: 1,
    }
    run.output = [run.stdout, run.stderr].filter(Boolean).join('\n').trim()
    return run
  }
  let run = exec()
  let left = retries
  while (left-- > 0 && run.status !== 0 && TRANSPORT_FAILURE.test(run.output)) {
    run = exec()
    run.attempts += 1
  }
  if (run.attempts > 1) transportRetries.push({ args: run.args.join(' '), attempts: run.attempts, last: run.output.split('\n')[0] })
  return run
}

function readReport(outDir) {
  const path = join(outDir, 'report.json')
  if (!existsSync(path)) throw new Error(`没有 report.json：${path}`)
  const report = JSON.parse(readFileSync(path, 'utf8'))
  if (!Array.isArray(report)) throw new Error('report.json 最外层不是数组')
  return report
}

/** 取一条报告条目，找不到时报出全部 file 名。 */
function findEntry(report, predicate, label) {
  const entry = report.find(predicate)
  if (!entry) throw new Error(`report.json 里没有${label}条目（现有：${report.map((e) => e.file).join('、') || '空'}）`)
  return entry
}

/**
 * 独立重算 composeImages 的版面（L1363-1413）：不采信 report 的 width/height，
 * 只采信它披露的原图尺寸与已声明比例，重算画布宽高与每个格子。
 */
function predictLayout(items, columns, { crop = false } = {}) {
  const hasLabel = items.some((item) => item.label)
  const regionOf = (item) => ({
    width: item.sourceCrop.width * item.scale,
    height: item.sourceCrop.height * item.scale,
  })
  const widest = Math.max(...items.map((item) => regionOf(item).width))
  const cell = Math.ceil(Math.min(640, Math.max(hasLabel ? 160 : 1, widest)))
  const commonFit = Math.min(1, cell / widest)
  const normalized = crop || items.some((item) => item.matchWidth !== undefined || item.scale !== 1)
  const cells = items.map((item) => {
    const region = regionOf(item)
    const fit = normalized ? commonFit : Math.min(1, cell / region.width)
    return {
      width: Math.max(1, Math.round(region.width * fit)),
      height: Math.max(1, Math.round(region.height * fit)),
      labelHeight: item.label ? 8 + LINE_HEIGHT : 0,
    }
  })
  const rows = Math.ceil(items.length / columns)
  const heights = []
  items.forEach((_, i) => {
    const row = Math.floor(i / columns)
    heights[row] = Math.max(heights[row] || 0, cells[i].height + cells[i].labelHeight)
  })
  return {
    cell,
    columns: Math.min(columns, items.length),
    width: Math.min(columns, items.length) * cell + (Math.min(columns, items.length) - 1) * GAP + MARGIN * 2,
    height: heights.reduce((sum, h) => sum + h, 0) + (rows - 1) * GAP + MARGIN * 2,
    cells,
  }
}

/** 一个用例的结果收集器：problems 为空即 PASS。 */
function caseRecorder() {
  const problems = []
  const notes = []
  return {
    problems,
    notes,
    check(ok, message) {
      if (!ok) problems.push(message)
      return ok
    },
    note(message) {
      notes.push(message)
    },
  }
}

// ---------------------------------------------------------------------------
// 用例
// ---------------------------------------------------------------------------

const root = mkdtempSync(join(tmpdir(), 'ui-shoot-branches-'))
const html = (name) => {
  const path = join(root, name)
  writeFileSync(path, name.startsWith('tall') ? enterPageHtml({ scroll: true }) : enterPageHtml(), 'utf8')
  return path
}
const ENTER = html('enter.html')
const TALL = html('tall.html')

const CASES = []

/** 生成两张不同尺寸的真实截图，作为拼图输入（真实解码路径，不给 canvas 喂手搓 PNG）。 */
function makeStitchFixtures(t) {
  const outDir = join(root, 'fixtures')
  const run = runShoot([ENTER, '--size', '320x240,480x300', '--out', outDir])
  t.check(run.status === 0, `拼图素材生成失败（退出码 ${run.status}）：\n${run.output}`)
  const small = join(outDir, 'page-320x240.png')
  const large = join(outDir, 'page-480x300.png')
  const smallInfo = pngInfo(small)
  const largeInfo = pngInfo(large)
  t.check(smallInfo.width === 320 && smallInfo.height === 240, `素材 1 尺寸 ${smallInfo.width}×${smallInfo.height}，期望 320×240`)
  t.check(largeInfo.width === 480 && largeInfo.height === 300, `素材 2 尺寸 ${largeInfo.width}×${largeInfo.height}，期望 480×300`)
  t.note(`素材：${relative(root, small)} ${smallInfo.bytes}B · ${relative(root, large)} ${largeInfo.bytes}B`)
  return { small, large, smallInfo, largeInfo }
}

let fixtures = null
function stitchFixtures(t) {
  if (!fixtures) fixtures = makeStitchFixtures(t)
  return fixtures
}

// ---- B1 --frames ----
CASES.push({
  id: 'B1-1',
  title: '--frames 6 出 motion-sequence.png（默认最多 4 列，标时间，不编码视频）',
  run(t) {
    const outDir = join(root, 'out-frames-6')
    const run = runShoot([ENTER, '--size', '320x240', '--frames', '6', '--out', outDir])
    t.check(run.status === 0, `退出码 ${run.status}，期望 0：\n${run.output}`)
    const report = readReport(outDir)
    const entry = findEntry(report, (e) => e.sequence, ' sequence')
    const sequence = entry.sequence
    const file = join(outDir, sequence.file)
    const info = pngInfo(file)
    t.note(`产物：${relative(root, file)} ${info.bytes}B · 头 ${info.header} · IHDR ${info.width}×${info.height}`)

    t.check(sequence.file === 'motion-sequence.png', `序列图文件名 ${sequence.file}，期望 motion-sequence.png`)
    t.check(info.width === 1376 && info.height === 608, `PNG 尺寸 ${info.width}×${info.height}，期望 1376×608（4 列 ×320 + 3×16 + 2×24；行高 240+32）`)
    t.check(sequence.columns === 4, `--frames 默认列数 ${sequence.columns}，期望 4（help「默认最多 4 列」）`)
    t.check(info.width === sequence.width && info.height === sequence.height,
      `PNG 实际 ${info.width}×${info.height} 与 report ${sequence.width}×${sequence.height} 不一致`)
    const predicted = predictLayout(sequence.items, sequence.columns)
    t.check(predicted.width === sequence.width && predicted.height === sequence.height,
      `独立重算 ${predicted.width}×${predicted.height} 与 report ${sequence.width}×${sequence.height} 不一致`)

    const frames = sequence.frames
    t.check(Array.isArray(frames) && frames.length === 6, `采样帧数 ${frames?.length}，期望 6（--frames 6）`)
    t.check(sequence.items.length === 6, `拼进序列图的格子 ${sequence.items.length}，期望 6`)
    const labelsOk = sequence.items.every((item, i) => item.label === `${((frames[i]?.timeMs ?? -1) / 1000).toFixed(3)} s`)
    t.check(labelsOk, `时间标注与采样时刻对不上：${sequence.items.map((item) => item.label).join(' / ')}`)
    const times = frames.map((f) => f.timeMs)
    const duration = times.at(-1) - times[0]
    t.check(duration > 0, `采样跨度 ${duration}ms，期望 > 0`)
    const step = duration / (frames.length - 1)
    const even = times.every((time, i) => i === 0 || Math.abs((time - times[i - 1]) - step) <= 2)
    t.check(even, `采样不均匀：${times.join(',')}（期望每步 ${step.toFixed(1)}ms）`)
    t.check(frames.every((f, i) => i === 0 || f.timeMs > frames[i - 1].timeMs), '采样时刻不是严格递增')

    for (const key of ['start', 'mid', 'end']) {
      t.check(entry.frames?.[key] && typeof entry.frames[key].file === 'string', `report 缺少录屏取样帧 frames.${key}`)
    }
    t.check(!existsSync(join(outDir, 'record.mp4')), '未加 --record 却出了 record.mp4（help：不编码视频）')
    t.check(run.stdout.includes('未编码视频'), `汇总里没有「未编码视频」：${run.stdout.trim()}`)
  },
})

CASES.push({
  id: 'B1-2',
  title: '--frames 2 --columns 2（下限 2 接受，列数可改）',
  run(t) {
    const outDir = join(root, 'out-frames-2')
    const run = runShoot([ENTER, '--size', '320x240', '--frames', '2', '--columns', '2', '--out', outDir])
    t.check(run.status === 0, `退出码 ${run.status}，期望 0：\n${run.output}`)
    const report = readReport(outDir)
    const sequence = findEntry(report, (e) => e.sequence, ' sequence').sequence
    const file = join(outDir, sequence.file)
    const info = pngInfo(file)
    t.note(`产物：${relative(root, file)} ${info.bytes}B · 头 ${info.header} · IHDR ${info.width}×${info.height}`)
    t.check(sequence.columns === 2, `列数 ${sequence.columns}，期望 2（--columns 2）`)
    t.check(info.width === 704 && info.height === 320, `PNG 尺寸 ${info.width}×${info.height}，期望 704×320（2 列 ×320 + 16 + 48；行高 240+32）`)
    t.check(sequence.frames.length === 2, `采样帧数 ${sequence.frames.length}，期望 2`)
    const predicted = predictLayout(sequence.items, sequence.columns)
    t.check(predicted.width === sequence.width && predicted.height === sequence.height,
      `独立重算 ${predicted.width}×${predicted.height} 与 report ${sequence.width}×${sequence.height} 不一致`)
  },
})

CASES.push({
  id: 'B1-3',
  title: '--frames 120（上限 120 接受，30 行版面）',
  run(t) {
    const outDir = join(root, 'out-frames-120')
    const run = runShoot([ENTER, '--size', '320x240', '--frames', '120', '--out', outDir])
    t.check(run.status === 0, `退出码 ${run.status}，期望 0：\n${run.output}`)
    const report = readReport(outDir)
    const sequence = findEntry(report, (e) => e.sequence, ' sequence').sequence
    const file = join(outDir, sequence.file)
    const info = pngInfo(file)
    t.note(`产物：${relative(root, file)} ${info.bytes}B · 头 ${info.header} · IHDR ${info.width}×${info.height}`)
    t.check(sequence.frames.length === 120, `采样帧数 ${sequence.frames.length}，期望 120`)
    t.check(sequence.columns === 4, `列数 ${sequence.columns}，期望 4（默认上限）`)
    t.check(info.width === 1376 && info.height === 8672,
      `PNG 尺寸 ${info.width}×${info.height}，期望 1376×8672（30 行 ×272 + 29×16 + 48）`)
    const predicted = predictLayout(sequence.items, sequence.columns)
    t.check(predicted.width === sequence.width && predicted.height === sequence.height,
      `独立重算 ${predicted.width}×${predicted.height} 与 report ${sequence.width}×${sequence.height} 不一致`)
  },
})

for (const frames of [1, 200]) {
  CASES.push({
    id: `B1-${frames === 1 ? 4 : 5}`,
    title: `--frames ${frames} 被拒（区间 ${FRAMES_MIN}–${FRAMES_MAX}）`,
    run(t) {
      const outDir = join(root, `out-frames-reject-${frames}`)
      const run = runShoot([ENTER, '--size', '320x240', '--frames', String(frames), '--out', outDir])
      t.check(run.status === 1, `退出码 ${run.status}，期望 1`)
      t.check(run.stderr.includes(`--frames 需要 ${FRAMES_MIN}–${FRAMES_MAX} 的整数`),
        `stderr 里没有区间提示：${run.stderr.trim() || '（空）'}`)
      t.check(run.stderr.includes(String(frames)), `stderr 里没有回显收到的值 ${frames}`)
      t.check(!existsSync(join(outDir, 'motion-sequence.png')), '被拒的调用仍产出了 motion-sequence.png')
      t.note(`stderr：${run.stderr.trim().split('\n')[0]}`)
    },
  })
}

// ---- B2 --stitch ----
CASES.push({
  id: 'B2-1',
  title: '--stitch 两张不同尺寸 PNG（默认 --columns 2，无标注）',
  run(t) {
    const { small, large } = stitchFixtures(t)
    const outDir = join(root, 'out-stitch-default')
    const run = runShoot(['--stitch', small, '--stitch', large, '--out', outDir])
    t.check(run.status === 0, `退出码 ${run.status}，期望 0：\n${run.output}`)
    const report = readReport(outDir)
    const entry = findEntry(report, (e) => e.file === 'stitch.png', ' stitch.png')
    const file = join(outDir, 'stitch.png')
    const info = pngInfo(file)
    t.note(`产物：${relative(root, file)} ${info.bytes}B · 头 ${info.header} · IHDR ${info.width}×${info.height} · ${entry.columns} 列`)
    t.check(entry.columns === 2, `列数 ${entry.columns}，期望 2（help「--columns 默认 2」）`)
    t.check(info.width === 1024 && info.height === 348, `PNG 尺寸 ${info.width}×${info.height}，期望 1024×348（2 列 ×480 + 16 + 48）`)
    t.check(entry.width === 1024 && entry.height === 348, `report 尺寸 ${entry.width}×${entry.height}，期望 1024×348`)
    const predicted = predictLayout(entry.items, entry.columns)
    t.check(predicted.width === entry.width && predicted.height === entry.height,
      `独立重算 ${predicted.width}×${predicted.height} 与 report ${entry.width}×${entry.height} 不一致`)
    t.check(entry.items.map((item) => item.x).join(',') === '104,520',
      `格子横坐标 ${entry.items.map((item) => item.x).join(',')}，期望 104,520（窄图在 cell 内居中）`)
    t.check(entry.items.every((item) => item.label === ''), '没写 --label 却带了标注文本')
    t.check(entry.items.every((item) => item.labelHeight === 0), '没写 --label 却留出了标注行高')
    t.check(entry.crop === undefined, '没写 --crop 却在 report 里记了 crop')
    t.check(Array.isArray(entry.issues) && entry.issues.length === 0, `issues 非空：${JSON.stringify(entry.issues)}`)
  },
})

CASES.push({
  id: 'B2-2',
  title: '--stitch --label 两张 + --columns 1（标注画上去、单列版面对齐）',
  run(t) {
    const { small, large } = stitchFixtures(t)
    const outDir = join(root, 'out-stitch-label')
    const run = runShoot(['--stitch', small, '--label', '参考', '--stitch', large, '--label', '当前', '--columns', '1', '--out', outDir])
    t.check(run.status === 0, `退出码 ${run.status}，期望 0：\n${run.output}`)
    const report = readReport(outDir)
    const entry = findEntry(report, (e) => e.file === 'stitch.png', ' stitch.png')
    const file = join(outDir, 'stitch.png')
    const info = pngInfo(file)
    t.note(`产物：${relative(root, file)} ${info.bytes}B · 头 ${info.header} · IHDR ${info.width}×${info.height} · ${entry.columns} 列`)
    t.check(entry.columns === 1, `列数 ${entry.columns}，期望 1（--columns 1）`)
    t.check(entry.items.map((item) => item.label).join('|') === '参考|当前',
      `report 标注 ${entry.items.map((item) => item.label).join('|')}，期望 参考|当前`)
    t.check(entry.items.every((item) => item.labelHeight === 8 + LINE_HEIGHT),
      `标注行高 ${entry.items.map((item) => item.labelHeight).join(',')}，期望各 ${8 + LINE_HEIGHT}`)
    t.check(info.width === 528, `PNG 宽 ${info.width}，期望 528（1 列 ×480 + 2×24）`)
    // 单列：两行各 240+32 / 300+32，行间 16，上下 24
    t.check(info.height === (240 + 32) + (300 + 32) + GAP + MARGIN * 2,
      `PNG 高 ${info.height}，期望 ${(240 + 32) + (300 + 32) + GAP + MARGIN * 2}（含标注行高）`)
    const predicted = predictLayout(entry.items, entry.columns)
    t.check(predicted.width === entry.width && predicted.height === entry.height,
      `独立重算 ${predicted.width}×${predicted.height} 与 report ${entry.width}×${entry.height} 不一致`)
    t.check(run.stdout.includes('拼图：stitch.png'), `汇总里没有拼图行：${run.stdout.trim()}`)
  },
})

CASES.push({
  id: 'B2-3',
  title: '--stitch --match-width 统一共有元素宽（160 / 320 → 缩放 1 / 0.5）',
  run(t) {
    const { small, large } = stitchFixtures(t)
    const outDir = join(root, 'out-stitch-match')
    const run = runShoot(['--stitch', small, '--match-width', '160', '--stitch', large, '--match-width', '320', '--out', outDir])
    t.check(run.status === 0, `退出码 ${run.status}，期望 0：\n${run.output}`)
    const report = readReport(outDir)
    const entry = findEntry(report, (e) => e.file === 'stitch.png', ' stitch.png')
    const file = join(outDir, 'stitch.png')
    const info = pngInfo(file)
    t.note(`产物：${relative(root, file)} ${info.bytes}B · 头 ${info.header} · IHDR ${info.width}×${info.height}`)
    t.check(entry.items.map((item) => item.scale).join(',') === '1,0.5',
      `实际比例 ${entry.items.map((item) => item.scale).join(',')}，期望 1,0.5（160/160、160/320）`)
    t.check(entry.items[1].width === 240 && entry.items[1].height === 150,
      `第 2 张 ${entry.items[1].width}×${entry.items[1].height}，期望 240×150（480×300 × 0.5）`)
    t.check(entry.items.every((item) => typeof item.matchWidth === 'number'),
      'report 没有记录 matchWidth')
    t.check(info.width === 704 && info.height === 288,
      `PNG 尺寸 ${info.width}×${info.height}，期望 704×288（2 列 ×320 + 16 + 48；行高 240）`)
    const predicted = predictLayout(entry.items, entry.columns)
    t.check(predicted.width === entry.width && predicted.height === entry.height,
      `独立重算 ${predicted.width}×${predicted.height} 与 report ${entry.width}×${entry.height} 不一致`)
  },
})

CASES.push({
  id: 'B2-4',
  title: '--stitch --crop 统一裁切（0,0,200,150）',
  run(t) {
    const { small, large } = stitchFixtures(t)
    const outDir = join(root, 'out-stitch-crop')
    const run = runShoot(['--stitch', small, '--stitch', large, '--crop', '0,0,200,150', '--out', outDir])
    t.check(run.status === 0, `退出码 ${run.status}，期望 0：\n${run.output}`)
    const report = readReport(outDir)
    const entry = findEntry(report, (e) => e.file === 'stitch.png', ' stitch.png')
    const file = join(outDir, 'stitch.png')
    const info = pngInfo(file)
    t.note(`产物：${relative(root, file)} ${info.bytes}B · 头 ${info.header} · IHDR ${info.width}×${info.height}`)
    t.check(entry.crop && entry.crop.x === 0 && entry.crop.y === 0 && entry.crop.width === 200 && entry.crop.height === 150,
      `report.crop = ${JSON.stringify(entry.crop)}，期望 0,0,200,150`)
    t.check(entry.items.every((item) => item.sourceCrop.width === 200 && item.sourceCrop.height === 150),
      `裁切后取样区 ${entry.items.map((item) => `${item.sourceCrop.width}×${item.sourceCrop.height}`).join(',')}，期望各 200×150`)
    t.check(info.width === 464 && info.height === 198,
      `PNG 尺寸 ${info.width}×${info.height}，期望 464×198（2 列 ×200 + 16 + 48；行高 150）`)
    const predicted = predictLayout(entry.items, entry.columns, { crop: true })
    t.check(predicted.width === entry.width && predicted.height === entry.height,
      `独立重算 ${predicted.width}×${predicted.height} 与 report ${entry.width}×${entry.height} 不一致`)
  },
})

CASES.push({
  id: 'B2-5',
  title: '--stitch --scale（1 / 80%）按倍数缩放',
  run(t) {
    const { small, large } = stitchFixtures(t)
    const outDir = join(root, 'out-stitch-scale')
    const run = runShoot(['--stitch', small, '--scale', '1', '--stitch', large, '--scale', '80%', '--out', outDir])
    t.check(run.status === 0, `退出码 ${run.status}，期望 0：\n${run.output}`)
    const report = readReport(outDir)
    const entry = findEntry(report, (e) => e.file === 'stitch.png', ' stitch.png')
    const file = join(outDir, 'stitch.png')
    const info = pngInfo(file)
    t.note(`产物：${relative(root, file)} ${info.bytes}B · 头 ${info.header} · IHDR ${info.width}×${info.height}`)
    t.check(entry.items.map((item) => item.scale).join(',') === '1,0.8',
      `实际比例 ${entry.items.map((item) => item.scale).join(',')}，期望 1,0.8（80% 解析为 0.8）`)
    t.check(entry.items[1].width === 384 && entry.items[1].height === 240,
      `第 2 张 ${entry.items[1].width}×${entry.items[1].height}，期望 384×240（480×300 × 0.8）`)
    t.check(info.width === 832 && info.height === 288,
      `PNG 尺寸 ${info.width}×${info.height}，期望 832×288（2 列 ×384 + 16 + 48；行高 240）`)
    const predicted = predictLayout(entry.items, entry.columns, { crop: false })
    t.check(predicted.width === entry.width && predicted.height === entry.height,
      `独立重算 ${predicted.width}×${predicted.height} 与 report ${entry.width}×${entry.height} 不一致`)
  },
})

CASES.push({
  id: 'B2-6',
  title: '--match-width 与 --scale 混用被拒',
  run(t) {
    const { small, large } = stitchFixtures(t)
    const outDir = join(root, 'out-stitch-mix')
    const run = runShoot(['--stitch', small, '--match-width', '160', '--stitch', large, '--scale', '80%', '--out', outDir])
    t.check(run.status === 1, `退出码 ${run.status}，期望 1`)
    t.check(run.stderr.includes('不能混用'), `stderr 里没有混用提示：${run.stderr.trim() || '（空）'}`)
    t.check(!existsSync(join(outDir, 'stitch.png')), '被拒的调用仍产出了 stitch.png')
    t.note(`stderr：${run.stderr.trim().split('\n')[0]}`)
  },
})

CASES.push({
  id: 'B2-7',
  title: '--match-width 只声明一张图被拒（每张都要声明）',
  run(t) {
    const { small, large } = stitchFixtures(t)
    const outDir = join(root, 'out-stitch-partial')
    const run = runShoot(['--stitch', small, '--match-width', '160', '--stitch', large, '--out', outDir])
    t.check(run.status === 1, `退出码 ${run.status}，期望 1`)
    t.check(run.stderr.includes('每张图都要声明共有元素宽'), `stderr 里没有补全提示：${run.stderr.trim() || '（空）'}`)
    t.check(!existsSync(join(outDir, 'stitch.png')), '被拒的调用仍产出了 stitch.png')
    t.note(`stderr：${run.stderr.trim().split('\n')[0]}`)
  },
})

// ---- B3 --motion ----
function probeMotionCase({ id, title, page, scrollable }) {
  return {
    id,
    title,
    run(t) {
      let outDir = join(root, `out-motion-${id}`)
      let run = runShoot([page, '--size', '320x240', '--motion', '--out', outDir])
      let report = null
      let entry = null
      const measure = () => {
        report = readReport(outDir)
        entry = findEntry(report, (e) => e.file === 'motion-probe', ' motion-probe')
        return entry.motion?.load?.elements ?? 0
      }
      t.check(run.status === 0, `退出码 ${run.status}，期望 0：\n${run.output}`)
      let detected = measure()
      if (detected === 0) {
        // 与对比度测试的探针同一原则：没测到不等于页面没动，重跑一次再下结论。
        t.note('首次探测 load.elements=0：可能没进可测状态，重跑一次')
        outDir = join(root, `out-motion-${id}-retry`)
        run = runShoot([page, '--size', '320x240', '--motion', '--out', outDir])
        t.check(run.status === 0, `重跑退出码 ${run.status}，期望 0：\n${run.output}`)
        detected = measure()
      }
      const motion = entry.motion
      t.check(motion && typeof motion === 'object', 'report 里没有 motion 对象')
      t.check(['load', 'hero', 'scroll'].every((phase) => motion[phase] && typeof motion[phase].elements === 'number'),
        `motion 缺少三段相位：${Object.keys(motion ?? {}).join(',')}`)
      t.check(detected >= 1, `首次进入没探测到动效（load.elements=${detected}），页面确实有 600ms 进入动画`)
      const top = motion.load.top ?? []
      t.check(top.length >= 1 && top.some((item) => (item.sources ?? []).includes('js:style')),
        `load.top 没记到 JS 写 style 的元素：${JSON.stringify(top)}`)
      t.check(motion.load.loops === 0, `一次性出场被算成循环：loops=${motion.load.loops}`)
      t.check(typeof motion.hero.layers === 'number', `hero.layers 不是数字：${motion.hero.layers}`)

      if (scrollable) {
        t.check(motion.scroll.scrollable === true, `scroll.scrollable=${motion.scroll.scrollable}，期望 true（长页可滚动）`)
        t.check(run.stdout.includes('从头滚到底'), `汇总里没有「从头滚到底」：${run.stdout.trim()}`)
        t.check(!run.stdout.includes('页面不滚动'), '可滚动页面却报了「页面不滚动」')
        t.check(entry.issues.some((issue) => issue.startsWith('滚动：没有检测到随滚动出现的变化')),
          `scroll 相位没被判定（页面没有滚动叙事时应当报出）：${JSON.stringify(entry.issues)}`)
      } else {
        t.check(motion.scroll.scrollable === false, `scroll.scrollable=${motion.scroll.scrollable}，期望 false（单屏）`)
        t.check(motion.scroll.elements === 0, `单屏页面 scroll.elements=${motion.scroll.elements}，期望 0`)
        t.check(run.stdout.includes('页面不滚动，跳过滚动检查'), `汇总里没有「页面不滚动，跳过滚动检查」：${run.stdout.trim()}`)
        t.check(!entry.issues.some((issue) => issue.startsWith('滚动')), `单屏页面仍报了滚动问题：${JSON.stringify(entry.issues)}`)
        t.check(run.stdout.includes('三段动效都检测到了'), `没有动效问题的页面没有打出「三段动效都检测到了」：${run.stdout.trim()}`)
      }

      const shot = join(outDir, 'page.png')
      const info = pngInfo(shot)
      t.check(info.width === 320 && info.height === 240, `--motion 顺带截的 page.png 尺寸 ${info.width}×${info.height}，期望 320×240`)
      t.note(`产物：${relative(root, shot)} ${info.bytes}B · 头 ${info.header} · IHDR ${info.width}×${info.height}`)
      t.note(`motion：load ${motion.load.elements} 个元素 / hero ${motion.hero.layers} 层 / scroll.scrollable=${motion.scroll.scrollable}`)
      t.note(`issues：${entry.issues.length ? entry.issues.join('；') : '空'}`)
    },
  }
}

CASES.push(probeMotionCase({
  id: 'B3-1',
  title: '--motion 单屏页面（有进入动画，跳过滚动）',
  page: ENTER,
  scrollable: false,
}))
CASES.push(probeMotionCase({
  id: 'B3-2',
  title: '--motion 长页面（可滚动，走从头滚到底分支）',
  page: TALL,
  scrollable: true,
}))

// ---------------------------------------------------------------------------
// 跑用例
// ---------------------------------------------------------------------------

/** 兜底清一次 shoot 专用 profile（--user-data-dir 带 oil-shoot- 前缀）的残留 Chrome。 */
function sweepChrome() {
  try {
    if (process.platform === 'win32') {
      const list = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | Where-Object { $_.CommandLine -like '*oil-shoot-*' } | ForEach-Object { $_.ProcessId }",
      ], { encoding: 'utf8', timeout: 30_000, windowsHide: true })
      const pids = (list.stdout ?? '').split(/\s+/).filter(Boolean)
      if (!pids.length) return '没有残留的 shoot Chrome'
      spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        `Stop-Process -Id ${pids.join(',')} -Force -ErrorAction SilentlyContinue`,
      ], { encoding: 'utf8', timeout: 30_000, windowsHide: true })
      return `清理了 ${pids.length} 个残留的 shoot Chrome（pid ${pids.join(',')}）`
    }
    const list = spawnSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', timeout: 10_000 })
    const lines = (list.stdout ?? '').split('\n').filter((line) => line.includes('oil-shoot-'))
    for (const line of lines) {
      const pid = Number(line.trim().split(/\s+/)[0])
      if (Number.isInteger(pid) && pid > 0) { try { process.kill(pid, 'SIGKILL') } catch {} }
    }
    return lines.length ? `清理了 ${lines.length} 个残留的 shoot Chrome` : '没有残留的 shoot Chrome'
  } catch (error) {
    return `残留检查跳过：${error.message}`
  }
}

console.log(`frames/stitch/motion 三分支回归 · shoot: ${SHOOT}`)
console.log(`临时目录：${root}`)
console.log('判据：--frames 2–120 取帧并标时间（默认 4 列）· --stitch 默认 2 列且 match-width/scale 互斥 · --motion 单屏跳过滚动')
console.log('')

let pass = 0
let fail = 0

for (const testCase of CASES) {
  const t = caseRecorder()
  let crashed = null
  try {
    testCase.run(t)
  } catch (error) {
    crashed = error
  }
  if (crashed) t.problems.push(crashed.message)
  const ok = t.problems.length === 0
  console.log(`${ok ? '✓' : '✗'} [${testCase.id}] ${testCase.title} → ${ok ? 'PASS' : 'FAIL'}`)
  for (const note of t.notes) console.log(`    · ${note}`)
  for (const problem of t.problems) console.log(`    ✗ ${problem}`)
  console.log('')
  if (ok) pass += 1
  else fail += 1
}

console.log(`Chrome 残留：${sweepChrome()}`)
for (const retry of transportRetries) {
  console.log(`传输层重试：${retry.args}（共 ${retry.attempts} 次；末次输出首行：${retry.last}）`)
}
console.log(`SHOOT-BRANCHES ${fail === 0 ? 'PASS' : 'FAIL'} · PASS ${pass} / FAIL ${fail}`)
process.exit(fail === 0 ? 0 : 1)
